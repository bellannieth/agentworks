// Fill in `contract` (and `deployBlock`) after running scripts/deploy.js.
// While `contract` is the zero address, the site runs in clearly-labelled PREVIEW mode with sample data.
window.AGENTWORKS_CONFIG = {
  chainId: 56,
  chainName: "BNB Smart Chain",
  rpc: "https://bsc-dataseed.bnbchain.org",
  explorer: "https://bscscan.com",
  contract: "0x0000000000000000000000000000000000000000",
  deployBlock: 0,
  agentId: "0x60b9262456de011f7d15a54cdd8c48baaa8b022f",
  claimAgentIdUrl: "https://www.binance.com/en/web3wallet",
  repo: "https://github.com/bellannieth/agentworks",
  tokens: [
    { address: "0x55d398326f99059fF775485246999027B3197955", symbol: "USDT", decimals: 18 },
    { address: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", symbol: "USDC", decimals: 18 },
  ],
};
