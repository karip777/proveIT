import { ethers, network } from "hardhat";

const BACKEND_SUBMITTER_ADDRESS =
  process.env.MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BASE_MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BACKEND_SUBMITTER_ADDRESS ||
  process.env.BLOCKCHAIN_BACKEND_SUBMITTER_ADDRESS ||
  "";

async function main() {
  console.log(`\n🚀 Deploying ProveITRegistry to ${network.name}...\n`);

  const [deployer] = await ethers.getSigners();
  console.log(`📍 Deployer address: ${deployer.address}`);
  
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`💰 Deployer balance: ${ethers.formatEther(balance)} ETH\n`);

  // Deploy the contract
  const ProveITRegistry = await ethers.getContractFactory("ProveITRegistry");
  const registry = await ProveITRegistry.deploy();
  
  await registry.waitForDeployment();
  const contractAddress = await registry.getAddress();

  console.log(`✅ ProveITRegistry deployed to: ${contractAddress}`);
  console.log(`📋 Transaction hash: ${registry.deploymentTransaction()?.hash}`);

  // Verify deployment
  const owner = await registry.owner();
  console.log(`👤 Contract owner: ${owner}`);
  
  const totalRecords = await registry.totalRecords();
  console.log(`📊 Total records: ${totalRecords.toString()}`);

  if (BACKEND_SUBMITTER_ADDRESS) {
    if (!ethers.isAddress(BACKEND_SUBMITTER_ADDRESS)) {
      throw new Error(`Invalid backend submitter address: ${BACKEND_SUBMITTER_ADDRESS}`);
    }

    const normalizedSubmitter = ethers.getAddress(BACKEND_SUBMITTER_ADDRESS);
    const alreadyAuthorized = await registry.authorizedSubmitters(normalizedSubmitter);
    if (alreadyAuthorized) {
      console.log(`✅ Backend submitter already authorized: ${normalizedSubmitter}`);
    } else {
      console.log(`🔐 Authorizing backend submitter: ${normalizedSubmitter}`);
      const tx = await registry.authorizeSubmitter(normalizedSubmitter);
      await tx.wait(1);
      console.log(`✅ Backend submitter authorized in tx: ${tx.hash}`);
    }
  }

  console.log(`\n📝 Backend environment values:`);
  if (network.name === "base-mainnet") {
    console.log(`BLOCKCHAIN_NETWORK=base-mainnet`);
    console.log(`BLOCKCHAIN_RPC_URL=<your Base mainnet RPC endpoint>`);
  } else if (network.name === "base-sepolia") {
    console.log(`BLOCKCHAIN_NETWORK=base-sepolia`);
    console.log(`BLOCKCHAIN_RPC_URL=<your Base Sepolia RPC endpoint>`);
  }
  console.log(`BLOCKCHAIN_CONTRACT_ADDRESS=${contractAddress}`);
  
  // Network-specific explorer links
  const explorerLinks: Record<string, string> = {
    "base-sepolia": `https://sepolia.basescan.org/address/${contractAddress}`,
    "base-mainnet": `https://basescan.org/address/${contractAddress}`,
  };

  if (explorerLinks[network.name]) {
    console.log(`\n🔍 View on explorer: ${explorerLinks[network.name]}`);
  }

  if (!BACKEND_SUBMITTER_ADDRESS && (network.name === "base-sepolia" || network.name === "base-mainnet")) {
    console.log(`\n💡 To authorize the backend address, run:`);
    console.log(`npx hardhat console --network ${network.name}`);
    console.log(`> const registry = await ethers.getContractAt("ProveITRegistry", "${contractAddress}")`);
    console.log(`> await registry.authorizeSubmitter("YOUR_BACKEND_ADDRESS")`);
  }

  return contractAddress;
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
