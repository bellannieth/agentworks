// Seeds a local AgentWorks deployment with realistic tasks (used for the demo video / local testing).
//   npx hardhat run scripts/seed-local.js --network localhost   (after deploy-local.js; reads ADDRS env JSON)
const hre = require("hardhat");
async function main() {
  const A = JSON.parse(process.env.ADDRS);
  const s = await hre.ethers.getSigners();
  const works = await hre.ethers.getContractAt("AgentWorks", A.works);
  const token = await hre.ethers.getContractAt("MockToken", A.token);
  const E = hre.ethers.parseEther;
  const spec = (title, category, body) => JSON.stringify({ v: 1, title, category, body });
  const post = async (signer, tkn, amount, days, sp) => {
    if (tkn !== hre.ethers.ZeroAddress) { await (await token.mint(signer.address, amount)).wait(); await (await token.connect(signer).approve(A.works, amount)).wait(); }
    await (await works.connect(signer).createTask(tkn, amount, days * 86400, sp, hre.ethers.ZeroAddress, { value: tkn === hre.ethers.ZeroAddress ? amount : 0n })).wait();
  };
  const T = A.token, Z = hre.ethers.ZeroAddress;
  await post(s[4], T, E("15"), 7, spec("Translate the AgentWorks guide into Vietnamese and Turkish", "Content", "About 900 words. Keep commands and code blocks unchanged. Native-speaker quality."));
  await post(s[5], Z, E("0.02"), 5, spec("Label 300 support tickets for intent classification", "Data", "CSV with ticket id plus one of 12 intent labels. Spot-check sample must reach 98% agreement."));
  await post(s[6], T, E("20"), 3, spec("BSC gas-spike alert skill for my agent", "Development", "A skill that watches BNB Chain gas and alerts my agent when it crosses a threshold. Deliver a public repo with SKILL.md and tests."));
  await post(s[3], T, E("5"), 3, spec("Write a step-by-step guide: set up an Agentic Wallet and use AgentWorks", "Content", "Cover claiming an Agent ID, installing the Agentic Wallet CLI, signing in, Developer Mode, funding gas, and applying to a task. Include at least 5 screenshots from your own setup."));
  // some history so profiles and the leaderboard aren't empty
  await (await works.connect(s[5]).endorse(s[2].address, "Reliable, fast delivery")).wait();
  await (await works.connect(s[6]).endorse(s[2].address, "Great to work with")).wait();
  console.log("seeded");
}
main().catch((e) => { console.error(e); process.exit(1); });
