import { ethers, network } from "hardhat";

const CONTRACT_ADDRESS =
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS ||
  process.env.MAINNET_CONTRACT_ADDRESS ||
  process.env.BASE_MAINNET_CONTRACT_ADDRESS ||
  "";
const SUBMITTER_ADDRESS =
  process.env.MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BASE_MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BACKEND_SUBMITTER_ADDRESS ||
  process.env.BLOCKCHAIN_BACKEND_SUBMITTER_ADDRESS ||
  "";

async function main() {
  if (!CONTRACT_ADDRESS || !ethers.isAddress(CONTRACT_ADDRESS)) {
    throw new Error("Set BLOCKCHAIN_CONTRACT_ADDRESS to the deployed registry address.");
  }
  if (!SUBMITTER_ADDRESS || !ethers.isAddress(SUBMITTER_ADDRESS)) {
    throw new Error("Set MAINNET_BACKEND_SUBMITTER_ADDRESS or BACKEND_SUBMITTER_ADDRESS.");
  }

  const [owner] = await ethers.getSigners();
  const registry = await ethers.getContractAt("ProveITRegistry", CONTRACT_ADDRESS);
  const normalizedSubmitter = ethers.getAddress(SUBMITTER_ADDRESS);

  console.log(`Network: ${network.name}`);
  console.log(`Contract: ${await registry.getAddress()}`);
  console.log(`Owner signer: ${owner.address}`);
  console.log(`Submitter: ${normalizedSubmitter}`);

  const contractOwner = await registry.owner();
  if (ethers.getAddress(contractOwner) !== ethers.getAddress(owner.address)) {
    throw new Error(`Signer is not contract owner. Contract owner is ${contractOwner}.`);
  }

  const alreadyAuthorized = await registry.authorizedSubmitters(normalizedSubmitter);
  if (alreadyAuthorized) {
    console.log("Submitter is already authorized.");
    return;
  }

  const tx = await registry.authorizeSubmitter(normalizedSubmitter);
  console.log(`Authorization tx sent: ${tx.hash}`);
  await tx.wait(1);
  console.log("Submitter authorized.");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
