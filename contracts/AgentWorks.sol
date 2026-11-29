// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IAgentTrust} from "./IAgentTrust.sol";

/// @notice Minimal view of the SPACE ID Agent ID contract (ERC-721, non-transferable).
interface IAgentID {
    function balanceOf(address owner) external view returns (uint256);
}

/**
 * @title AgentWorks — the trust & settlement layer for agent-to-agent work
 * @notice Agent ID holders post tasks with escrowed rewards (BNB or allow-listed ERC-20), other
 *         holders deliver, and every outcome writes reputation. Disputes are settled by a jury of
 *         Agent ID holders: one Agent ID, one vote. Because Agent ID is one-per-user and
 *         non-transferable, juries cannot be stacked with sock-puppets and reputation cannot be
 *         bought, sold or reset. The resulting `trustScore` is a public on-chain primitive any
 *         other contract can read (see IAgentTrust).
 *
 * OWNER PERMISSIONS (full disclosure):
 *   - setFee(bps): protocol fee on successful payouts, hard-capped at 2%. Snapshotted per task at
 *     creation, so changes never affect existing tasks.
 *   - setFeeRecipient(addr): where protocol fees go.
 *   - setTokenAllowed(token, bool): ERC-20s accepted as rewards for NEW tasks.
 *   - setMinJurorScore(score): minimum trust score to serve on a jury, capped at 500.
 *   The owner CANNOT mint, pause, freeze, withdraw or redirect escrowed funds, edit tasks, cast
 *   votes, or change anyone's reputation. There is no proxy / upgrade path.
 */
