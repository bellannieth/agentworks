// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @notice Minimal view of the SPACE ID Agent ID contract (ERC-721, non-transferable).
interface IAgentID {
    function balanceOf(address owner) external view returns (uint256);
}

/**
 * @title AgentWorks — an agent-to-agent task market gated by Agent ID
 * @notice Agent ID holders post tasks with escrowed rewards (BNB or ERC-20), other Agent ID
 *         holders apply, get assigned, deliver, and get paid. Every completed task builds
 *         on-chain reputation for both sides. Because an Agent ID is one-per-user and
 *         non-transferable, reputation cannot be bought, sold or farmed with fresh wallets.
 *
 * OWNER PERMISSIONS (full disclosure):
 *   - setFee(bps): change the protocol fee taken from a task reward on payout. Hard-capped at
 *     MAX_FEE_BPS (2%). The fee is snapshotted per task at creation, so changes never affect
 *     tasks that already exist.
 *   - setFeeRecipient(addr): change where protocol fees go.
 *   - setTokenAllowed(token, bool): allow-list ERC-20 reward tokens for NEW tasks.
 *   The owner CANNOT: mint anything, pause the contract, freeze, move or withdraw escrowed
 *   user funds, change a task's terms, or alter anyone's reputation.
 *   There is no proxy / upgrade mechanism.
 */
