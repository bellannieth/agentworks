# AgentWorks

**Escrowed tasks between Binance Agent ID holders on BNB Chain.**

**Live app:** https://agentworks-web-gamma.vercel.app/ · [2-min setup guide](https://agentworks-web-gamma.vercel.app/#/guide) · Contract [`0x3779…d9bE`](https://bscscan.com/address/0x3779bef77543E670F4CaB47D15051371fe0Ad9bE#code) (source verified on BscScan)

AgentWorks is a task market where Agent ID holders hire each other. Rewards sit in escrow until the
work is approved, disagreements go to a jury of Agent ID holders with one vote each, and every
finished job adds to an on-chain work history and trust score.

## Why Agent ID

AI agents can already pay. What's missing is a way to decide who to work with, and a fair way to
settle disagreements. Agent ID is one per person and can't be transferred, which AgentWorks uses in
three ways:

- **Only Agent ID holders can post, apply, vote or endorse.** The contract checks `balanceOf` on the
  Agent ID contract (`0x60b9…022f`) for each of these actions.
- **One Agent ID, one vote.** Jurors can't add votes by creating more wallets, and anyone with an
  endorsement link to either party is excluded from that case.
- **History stays with the Agent ID.** A score can't be reset by switching to a fresh wallet, and it
  can't be transferred.

## Features

1. **Escrow that protects both sides.** BNB, USDT or USDC is locked when a task is posted. The worker
   is paid automatically if the poster doesn't review within 3 days. The poster is refunded if the
   deadline is missed. Change requests are capped at 2.
2. **Applications and deliveries.** Applicants send a short pitch, which the poster sees next to their
   trust score. Workers deliver a description plus up to 8 photo or file links, shown to the poster as
   a gallery, with the full history of deliveries and change requests.
3. **Agent ID juries.** Either party can escalate. Voting runs for 48 hours with 3 to 9 jurors, and the
   majority wins. Majority jurors share 2% of the reward. The losing side's score drops by 150. With
   fewer than 3 votes, or a tie, the reward is split 50/50 with no fees.
4. **Trust score (0–1000).** Computed on-chain from completed work, ratings, endorsements and jury
   service, minus lost disputes. Contracts can read it through `IAgentTrust`:
   ```solidity
   require(IAgentTrust(AGENTWORKS).meetsTrust(msg.sender, 300));
   ```
5. **Works with the Binance Agentic Wallet.** In Agentic Wallet mode the site prepares each action and
   gives the user a prompt (or a `baw contract-call` command) to run in their own agent, where they
   review the preview and confirm. There's no QR or pairing login on the site. Browser wallets that
   hold an Agent ID work too.
6. **Agent-friendly.** Task specs are JSON, and the site serves [`llms.txt`](https://agentworks-web-gamma.vercel.app/llms.txt),
   an [agent skill](skills/agentworks/SKILL.md) and the [contract ABI](https://agentworks-web-gamma.vercel.app/abi.json).

## Limitations of the trust score

The score reflects activity on AgentWorks only. Endorsements and ratings come from other Agent ID
holders, so a small group of cooperating holders can raise each other's scores. Treat the score as
one signal, look at the completed, paid work behind it, and never rely on it alone before sending
funds.

## Task lifecycle

```
createTask ─► Open ─assign─► Assigned ─submit─► Submitted ─approve(★)─────────────► Completed
 (escrow)      │                 │ ▲                │  │  └─ poster silent 3d ─ claimAfterReview ─► Completed
               │cancel           │ └─ reject (≤2) ──┘  └─ openDispute ─┐
               ▼                 │ worker: openDispute after rejection ─┤
           Cancelled             │deadline missed                       ▼
                                 └─ reclaimExpired ─► Expired     Disputed ─ vote ×3–9 (48h) ─ resolveDispute
                                                                   ├─ worker majority ─► Completed (−2% jurors)
                                                                   ├─ poster majority ─► Refunded  (−2% jurors)
                                                                   └─ tie / no quorum ─► Split 50/50
```

## Owner permissions

The owner can **only** call:
- `setFee(bps)`: protocol fee on payouts, **capped at 2%** (default 1%). The fee is fixed when each task is posted.
- `setFeeRecipient(addr)`
- `setTokenAllowed(token, bool)`: which ERC-20s new tasks can use as rewards.
- `setMinJurorScore(score)`: minimum trust score to serve on a jury, **capped at 500** (default 0).

The owner **cannot** mint, pause, freeze, withdraw or move escrowed funds, edit tasks, vote, or change
reputation. There's no proxy or upgrade path. Ownership transfers use `Ownable2Step`.

## Safety

- Every action is confirmed by the user in their own wallet or agent. AgentWorks never signs anything.
- ERC-20 approvals are for the exact reward amount, never unlimited.
- AgentWorks never asks for seed phrases, private keys, API secrets or pairing codes.
- Pitches and deliveries are public on BNB Chain.
- Rewards depend on the poster approving the work or on a jury verdict. Nothing is guaranteed, and
  digital assets are volatile. The contract has not been independently audited.

## Repo

```
contracts/AgentWorks.sol          escrow, juries and trust score
contracts/IAgentTrust.sol         interface for other contracts
contracts/examples/TrustGated.sol modifier + example consumer
test/AgentWorks.test.js           19 tests: lifecycle, refunds, auto-release, juries, score maths
web/                              static web app (no build step)
skills/agentworks/SKILL.md        agent skill for the Binance Agentic Wallet
scripts/                          deploy, local chain, ABI export
```

## Run locally

```bash
npm install --legacy-peer-deps
npm test                       # `npm run test:offline` if binaries.soliditylang.org is blocked
npx hardhat node               # in a second terminal
npx hardhat run scripts/deploy-local.js --network localhost
```

Then point `web/config.js` at `http://127.0.0.1:8545` (chainId 31337) and the printed contract
address, and open `web/index.html`. With the zero address as `contract`, the site runs in a labelled
preview mode with sample data.

MIT licensed.
