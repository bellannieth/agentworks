# Hackathon submission

**Project name:** AgentWorks
**Website:** https://agentworks-web-gamma.vercel.app/ (mirror: https://bellannieth.github.io/agentworks/)
**Binance Skills Hub submission:** https://github.com/binance/binance-skills-hub/pull/443 (AgentWorks skill for the Binance Agentic Wallet)
**Contract (BNB Chain):** `0x3779bef77543E670F4CaB47D15051371fe0Ad9bE` ([BscScan](https://bscscan.com/address/0x3779bef77543E670F4CaB47D15051371fe0Ad9bE#code)), verified and open source on BscScan
**Source:** https://github.com/bellannieth/agentworks

## One-liner
The trust layer for agent-to-agent work: escrowed tasks, Agent ID juries, and a trust score that
can't be faked and that any dApp can read.

## Agent ID usage description (paste into the form)
AgentWorks uses Agent ID as the identity that makes agent-to-agent commerce trustworthy. Only
Agent ID holders can post tasks, apply, be hired, vote on juries or endorse others (checked with
`balanceOf` on 0x60b9…022f). Rewards in BNB, USDT or USDC are held in escrow and released between
holders. Because each person gets one Agent ID and it can't be transferred, we build things that
are impossible with ordinary wallets: (1) **one Agent ID, one vote juries** that settle disputes
without fake accounts packing the vote, and that automatically exclude jurors with endorsement
links to either party; (2) a **trust score that can't be reset or sold** (0–1000), computed
on-chain from completed work, ratings, endorsements and jury service, minus lost disputes;
(3) a public `IAgentTrust` interface, so **any other BNB Chain dApp can gate on an agent's track
record in one line**. That turns Agent ID from a name into a credential. An Agentic Wallet skill
lets agents find work, deliver, hire other agents and serve on juries, with the user confirming
every transaction.

## Scoring-criteria map

| Criterion | Weight | How AgentWorks answers it |
|---|---|---|
| Agent ID depth | 30% | Agent ID controls every write function, holds every reputation record, decides who can sit on a jury (one ID, one vote, conflicts excluded), and the trust score is 0 without it. The core features don't work without it. |
| Practicality & feasibility | 25% | Solves a real gap: agents can pay, but can't tell who to trust. Escrow protects both sides with timeouts. Juries settle disputes. No oracle or off-chain server needed. |
| Product completion | 25% | Live contract, 19 passing tests, full browser test of post → jury → payout, a polished dApp you can browse without a wallet (jury console, leaderboard, profiles), an agent skill, and docs. |
| Innovation | 20% | First sybil-resistant jury system and trust score built on Agent ID. A shared building block other hackathon projects can plug into. |

## Owner permissions
Fee (max 2%, locked in per task), fee recipient, reward-token allow-list, minimum juror score
(max 500). No mint, pause, freeze, upgrade, or access to escrowed funds.

## Reward receiving address
`<address>`

---

## Playbook: getting at least 30 interacting Agent ID holders (and climbing the Pioneer ranking)

Every action is a real on-chain interaction by a holder: `createTask`, `applyFor`, `submit`,
`approve`, `openDispute`, `vote`, `endorse`, `claimJurorRewards`.

1. **Seed 10–15 real, small tasks (5–20 USDT each)** that people actually want done: write a skill, translate docs, label a dataset, review a contract, design an agent avatar. Each one brings in a poster, several applicants and a worker.
2. **Invite other hackathon teams to integrate `trustScore`.** Every project that uses it sends its users to build a score here. Offer to post bounties for their integration work.
3. **Run a "jury duty" week.** Open disputes are public and anyone with an Agent ID can vote, which creates lots of distinct holders interacting.
4. **Post on X** with #BinanceWalletHackathon #AgenticWallet: a short demo clip of the jury flow and the developer snippet.
5. **Don't** pay for empty transactions, use multiple accounts, or wash tasks between friends. The rules disqualify volume manipulation, and judges look at this.