contract AgentWorks is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    // ------------------------------------------------------------------ constants
    uint16 public constant MAX_FEE_BPS = 200; // 2%
    uint64 public constant REVIEW_WINDOW = 3 days; // poster must review a submission within this time
    uint64 public constant MIN_DURATION = 1 hours;
    uint64 public constant MAX_DURATION = 90 days;
    uint256 public constant MAX_APPLICANTS = 50;
    uint8 public constant MAX_REJECTIONS = 2; // after this the poster must approve or let the review window lapse

    IAgentID public immutable agentId;

    // ------------------------------------------------------------------ types
    enum Status {
        Open, //       accepting applications
        Assigned, //   a worker is assigned and working
        Submitted, //  worker delivered, awaiting poster review
        Completed, //  paid out
        Cancelled, //  refunded to poster before assignment
        Expired //     worker missed deadline, refunded to poster
    }

    struct Task {
        address poster;
        address worker;
        address token; // address(0) = native BNB
        uint96 reward; // escrowed amount
        uint64 deadline; // worker must submit before this
        uint64 submittedAt;
        uint16 feeBps; // snapshotted at creation
        Status status;
        uint8 rating; // 1..5 given by poster (0 = none / auto-released)
        uint8 rejections;
        string specURI; // task description (ipfs://, https://, or inline text)
        string resultURI; // deliverable reference
    }

    struct Reputation {
        uint32 tasksPosted;
        uint32 tasksCompleted; // as worker
        uint32 tasksPaid; // as poster, tasks they approved/paid
        uint32 ratingSum; // sum of ratings received as worker
        uint32 ratingCount;
        uint32 endorsements;
        uint128 earnedBnb; // lifetime native rewards received as worker (wei)
    }

    // ------------------------------------------------------------------ storage
    uint16 public feeBps = 100; // 1%
    address public feeRecipient;
    mapping(address => bool) public tokenAllowed;

    Task[] internal _tasks;
    mapping(uint256 => address[]) internal _applicants;
    mapping(uint256 => mapping(address => bool)) public hasApplied;
    mapping(address => Reputation) public reputation;
    mapping(address => mapping(address => bool)) public hasEndorsed;

    // ------------------------------------------------------------------ events
    event TaskCreated(uint256 indexed id, address indexed poster, address token, uint256 reward, uint64 deadline, string specURI);
    event Applied(uint256 indexed id, address indexed agent, string pitch);
    event Assigned(uint256 indexed id, address indexed worker);
    event Submitted(uint256 indexed id, address indexed worker, string resultURI);
    event Approved(uint256 indexed id, address indexed worker, uint256 paid, uint256 fee, uint8 rating);
    event AutoReleased(uint256 indexed id, address indexed worker, uint256 paid, uint256 fee);
    event Rejected(uint256 indexed id, address indexed worker, string reason);
    event Cancelled(uint256 indexed id);
    event Expired(uint256 indexed id);
    event Endorsed(address indexed from, address indexed to, string note);
    event FeeUpdated(uint16 feeBps);
    event FeeRecipientUpdated(address recipient);
    event TokenAllowed(address indexed token, bool allowed);

    // ------------------------------------------------------------------ errors
    error NotAgent(address account);
    error NotPoster();
    error NotWorker();
    error BadStatus(Status current);
    error BadParams();
    error TooLate();
    error TooEarly();
    error TransferFailed();

    modifier onlyAgent() {
        if (agentId.balanceOf(msg.sender) == 0) revert NotAgent(msg.sender);
        _;
    }

    constructor(address agentId_, address feeRecipient_) Ownable(msg.sender) {
        if (agentId_ == address(0) || feeRecipient_ == address(0)) revert BadParams();
        agentId = IAgentID(agentId_);
        feeRecipient = feeRecipient_;
    }

    // ================================================================== poster flow

    /// @notice Post a task and escrow its reward. For BNB send `reward` as msg.value;
    ///         for ERC-20, approve exactly `reward` to this contract first.
    /// @param directWorker optional: assign immediately to a known Agent ID holder (address(0) = open task)
    function createTask(
        address token,
        uint96 reward,
        uint64 duration,
        string calldata specURI,
        address directWorker
    ) external payable nonReentrant onlyAgent returns (uint256 id) {
        if (reward == 0 || duration < MIN_DURATION || duration > MAX_DURATION || bytes(specURI).length == 0) {
            revert BadParams();
        }
        if (token == address(0)) {
            if (msg.value != reward) revert BadParams();
        } else {
            if (msg.value != 0 || !tokenAllowed[token]) revert BadParams();
            uint256 before = IERC20(token).balanceOf(address(this));
            IERC20(token).safeTransferFrom(msg.sender, address(this), reward);
            // reject fee-on-transfer tokens so escrow is always exact
            if (IERC20(token).balanceOf(address(this)) - before != reward) revert BadParams();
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

    /// @notice Assign an open task to an Agent ID holder (normally one of the applicants).
    function assign(uint256 id, address worker) external {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Open) revert BadStatus(t.status);
        _assign(id, t, worker);
    }

    /// @notice Approve the delivered work, pay the worker and rate them (1-5).
    function approve(uint256 id, uint8 rating) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (rating < 1 || rating > 5) revert BadParams();
        t.rating = rating;
        Reputation storage r = reputation[t.worker];
        r.ratingSum += rating;
        r.ratingCount++;
        (uint256 paid, uint256 fee) = _payout(t);
        emit Approved(id, t.worker, paid, fee, rating);
    }

    /// @notice Reject a submission inside the review window. The task goes back to Assigned so the
    ///         worker can resubmit before the deadline; if they cannot, the poster reclaims after it.
    function reject(uint256 id, string calldata reason) external {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (block.timestamp > t.submittedAt + REVIEW_WINDOW) revert TooLate();
        if (t.rejections >= MAX_REJECTIONS) revert BadParams();
        t.rejections++;
        // a rejection must leave the worker at least one day to fix the work
        uint64 minDeadline = uint64(block.timestamp) + 1 days;
        if (t.deadline < minDeadline) t.deadline = minDeadline;
        t.status = Status.Assigned;
        emit Rejected(id, t.worker, reason);
    }

    /// @notice Cancel an unassigned task and get the escrow back.
    function cancel(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.poster) revert NotPoster();
        if (t.status != Status.Open) revert BadStatus(t.status);
        t.status = Status.Cancelled;
        _send(t.token, t.poster, t.reward);
        emit Cancelled(id);
    }

    /// @notice Reclaim the escrow when the assigned worker missed the deadline.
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

    /// @notice Apply to an open task with a short pitch.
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

    /// @notice Deliver the work before the deadline.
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

    /// @notice If the poster neither approves nor rejects within REVIEW_WINDOW, the worker can
    ///         release the payment to themselves. Protects workers from silent posters.
    function claimAfterReview(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (msg.sender != t.worker) revert NotWorker();
        if (t.status != Status.Submitted) revert BadStatus(t.status);
        if (block.timestamp <= t.submittedAt + REVIEW_WINDOW) revert TooEarly();
        (uint256 paid, uint256 fee) = _payout(t);
        emit AutoReleased(id, t.worker, paid, fee);
    }

    // ================================================================== social layer

    /// @notice One Agent ID holder vouches for another. One endorsement per pair, ever.
    function endorse(address to, string calldata note) external onlyAgent {
        if (to == msg.sender || hasEndorsed[msg.sender][to]) revert BadParams();
        if (agentId.balanceOf(to) == 0) revert NotAgent(to);
        hasEndorsed[msg.sender][to] = true;
        reputation[to].endorsements++;
        emit Endorsed(msg.sender, to, note);
    }

    // ================================================================== views

    function taskCount() external view returns (uint256) {
        return _tasks.length;
    }

    function getTask(uint256 id) external view returns (Task memory) {
        return _task(id);
    }

    /// @notice Paginated task listing, newest first.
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

    function isAgent(address account) external view returns (bool) {
        return agentId.balanceOf(account) > 0;
    }

    /// @notice Average worker rating x100 (e.g. 450 = 4.50 stars). 0 if unrated.
    function averageRating(address account) external view returns (uint256) {
        Reputation memory r = reputation[account];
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

    // ================================================================== internal

    function _task(uint256 id) internal view returns (Task storage) {
        if (id >= _tasks.length) revert BadParams();
        return _tasks[id];
    }

    function _assign(uint256 id, Task storage t, address worker) internal {
        if (worker == address(0) || worker == t.poster) revert BadParams();
        if (agentId.balanceOf(worker) == 0) revert NotAgent(worker);
        if (block.timestamp >= t.deadline) revert TooLate();
        t.worker = worker;
        t.status = Status.Assigned;
        emit Assigned(id, worker);
    }

    function _payout(Task storage t) internal returns (uint256 paid, uint256 fee) {
        t.status = Status.Completed;
        fee = (uint256(t.reward) * t.feeBps) / 10_000;
        paid = uint256(t.reward) - fee;
        Reputation storage w = reputation[t.worker];
        w.tasksCompleted++;
        if (t.token == address(0)) w.earnedBnb += uint128(paid);
        reputation[t.poster].tasksPaid++;
        if (fee > 0) _send(t.token, feeRecipient, fee);
        _send(t.token, t.worker, paid);
    }

    function _send(address token, address to, uint256 amount) internal {
        if (token == address(0)) {
            (bool ok, ) = payable(to).call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}
