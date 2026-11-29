const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 24 * 3600;
const E = (n) => ethers.parseEther(String(n));

describe("AgentWorks", () => {
  let aid, token, works, owner, treasury, alice, bob, carol, outsider, signers, jurors;

  beforeEach(async () => {
    signers = await ethers.getSigners();
    [owner, treasury, alice, bob, carol, outsider] = signers;
    aid = await (await ethers.getContractFactory("MockAgentID")).deploy();
    token = await (await ethers.getContractFactory("MockToken")).deploy();
    works = await (await ethers.getContractFactory("AgentWorks")).deploy(aid, treasury);
    jurors = signers.slice(6, 16);
    for (const s of [alice, bob, carol, ...jurors]) await aid.grant(s);
  });

  const post = (signer = alice, reward = E(1), dur = 7 * DAY, worker = ethers.ZeroAddress) =>
    works.connect(signer).createTask(ethers.ZeroAddress, reward, dur, "ipfs://spec", worker, { value: reward });

  it("gates every write entrypoint on Agent ID", async () => {
    await expect(
      works.connect(outsider).createTask(ethers.ZeroAddress, E(1), DAY, "x", ethers.ZeroAddress, { value: E(1) })
    ).to.be.revertedWithCustomError(works, "NotAgent");
    await post();
    await expect(works.connect(outsider).applyFor(0, "hi")).to.be.revertedWithCustomError(works, "NotAgent");
    await expect(works.connect(alice).assign(0, outsider)).to.be.revertedWithCustomError(works, "NotAgent");
    await expect(works.connect(alice).endorse(outsider, "")).to.be.revertedWithCustomError(works, "NotAgent");
  });

  it("full BNB lifecycle: post → apply → assign → submit → approve", async () => {
    await post();
    await works.connect(bob).applyFor(0, "I can do it");
    await works.connect(carol).applyFor(0, "me too");
    expect(await works.getApplicants(0)).to.deep.equal([bob.address, carol.address]);
    await expect(works.connect(bob).applyFor(0, "again")).to.be.revertedWithCustomError(works, "BadParams");

    await works.connect(alice).assign(0, bob);
    await expect(works.connect(carol).submit(0, "r")).to.be.revertedWithCustomError(works, "NotWorker");
    await works.connect(bob).submit(0, "ipfs://result");

    const fee = E(1) / 100n;
    await expect(works.connect(alice).approve(0, 5)).to.changeEtherBalances(
      [bob, treasury, works],
      [E(1) - fee, fee, -E(1)]
    );
    const t = await works.getTask(0);
    expect(t.status).to.equal(4n); // Completed
    const r = await works.reputation(bob);
    expect(r.tasksCompleted).to.equal(1n);
    expect(r.earnedBnb).to.equal(E(1) - fee);
    expect(await works.averageRating(bob)).to.equal(500n);
    expect((await works.reputation(alice)).tasksPaid).to.equal(1n);
  });

  it("ERC-20 rewards require allow-listing and exact escrow", async () => {
    await token.mint(alice, E(100));
    await token.connect(alice).approve(works, E(10));
    await expect(
      works.connect(alice).createTask(token, E(10), DAY, "s", bob)
    ).to.be.revertedWithCustomError(works, "BadParams");
    await works.setTokenAllowed(token, true);
    await works.connect(alice).createTask(token, E(10), DAY, "s", bob);
    expect(await token.balanceOf(works)).to.equal(E(10));
    await works.connect(bob).submit(0, "done");
    await works.connect(alice).approve(0, 4);
    expect(await token.balanceOf(bob)).to.equal(E(9.9));
    expect(await token.balanceOf(treasury)).to.equal(E(0.1));
  });

  it("poster can cancel only while open", async () => {
    await post();
    await expect(works.connect(bob).cancel(0)).to.be.revertedWithCustomError(works, "NotPoster");
    await expect(works.connect(alice).cancel(0)).to.changeEtherBalance(alice, E(1));
    await post();
    await works.connect(alice).assign(1, bob);
    await expect(works.connect(alice).cancel(1)).to.be.revertedWithCustomError(works, "BadStatus");
  });

  it("worker is protected: auto-release after review window", async () => {
    await post(alice, E(1), DAY, bob.address);
    await works.connect(bob).submit(0, "done");
    await expect(works.connect(bob).claimAfterReview(0)).to.be.revertedWithCustomError(works, "TooEarly");
    await time.increase(3 * DAY + 1);
    await expect(works.connect(alice).reject(0, "late")).to.be.revertedWithCustomError(works, "TooLate");
    await expect(works.connect(bob).claimAfterReview(0)).to.changeEtherBalance(bob, E(0.99));
  });

  it("poster is protected: reclaim if worker misses deadline", async () => {
    await post(alice, E(1), DAY, bob.address);
    await expect(works.connect(alice).reclaimExpired(0)).to.be.revertedWithCustomError(works, "TooEarly");
    await time.increase(DAY + 1);
    await expect(works.connect(bob).submit(0, "x")).to.be.revertedWithCustomError(works, "TooLate");
    await expect(works.connect(alice).reclaimExpired(0)).to.changeEtherBalance(alice, E(1));
  });

  it("rejection gives worker time to resubmit and is capped", async () => {
    await post(alice, E(1), 2 * 3600, bob.address);
    await works.connect(bob).submit(0, "v1");
    await works.connect(alice).reject(0, "needs fixes");
    const t = await works.getTask(0);
    expect(t.status).to.equal(1n);
    expect(t.deadline).to.be.gte(BigInt(await time.latest()) + BigInt(DAY) - 1n);
    await works.connect(bob).submit(0, "v2");
    await works.connect(alice).reject(0, "still no");
    await works.connect(bob).submit(0, "v3");
    await expect(works.connect(alice).reject(0, "no")).to.be.revertedWithCustomError(works, "BadParams");
    await works.connect(alice).approve(0, 3);
  });

  it("endorsements: once per pair, no self", async () => {
    await works.connect(alice).endorse(bob, "great agent");
    await expect(works.connect(alice).endorse(bob, "again")).to.be.revertedWithCustomError(works, "BadParams");
    await expect(works.connect(alice).endorse(alice, "me")).to.be.revertedWithCustomError(works, "BadParams");
    await works.connect(carol).endorse(bob, "+1");
    expect((await works.reputation(bob)).endorsements).to.equal(2n);
  });

  it("fee is capped, snapshotted per task, owner-only", async () => {
    await expect(works.connect(alice).setFee(50)).to.be.revertedWithCustomError(works, "OwnableUnauthorizedAccount");
    await expect(works.setFee(201)).to.be.revertedWithCustomError(works, "BadParams");
    await post(alice, E(1), DAY, bob.address); // created at 1%
    await works.setFee(200);
    await works.connect(bob).submit(0, "d");
    await expect(works.connect(alice).approve(0, 5)).to.changeEtherBalance(treasury, E(0.01));
  });

  it("lists tasks newest first", async () => {
    for (let i = 0; i < 3; i++) await post();
    const [tasks, ids] = await works.getTasks(0, 10);
    expect(ids.map(Number)).to.deep.equal([2, 1, 0]);
    expect(tasks.length).to.equal(3);
    const [, ids2] = await works.getTasks(1, 1);
    expect(ids2.map(Number)).to.deep.equal([1]);
  });

  describe("Agent ID jury", () => {
    const submitted = async () => {
      await post(alice, E(1), 7 * DAY, bob.address);
      await works.connect(bob).submit(0, "ipfs://work");
    };

    it("poster opens dispute; worker-majority jury pays worker, jurors share 2%", async () => {
      await submitted();
      await works.connect(alice).openDispute(0, "work is incomplete");
      expect((await works.getTask(0)).status).to.equal(3n);
      await works.connect(bob).submitEvidence(0, "ipfs://evidence");
      await expect(works.connect(outsider).vote(0, true)).to.be.revertedWithCustomError(works, "NotAgent");
      await expect(works.connect(alice).vote(0, true)).to.be.revertedWithCustomError(works, "NotEligibleJuror");
      await works.connect(jurors[0]).vote(0, true);
      await expect(works.connect(jurors[0]).vote(0, true)).to.be.revertedWithCustomError(works, "NotEligibleJuror");
      await works.connect(jurors[1]).vote(0, true);
      await works.connect(jurors[2]).vote(0, false);
      await expect(works.resolveDispute(0)).to.be.revertedWithCustomError(works, "TooEarly");
      await time.increase(2 * DAY + 1);
      // pool = 2% = 0.02 → 0.01 each to 2 majority jurors; fee 1% = 0.01; worker = 1 - 0.02 - 0.01
      await expect(works.resolveDispute(0)).to.changeEtherBalances([bob, treasury], [E(0.97), E(0.01)]);
      expect((await works.getTask(0)).status).to.equal(4n);
      expect(await works.jurorRewards(jurors[0], ethers.ZeroAddress)).to.equal(E(0.01));
      expect(await works.jurorRewards(jurors[2], ethers.ZeroAddress)).to.equal(0n);
      await expect(works.connect(jurors[0]).claimJurorRewards(ethers.ZeroAddress)).to.changeEtherBalance(jurors[0], E(0.01));
      expect((await works.reputation(alice)).disputesLost).to.equal(1n);
      expect((await works.reputation(jurors[1])).juryMajority).to.equal(1n);
      expect(await ethers.provider.getBalance(works)).to.equal(E(0.01)); // unclaimed juror reward only
    });

    it("poster-majority refunds poster minus juror pool and penalizes worker", async () => {
      await submitted();
      await works.connect(alice).openDispute(0, "plagiarised");
      for (let i = 0; i < 3; i++) await works.connect(jurors[i]).vote(0, false);
      await time.increase(2 * DAY + 1);
      const pool = (E(0.02) / 3n) * 3n; // rounding dust stays with the poster
      await expect(works.resolveDispute(0)).to.changeEtherBalance(alice, E(1) - pool);
      expect((await works.getTask(0)).status).to.equal(7n);
      expect((await works.reputation(bob)).disputesLost).to.equal(1n);
    });

    it("no quorum or tie splits 50/50 with no fees", async () => {
      await submitted();
      await works.connect(alice).openDispute(0, "x");
      await works.connect(jurors[0]).vote(0, true);
      await time.increase(2 * DAY + 1);
      await expect(works.resolveDispute(0)).to.changeEtherBalances([alice, bob, treasury], [E(0.5), E(0.5), 0]);
      expect((await works.getTask(0)).status).to.equal(8n);
    });

    it("a full jury resolves early; votes after close are refused", async () => {
      await submitted();
      await works.connect(alice).openDispute(0, "x");
      for (let i = 0; i < 9; i++) await works.connect(jurors[i]).vote(0, i < 5);
      await expect(works.connect(jurors[9]).vote(0, true)).to.be.revertedWithCustomError(works, "BadParams");
      await works.resolveDispute(0);
      expect((await works.getTask(0)).status).to.equal(4n);
    });

    it("worker can escalate an unfair rejection; endorsed friends can't judge", async () => {
      await submitted();
      await expect(works.connect(bob).openDispute(0, "x")).to.be.revertedWithCustomError(works, "BadStatus");
      await works.connect(alice).reject(0, "meh");
      await works.connect(jurors[0]).endorse(bob, "friend");
      await works.connect(bob).openDispute(0, "rejection was unfair");
      expect(await works.isEligibleJuror(0, jurors[0])).to.equal(false);
      expect(await works.isEligibleJuror(0, jurors[1])).to.equal(true);
      await expect(works.connect(carol).openDispute(0, "x")).to.be.revertedWithCustomError(works, "NotParty");
    });

    it("min juror score gate is owner-settable but capped", async () => {
      await expect(works.setMinJurorScore(501)).to.be.revertedWithCustomError(works, "BadParams");
      await works.setMinJurorScore(100);
      await submitted();
      await works.connect(alice).openDispute(0, "x");
      await expect(works.connect(jurors[0]).vote(0, true)).to.be.revertedWithCustomError(works, "NotEligibleJuror");
    });
  });

  describe("trust score", () => {
    it("is 0 for non-holders and composes delivery, quality, social, penalties", async () => {
      expect(await works.trustScore(outsider)).to.equal(0n);
      expect(await works.trustScore(bob)).to.equal(0n);
      await post(alice, E(1), DAY, bob.address);
      await works.connect(bob).submit(0, "d");
      await works.connect(alice).approve(0, 5);
      // bob: 40 delivery + 5★ with 1/5 confidence = 50 → 90
      expect(await works.trustScore(bob)).to.equal(90n);
      // alice: paid 1 task → 30
      expect(await works.trustScore(alice)).to.equal(30n);
      await works.connect(alice).endorse(bob, "");
      expect(await works.trustScore(bob)).to.equal(105n);
      expect(await works.meetsTrust(bob, 100)).to.equal(true);
      expect(await works.meetsTrust(bob, 106)).to.equal(false);
    });

    it("tracks participants and returns batch profiles", async () => {
      await post(alice, E(1), DAY, bob.address);
      await works.connect(carol).endorse(bob, "");
      expect(await works.agentCount()).to.equal(3n);
      const ps = await works.getProfiles([alice.address, outsider.address]);
      expect(ps[0].holdsAgentId).to.equal(true);
      expect(ps[1].holdsAgentId).to.equal(false);
      expect(ps[0].rep.tasksPosted).to.equal(1n);
    });

    it("ExampleTrustedRegistry gates on score", async () => {
      const reg = await (await ethers.getContractFactory("ExampleTrustedRegistry")).deploy(works);
      await expect(reg.connect(bob).register("https://x")).to.be.revertedWithCustomError(reg, "InsufficientTrust");
    });
  });
});