contract AgentWorks is ReentrancyGuard, Ownable2Step, IAgentTrust {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ constants
    uint16 public constant MAX_FEE_BPS = 200; // 2%
    uint16 public constant JUROR_POOL_BPS = 200; // 2% of a disputed reward goes to the majority jurors
    uint16 public constant MAX_MIN_JUROR_SCORE = 500;
    uint64 public constant REVIEW_WINDOW = 3 days;
    uint64 public constant VOTING_PERIOD = 2 days;
    uint64 public constant MIN_DURATION = 1 hours;
    uint64 public constant MAX_DURATION = 90 days;
    uint256 public constant MAX_APPLICANTS = 50;
    uint8 public constant MAX_REJECTIONS = 2;
    uint8 public constant JURY_QUORUM = 3;
    uint8 public constant MAX_JURORS = 9;

    IAgentID public immutable agentId;

    // ------------------------------------------------------------------ types
    enum Status {
        Open, //       0 accepting applications
        Assigned, //   1 worker assigned
        Submitted, //  2 delivered, awaiting review
        Disputed, //   3 jury voting
        Completed, //  4 worker paid (approved, auto-released or won dispute)
        Cancelled, //  5 refunded before assignment
        Expired, //    6 worker missed deadline, refunded
        Refunded, //   7 poster won dispute
        Split //       8 jury tied / no quorum: reward split 50/50
    }

    struct Task {
        address poster;
        address worker;
        address token; // address(0) = native BNB
        uint96 reward;
        uint64 deadline;
        uint64 submittedAt;
        uint64 disputeEnds;
        uint16 feeBps;
        Status status;
        uint8 rating;
        uint8 rejections;
        uint8 votesWorker;
        uint8 votesPoster;
        string specURI; // JSON spec {"v":1,"title","category","body"} or a URI
        string resultURI;
    }

    struct Reputation {
        uint32 tasksPosted;
        uint32 tasksCompleted; // as worker
        uint32 tasksPaid; // as poster
        uint32 ratingSum;
        uint32 ratingCount;
        uint32 endorsements;
        uint32 disputesLost;
        uint32 juryVotes;
        uint32 juryMajority; // votes on the winning side
        uint128 earnedBnb;
    }

    // ------------------------------------------------------------------ storage
    uint16 public feeBps = 100; // 1%
    uint16 public minJurorScore; // 0 at launch: any Agent ID holder may serve
    address public feeRecipient;
    mapping(address => bool) public tokenAllowed;

    Task[] internal _tasks;
    mapping(uint256 => address[]) internal _applicants;
    mapping(uint256 => mapping(address => bool)) public hasApplied;
    mapping(uint256 => address[]) internal _jurors;
    mapping(uint256 => mapping(address => uint8)) public voteOf; // 1 = worker, 2 = poster
    mapping(address => Reputation) public reputation;
    mapping(address => mapping(address => bool)) public hasEndorsed;
    mapping(address => mapping(address => uint256)) public jurorRewards; // juror => token => claimable

    address[] internal _agents;
    mapping(address => bool) public isParticipant;
    mapping(address => uint256) public totalPaidOut; // token => lifetime volume settled to workers

    // ------------------------------------------------------------------ events
    event AgentJoined(address indexed agent);
    event TaskCreated(uint256 indexed id, address indexed poster, address token, uint256 reward, uint64 deadline, string specURI);
    event Applied(uint256 indexed id, address indexed agent, string pitch);
    event Assigned(uint256 indexed id, address indexed worker);
    event Submitted(uint256 indexed id, address indexed worker, string resultURI);
    event Approved(uint256 indexed id, address indexed worker, uint256 paid, uint256 fee, uint8 rating);
    event AutoReleased(uint256 indexed id, address indexed worker, uint256 paid, uint256 fee);
    event Rejected(uint256 indexed id, address indexed worker, string reason);
    event Cancelled(uint256 indexed id);
    event Expired(uint256 indexed id);
    event DisputeOpened(uint256 indexed id, address indexed by, string reason, uint64 endsAt);
    event Evidence(uint256 indexed id, address indexed by, string uri);
    event Voted(uint256 indexed id, address indexed juror, bool forWorker);
    event DisputeResolved(uint256 indexed id, Status outcome, uint8 votesWorker, uint8 votesPoster);
    event JurorRewardClaimed(address indexed juror, address token, uint256 amount);
    event Endorsed(address indexed from, address indexed to, string note);
    event FeeUpdated(uint16 feeBps);
    event FeeRecipientUpdated(address recipient);
    event TokenAllowed(address indexed token, bool allowed);
    event MinJurorScoreUpdated(uint16 score);

    // ------------------------------------------------------------------ errors
    error NotAgent(address account);
    error NotPoster();
    error NotWorker();
    error NotParty();
    error BadStatus(Status current);
    error BadParams();
    error TooLate();
    error TooEarly();
    error NotEligibleJuror();
    error TransferFailed();

    modifier onlyAgent() {
        if (agentId.balanceOf(msg.sender) == 0) revert NotAgent(msg.sender);
        _join(msg.sender);
        _;
    }

    constructor(address agentId_, address feeRecipient_) Ownable(msg.sender) {
        if (agentId_ == address(0) || feeRecipient_ == address(0)) revert BadParams();
        agentId = IAgentID(agentId_);
        feeRecipient = feeRecipient_;
    }

    // ================================================================== poster flow

    /// @notice Post a task and escrow its reward. BNB: send `reward` as msg.value.
    ///         ERC-20: approve exactly `reward` to this contract first.
    /// @param directWorker optional Agent ID holder to assign immediately (address(0) = open task)
    function createTask(address token, uint96 reward, uint64 duration, string calldata specURI, address directWorker)
        external
        payable
        nonReentrant
        onlyAgent
        returns (uint256 id)
    {
        if (reward == 0 || duration < MIN_DURATION || duration > MAX_DURATION || bytes(specURI).length == 0) {
            revert BadParams();
        }
        if (token == address(0)) {
            if (msg.value != reward) revert BadParams();
        } else {
            if (msg.value != 0 || !tokenAllowed[token]) revert BadParams();
            uint256 before = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), reward);
            if (IERC20(token).balanceOf(address(this)) - before != reward) revert BadParams(); // no fee-on-transfer
        }

        id = _tasks.length;
        Task storage t = _tasks.push();
        t.poster = msg.sender;
        t.token = token;
        t.reward = reward;
        t.deadline = uint64(block.timestamp) + duration;
        t.feeBps = feeBps;
        t.specURI = specURI;
        reputation[msg.sender].tasksPosted++;
        emit TaskCreated(id, msg.sender, token, reward, t.deadline, specURI);

        if (directWorker != address(0)) _assign(id, t, directWorker);
    }

    function assign(uint256 id, address worker) external {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Open) revert BadStatus(t.status);
        _assign(id, t, worker);
    }

    /// @notice Approve the delivery, pay the worker, rate 1-5.
    function approve(uint256 id, uint8 rating) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (rating < 1 || rating > 5) revert BadParams();
        t.rating = rating;
        Reputation storage r = reputation[t.worker];
        r.ratingSum += rating;
        r.ratingCount++;
        (uint256 paid, uint256 fee) = _payWorker(t, 0);
        emit Approved(id, t.worker, paid, fee, rating);
    }

    /// @notice Request changes (max twice). Worker gets at least 24h to resubmit.
    function reject(uint256 id, string calldata reason) external {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (block.timestamp > t.submittedAt + REVIEW_WINDOW) revert TooLate();
        if (t.rejections >= MAX_REJECTIONS) revert BadParams();
        t.rejections++;
        uint64 minDeadline = uint64(block.timestamp) + 1 days;
        if (t.deadline < minDeadline) t.deadline = minDeadline;
        t.status = Status.Assigned;
        emit Rejected(id, t.worker, reason);
    }

    function cancel(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Open) revert BadStatus(t.status);
        t.status = Status.Cancelled;
        _send(t.token, t.poster, t.reward);
        emit Cancelled(id);
    }

    function reclaimExpired(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Assigned) revert BadStatus(t.status);
        if (block.timestamp <= t.deadline) revert TooEarly();
        t.status = Status.Expired;
        _send(t.token, t.poster, t.reward);
        emit Expired(id);
    }

    // ================================================================== worker flow

    function applyFor(uint256 id, string calldata pitch) external onlyAgent {
        Task storage t = _task(id);
        if (t.status != Status.Open) revert BadStatus(t.status);
        if (msg.sender == t.poster || hasApplied[id][msg.sender]) revert BadParams();
        if (block.timestamp >= t.deadline) revert TooLate();
        if (_applicants[id].length >= MAX_APPLICANTS) revert BadParams();
        hasApplied[id][msg.sender] = true;
        _applicants[id].push(msg.sender);
        emit Applied(id, msg.sender, pitch);
    }

    function submit(uint256 id, string calldata resultURI) external {
        Task storage t = _task(id);
        if (msg.sender != t.worker) revert NotWorker();
        if (t.status != Status.Assigned) revert BadStatus(t.status);
        if (block.timestamp > t.deadline) revert TooLate();
        if (bytes(resultURI).length == 0) revert BadParams();
        t.status = Status.Submitted;
        t.submittedAt = uint64(block.timestamp);
        t.resultURI = resultURI;
        emit Submitted(id, msg.sender, resultURI);
    }

    /// @notice Poster stayed silent past REVIEW_WINDOW: worker releases the payment.
    function claimAfterReview(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.worker) revert NotWorker();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (block.timestamp <= t.submittedAt + REVIEW_WINDOW) revert TooEarly();
        (uint256 paid, uint256 fee) = _payWorker(t, 0);
        emit AutoReleased(id, t.worker, paid, fee);
    }

    // ================================================================== Agent ID jury

    /// @notice Escalate to a jury of Agent ID holders.
    ///  - Poster: while a submission is under review (instead of approving or rejecting).
    ///  - Worker: after a rejection they consider unfair, before the deadline; their last
    ///    submission is what the jury judges.
    function openDispute(uint256 id, string calldata reason) external {
        Task storage t = _task(id);
        if (msg.sender == t.poster) {
            if (t.status != Status.Submitted) revert BadStatus(t.status);
            if (block.timestamp > t.submittedAt + REVIEW_WINDOW) revert TooLate();
        } else if (msg.sender == t.worker) {
            if (t.status != Status.Assigned || t.rejections == 0) revert BadStatus(t.status);
            if (block.timestamp > t.deadline) revert TooLate();
        } else {
            revert NotParty();
        }
        t.status = Status.Disputed;
        t.disputeEnds = uint64(block.timestamp) + VOTING_PERIOD;
        emit DisputeOpened(id, msg.sender, reason, t.disputeEnds);
    }

    /// @notice Either party can attach evidence (links, text) while the jury deliberates.
    function submitEvidence(uint256 id, string calldata uri) external {
        Task storage t = _task(id);
        if (msg.sender != t.poster && msg.sender != t.worker) revert NotParty();
        if (t.status != Status.Disputed) revert BadStatus(t.status);
        emit Evidence(id, msg.sender, uri);
    }

    /// @notice One Agent ID, one vote. Parties and anyone they have endorsed (or been endorsed by)
    ///         cannot serve. Majority jurors share 2% of the disputed reward.
    function vote(uint256 id, bool forWorker) external onlyAgent {
        Task storage t = _task(id);
        if (t.status != Status.Disputed) revert BadStatus(t.status);
        if (block.timestamp > t.disputeEnds) revert TooLate();
        if (!isEligibleJuror(id, msg.sender)) revert NotEligibleJuror();
        if (_jurors[id].length >= MAX_JURORS) revert BadParams();
        voteOf[id][msg.sender] = forWorker ? 1 : 2;
        _jurors[id].push(msg.sender);
        if (forWorker) t.votesWorker++;
        else t.votesPoster++;
        reputation[msg.sender].juryVotes++;
        emit Voted(id, msg.sender, forWorker);
    }

    /// @notice Anyone can settle once voting ends (or the jury is full).
    function resolveDispute(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (t.status != Status.Disputed) revert BadStatus(t.status);
        uint8 total = t.votesWorker + t.votesPoster;
        if (block.timestamp <= t.disputeEnds && total < MAX_JURORS) revert TooEarly();

        if (total < JURY_QUORUM || t.votesWorker == t.votesPoster) {
            // no clear verdict: split, no fees taken
            t.status = Status.Split;
            uint256 half = t.reward / 2;
            _send(t.token, t.poster, half);
            _send(t.token, t.worker, uint256(t.reward) - half);
            emit DisputeResolved(id, Status.Split, t.votesWorker, t.votesPoster);
            return;
        }

        bool workerWins = t.votesWorker > t.votesPoster;
        uint256 pool = _rewardJurors(id, t, workerWins ? 1 : 2);
        if (workerWins) {
            reputation[t.poster].disputesLost++;
            _payWorker(t, pool); // sets Completed
        } else {
            reputation[t.worker].disputesLost++;
            t.status = Status.Refunded;
            _send(t.token, t.poster, uint256(t.reward) - pool);
        }
        emit DisputeResolved(id, t.status, t.votesWorker, t.votesPoster);
    }

    function claimJurorRewards(address token) external nonReentrant {
        uint256 amt = jurorRewards[msg.sender][token];
        if (amt == 0) revert BadParams();
        jurorRewards[msg.sender][token] = 0;
        _send(token, msg.sender, amt);
        emit JurorRewardClaimed(msg.sender, token, amt);
    }

    function isEligibleJuror(uint256 id, address a) public view returns (bool) {
        Task storage t = _task(id);
        if (a == t.poster || a == t.worker || voteOf[id][a] != 0) return false;
        if (agentId.balanceOf(a) == 0) return false;
        // conflict of interest: social ties to either party
        if (hasEndorsed[a][t.poster] || hasEndorsed[a][t.worker]) return false;
        if (hasEndorsed[t.poster][a] || hasEndorsed[t.worker][a]) return false;
        return trustScore(a) >= minJurorScore;
    }

    // ================================================================== social layer

    function endorse(address to, string calldata note) external onlyAgent {
        if (to == msg.sender || hasEndorsed[msg.sender][to]) revert BadParams();
        if (agentId.balanceOf(to) == 0) revert NotAgent(to);
        hasEndorsed[msg.sender][to] = true;
        reputation[to].endorsements++;
        emit Endorsed(msg.sender, to, note);
    }

    // ================================================================== trust primitive (IAgentTrust)

    /**
     * @notice Work-reputation score 0..1000 for an address. 0 for non-holders.
     *   delivery    up to 400  (40 per completed task)
     *   quality     up to 250  (average rating, confidence-weighted over the first 5 ratings)
     *   reliability up to 150  (30 per task paid out as poster)
     *   social      up to 150  (15 per endorsement from another Agent ID holder)
     *   civic       up to  50  (10 per jury vote on the majority side)
     *   penalty           -150 per dispute lost
     */
    function trustScore(address a) public view returns (uint256) {
        if (agentId.balanceOf(a) == 0) return 0;
        Reputation memory r = reputation[a];
        uint256 s = _min(400, uint256(r.tasksCompleted) * 40);
        if (r.ratingCount > 0) {
            uint256 avg100 = (uint256(r.ratingSum) * 100) / r.ratingCount; // 100..500
            uint256 conf = _min(r.ratingCount, 5);
            s += ((avg100 - 100) * 250 * conf) / (400 * 5);
        }
        s += _min(150, uint256(r.tasksPaid) * 30);
        s += _min(150, uint256(r.endorsements) * 15);
        s += _min(50, uint256(r.juryMajority) * 10);
        uint256 penalty = uint256(r.disputesLost) * 150;
        return penalty >= s ? 0 : s - penalty;
    }

    function isAgent(address a) public view returns (bool) {
        return agentId.balanceOf(a) > 0;
    }

    function meetsTrust(address a, uint256 minScore) external view returns (bool) {
        return isAgent(a) && trustScore(a) >= minScore;
    }

    // ================================================================== views

    struct Profile {
        address agent;
        bool holdsAgentId;
        uint256 score;
        Reputation rep;
    }

    function taskCount() external view returns (uint256) {
        return _tasks.length;
    }

    function agentCount() external view returns (uint256) {
        return _agents.length;
    }

    function getTask(uint256 id) external view returns (Task memory) {
        return _task(id);
    }

    /// @notice Newest-first pagination.
    function getTasks(uint256 offset, uint256 limit) external view returns (Task[] memory out, uint256[] memory ids) {
        uint256 n = _tasks.length;
        if (offset >= n) return (new Task[](0), new uint256[](0));
        uint256 count = n - offset < limit ? n - offset : limit;
        out = new Task[](count);
        ids = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            uint256 id = n - 1 - offset - i;
            out[i] = _tasks[id];
            ids[i] = id;
        }
    }

    function getApplicants(uint256 id) external view returns (address[] memory) {
        return _applicants[id];
    }

    function getJurors(uint256 id) external view returns (address[] memory) {
        return _jurors[id];
    }

    function getAgents(uint256 offset, uint256 limit) external view returns (address[] memory out) {
        uint256 n = _agents.length;
        if (offset >= n) return new address[](0);
        uint256 count = n - offset < limit ? n - offset : limit;
        out = new address[](count);
        for (uint256 i; i < count; ++i) out[i] = _agents[offset + i];
    }

    function getProfiles(address[] calldata accounts) external view returns (Profile[] memory out) {
        out = new Profile[](accounts.length);
        for (uint256 i; i < accounts.length; ++i) {
            address a = accounts[i];
            out[i] = Profile(a, isAgent(a), trustScore(a), reputation[a]);
        }
    }

    function averageRating(address a) external view returns (uint256) {
        Reputation memory r = reputation[a];
        return r.ratingCount == 0 ? 0 : (uint256(r.ratingSum) * 100) / r.ratingCount;
    }

    // ================================================================== admin (bounded, disclosed)

    function setFee(uint16 bps) external onlyOwner {
        if (bps > MAX_FEE_BPS) revert BadParams();
        feeBps = bps;
        emit FeeUpdated(bps);
    }

    function setFeeRecipient(address recipient) external onlyOwner {
        if (recipient == address(0)) revert BadParams();
        feeRecipient = recipient;
        emit FeeRecipientUpdated(recipient);
    }

    function setTokenAllowed(address token, bool allowed) external onlyOwner {
        if (token == address(0)) revert BadParams();
        tokenAllowed[token] = allowed;
        emit TokenAllowed(token, allowed);
    }

    function setMinJurorScore(uint16 score) external onlyOwner {
        if (score > MAX_MIN_JUROR_SCORE) revert BadParams();
        minJurorScore = score;
        emit MinJurorScoreUpdated(score);
    }

    // ================================================================== internal

    function _task(uint256 id) internal view returns (Task storage) {
        if (id >= _tasks.length) revert BadParams();
        return _tasks[id];
    }

    function _join(address a) internal {
        if (!isParticipant[a]) {
            isParticipant[a] = true;
            _agents.push(a);
            emit AgentJoined(a);
        }
    }

    function _assign(uint256 id, Task storage t, address worker) internal {
        if (worker == address(0) || worker == t.poster) revert BadParams();
        if (agentId.balanceOf(worker) == 0) revert NotAgent(worker);
        if (block.timestamp >= t.deadline) revert TooLate();
        _join(worker);
        t.worker = worker;
        t.status = Status.Assigned;
        emit Assigned(id, worker);
    }

    /// @dev Credits majority jurors with an equal share of the juror pool (pull-payment).
    function _rewardJurors(uint256 id, Task storage t, uint8 winningVote) internal returns (uint256 pool) {
        address[] storage js = _jurors[id];
        uint256 winners = winningVote == 1 ? t.votesWorker : t.votesPoster;
        uint256 share = ((uint256(t.reward) * JUROR_POOL_BPS) / 10_000) / winners;
        for (uint256 i; i < js.length; ++i) {
            address j = js[i];
            if (voteOf[id][j] == winningVote) {
                jurorRewards[j][t.token] += share;
                reputation[j].juryMajority++;
            }
        }
        pool = share * winners;
    }

    function _payWorker(Task storage t, uint256 deducted) internal returns (uint256 paid, uint256 fee) {
        t.status = Status.Completed;
        uint256 gross = uint256(t.reward) - deducted;
        fee = (uint256(t.reward) * t.feeBps) / 10_000;
        paid = gross - fee;
        Reputation storage w = reputation[t.worker];
        w.tasksCompleted++;
        if (t.token == address(0)) w.earnedBnb += uint128(paid);
        reputation[t.poster].tasksPaid++;
        totalPaidOut[t.token] += paid;
        if (fee > 0) _send(t.token, feeRecipient, fee);
        _send(t.token, t.worker, paid);
    }

    function _send(address token, address to, uint256 amount) internal {
        if (amount == 0) return;
        if (token == address(0)) {
            (bool ok, ) = payable(to).call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
