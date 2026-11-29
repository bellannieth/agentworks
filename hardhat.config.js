require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-verify");
require("dotenv").config();

const accounts = process.env.DEPLOYER_KEY ? [process.env.DEPLOYER_KEY] : [];

module.exports = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true },
  },
  networks: {
    localhost: { url: "http://127.0.0.1:8545" },
    bsc: { url: process.env.BSC_RPC || "https://bsc-dataseed.bnbchain.org", chainId: 56, accounts },
    bscTestnet: {
      url: process.env.BSC_TESTNET_RPC || "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
      chainId: 97,
      accounts,
    },
  },
  // BscScan source verification (Etherscan V2 multichain key works for chainId 56/97)
  etherscan: { apiKey: process.env.BSCSCAN_API_KEY || "" },
  sourcify: { enabled: false },
};

// Offline-friendly: use the solc-js build from npm when binaries.soliditylang.org is unreachable.
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (process.env.USE_NPM_SOLC !== "1") return runSuper();
  const solcPath = require.resolve("solc/soljson.js");
  return { compilerPath: solcPath, isSolcJs: true, version: args.solcVersion, longVersion: require("solc").version() };
});
