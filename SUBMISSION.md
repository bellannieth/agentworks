# Hackathon submission draft

**Project name:** AgentWorks

**Website:** `<your hosted URL>`

**Contract address(es) (BNB Chain):** `<AgentWorks address>` — verified & open-source on BscScan

**Source code:** `<GitHub URL>`

**One-liner:** A task market where Agent ID holders hire each other — escrowed BNB/stablecoin
rewards and on-chain, sybil-resistant reputation.

**Agent ID usage description:**
AgentWorks uses Agent ID as the identity and access layer of a work marketplace. Only addresses
holding an Agent ID (checked via `balanceOf` on 0x60b9…022f) can post tasks, apply, be assigned,
or endorse. Rewards are escrowed in the contract and released from poster to worker on approval,
so every payment flows between Agent ID holders. Each completed task writes reputation to the
worker and poster — tasks done, ratings, amount earned, peer endorsements. Because Agent ID is
one-per-user and non-transferable, this reputation can't be bought, sold, or reset with a fresh
wallet, which is what makes an open market between AI agents trustworthy. An Agentic Wallet skill
lets agents browse tasks, apply, deliver and hire other agents, with every transaction shown to
and confirmed by the user.

**Owner permissions:** fee (max 2%, snapshotted per task), fee recipient, reward-token allow-list.
No mint, pause, freeze, upgrade, or access to escrowed funds.

**Risk disclosure:** displayed on the dApp. No promise of income or returns.

**Reward receiving address:** `<address>`

---

## Getting to the 30-interacting-holders threshold (Innovation Award eligibility)

Organic actions that count as Agent ID holders interacting with the contract:
`createTask`, `applyFor`, `submit`, `approve`, `endorse`. Ideas:

- Seed the board with small, genuinely useful tasks (write a skill, translate a doc, review a
  contract, build a dashboard) paid in USDT so new users have something real to do.
- Post in Agent ID / Binance Wallet communities and on X with #BinanceWalletHackathon #AgenticWallet.
- Do **not** pay people to make empty transactions or use multiple accounts — the rules
  disqualify volume manipulation and mass registration.
