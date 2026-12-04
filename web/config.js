// Fill in `contract` (and `deployBlock`) after running scripts/deploy.js.
// While `contract` is the zero address, the site runs in clearly-labelled PREVIEW mode with sample data.
window.AGENTWORKS_CONFIG = {
  chainId: 56,
  chainName: "BNB Smart Chain",
  rpc: "https://bsc-dataseed.bnbchain.org",
  // tried in order if the first public node is down or rate-limits
  rpcFallbacks: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed1.defibit.io", "https://bsc-dataseed1.ninicoin.io"],
  explorer: "https://bscscan.com",
  contract: "0x3779bef77543E670F4CaB47D15051371fe0Ad9bE",
  deployBlock: 0, // TODO: set to the deployment block from BscScan (used to load jury evidence quickly)
  agentId: "0x60b9262456de011f7d15a54cdd8c48baaa8b022f",
  claimAgentIdUrl: "https://www.binance.com/en/web3wallet",
  repo: "https://github.com/bellannieth/agentworks",
  tokens: [
    { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", decimals: 18 },
    { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC", decimals: 18 },
  ],
};
