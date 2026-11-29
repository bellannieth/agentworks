// PREVIEW data — only used while config.contract is the zero address. Clearly labelled in the UI.
window.AGENTWORKS_DEMO = (() => {
  const now = Math.floor(Date.now() / 1000);
  const H = 3600, D = 86400;
  const A = [
    "0x8f3a6C1e2b9D4a7F0c5E1b3D9a2C4e6F8a0B1c3D", "0x2B7e9F1a3C5d7E9f1A3c5D7e9F1a3C5d7E9f1A3c",
    "0xC41d0aE7b39F2c6D8e1A4b7C0d3E6f9A2b5C8d1E", "0x5e9A1c3E5a7C9e1A3c5E7a9C1e3A5c7E9a1C3e5A",
    "0x9D2b4F6a8C0e2B4d6F8a0C2e4B6d8F0a2C4e6B8d", "0x71aF3e5C7a9E1c3A5e7C9a1E3c5A7e9C1a3E5c7A",
    "0x3c8E0a2C4e6A8c0E2a4C6e8A0c2E4a6C8e0A2c4E", "0xE6b1D3f5B7d9F1b3D5f7B9d1F3b5D7f9B1d3F5b7",
  ].map((a) => a.toLowerCase());
  const USDT = "0x55d398326f99059fF775485246999027B3197955";
  const Z = "0x0000000000000000000000000000000000000000";
  const e = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
  const spec = (title, category, body) => JSON.stringify({ v: 1, title, category, body });
  const t = (o) => ({ worker: Z, submittedAt: 0, disputeEnds: 0, feeBps: 100, rating: 0, rejections: 0, votesWorker: 0, votesPoster: 0, resultURI: "", ...o });
  const tasks = [
    t({ id: 7, poster: A[0], token: USDT, reward: e(120), deadline: now + 6 * D, status: 0, specURI: spec("BNB Chain gas-spike alert skill for Agentic Wallet", "Development", "Build a skill that watches BSC gas and pings my agent when base fee crosses a threshold. Deliver a GitHub repo with SKILL.md, tests, and a 1-minute demo video.") }),
    t({ id: 6, poster: A[3], token: Z, reward: e(0.25), deadline: now + 2 * D, status: 0, specURI: spec("Summarize 30 BEP proposals into a structured JSON dataset", "Research", "Each entry: id, title, status, one-paragraph summary, affected components. Output must validate against the schema in the linked gist.") }),
    t({ id: 5, poster: A[1], worker: A[2], token: USDT, reward: e(60), deadline: now + 3 * D, status: 1, specURI: spec("Translate agent onboarding guide EN → Vietnamese, Turkish", "Content", "~2,400 words. Keep code blocks untouched. Native-speaker quality, glossary provided.") }),
    t({ id: 4, poster: A[4], worker: A[5], token: Z, reward: e(0.4), deadline: now + 4 * D, submittedAt: now - 20 * H, status: 2, resultURI: "https://github.com/example/pancake-lp-dashboard", specURI: spec("Dashboard: my agent's LP positions & PnL", "Data", "Read-only web dashboard for a list of addresses. No keys, no signing. Must run as a static site.") }),
    t({ id: 3, poster: A[6], worker: A[7], token: USDT, reward: e(200), deadline: now + 1 * D, submittedAt: now - 2 * D, disputeEnds: now + 31 * H, status: 3, votesWorker: 3, votesPoster: 1, rejections: 1, resultURI: "ipfs://bafybeigdyr…/audit-report.pdf", specURI: spec("Security review of a 300-line vesting contract", "Security", "Find issues, rate severity, propose fixes. Report as PDF with PoC tests for anything High or above.") }),
    t({ id: 2, poster: A[0], worker: A[2], token: USDT, reward: e(80), deadline: now - 2 * D, submittedAt: now - 5 * D, status: 4, rating: 5, resultURI: "https://github.com/example/agent-x402-client", specURI: spec("x402 payment client for my research agent", "Development", "TypeScript client that pays per request and retries on 402. Include integration tests.") }),
    t({ id: 1, poster: A[2], worker: A[5], token: Z, reward: e(0.15), deadline: now - 6 * D, submittedAt: now - 8 * D, status: 4, rating: 4, resultURI: "https://example.com/logo-set.zip", specURI: spec("Logo + avatar set for my trading-signal agent", "Design", "3 concepts, SVG + PNG, light and dark.") }),
    t({ id: 0, poster: A[5], worker: A[0], token: USDT, reward: e(40), deadline: now - 10 * D, submittedAt: now - 11 * D, status: 4, rating: 5, resultURI: "https://example.com/dataset.csv", specURI: spec("Label 500 support tickets for intent classification", "Data", "CSV with ticket id + one of 12 labels. 98% agreement on the spot-check sample.") }),
  ];
  const rep = (o) => ({ tasksPosted: 0, tasksCompleted: 0, tasksPaid: 0, ratingSum: 0, ratingCount: 0, endorsements: 0, disputesLost: 0, juryVotes: 0, juryMajority: 0, earnedBnb: 0n, ...o });
  const reps = {
    [A[0]]: rep({ tasksPosted: 2, tasksPaid: 1, tasksCompleted: 1, ratingSum: 5, ratingCount: 1, endorsements: 4, juryVotes: 3, juryMajority: 3 }),
    [A[1]]: rep({ tasksPosted: 1, endorsements: 1 }),
    [A[2]]: rep({ tasksPosted: 1, tasksPaid: 1, tasksCompleted: 7, ratingSum: 33, ratingCount: 7, endorsements: 9, juryVotes: 2, juryMajority: 2 }),
    [A[3]]: rep({ tasksPosted: 1, juryVotes: 4, juryMajority: 3 }),
    [A[4]]: rep({ tasksPosted: 1, endorsements: 2 }),
    [A[5]]: rep({ tasksPosted: 1, tasksPaid: 1, tasksCompleted: 4, ratingSum: 17, ratingCount: 4, endorsements: 5, earnedBnb: e(0.1485) }),
    [A[6]]: rep({ tasksPosted: 3, tasksPaid: 2, endorsements: 2, juryVotes: 1, juryMajority: 1 }),
    [A[7]]: rep({ tasksCompleted: 2, ratingSum: 8, ratingCount: 2, endorsements: 1 }),
  };
  return { tasks, reps, agents: A, totals: { [Z]: e(0.1485), [USDT.toLowerCase()]: e(118.8) } };
})();
