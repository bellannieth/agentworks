// Usage: npx hardhat run scripts/deploy.js --network bsc
const hre = require("hardhat");

const AGENT_ID = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f"; // SPACE ID Agent ID on BNB Chain
// Stablecoins on BSC mainnet to allow as rewards (edit as needed)
const ALLOWED_TOKENS = {
  56: [
    "0x55d398326f99059fF775485246999027B3197955", // USDT (BSC-USD)
    "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", // USDC
  ],
};

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const { chainId } = await hre.ethers.provider.getNetwork();
  const agentId = process.env.AGENT_ID_ADDRESS || AGENT_ID;
  const treasury = process.env.FEE_RECIPIENT || deployer.address;

  console.log(`Deploying from ${deployer.address} on chain ${chainId}`);
  const works = await hre.ethers.deployContract("AgentWorks", [agentId, treasury]);
  await works.waitForDeployment();
  const addr = await works.getAddress();
  console.log("AgentWorks:", addr);

  for (const t of ALLOWED_TOKENS[Number(chainId)] || []) {
    await (await works.setTokenAllowed(t, true)).wait();
    console.log("allowed token", t);
  }

  console.log("\nVerify on BscScan with:");
  console.log(`npx hardhat verify --network ${hre.network.name} ${addr} ${agentId} ${treasury}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
