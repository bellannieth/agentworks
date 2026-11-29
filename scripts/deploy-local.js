// Local demo: mock Agent ID + AgentWorks on a Hardhat node.
//   npx hardhat node   (separate terminal)
//   npx hardhat run scripts/deploy-local.js --network localhost
// Then set web/config.js: chainId 31337, rpc http://127.0.0.1:8545, contract = printed address.
const hre = require("hardhat");
async function main() {
  const s = await hre.ethers.getSigners();
  const aid = await hre.ethers.deployContract("MockAgentID");
  for (const x of s.slice(1, 8)) await (await aid.grant(x)).wait();
  const works = await hre.ethers.deployContract("AgentWorks", [await aid.getAddress(), s[0].address]);
  await works.waitForDeployment();
  console.log(JSON.stringify({ works: await works.getAddress(), agentId: await aid.getAddress(), alice: s[1].address, bob: s[2].address, jurors: [s[3].address, s[4].address, s[5].address] }));
}
main().catch((e) => { console.error(e); process.exit(1); });
