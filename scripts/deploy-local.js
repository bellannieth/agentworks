// Local demo: mock Agent ID + AgentWorks on a Hardhat node. npx hardhat run scripts/deploy-local.js --network localhost
const hre = require("hardhat");
async function main() {
  const [owner, alice, bob] = await hre.ethers.getSigners();
  const aid = await hre.ethers.deployContract("MockAgentID");
  for (const s of [alice, bob]) await (await aid.grant(s)).wait();
  const works = await hre.ethers.deployContract("AgentWorks", [await aid.getAddress(), owner.address]);
  await works.waitForDeployment();
  console.log(JSON.stringify({ works: await works.getAddress(), alice: alice.address, bob: bob.address }));
}
main().catch((e) => { console.error(e); process.exit(1); });
