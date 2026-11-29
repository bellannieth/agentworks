const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const DAY = 24 * 3600;
const E = (n) => ethers.parseEther(String(n));

describe("AgentWorks", () => {
  let aid, token, works, owner, treasury, alice, bob, carol, outsider;

  beforeEach(async () => {
    [owner, treasury, alice, bob, carol, outsider] = await ethers.getSigners();
    aid = await (await ethers.getContractFactory("MockAgentID")).deploy();
    token = await (await ethers.getContractFactory("MockToken")).deploy();
    works = await (await ethers.getContractFactory("AgentWorks")).deploy(aid, treasury);
    for (const s of [alice, bob, carol]) await aid.grant(s);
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
    expect(t.status).to.equal(3n); // Completed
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
});
