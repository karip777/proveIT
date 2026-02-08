import { ethers, network } from "hardhat";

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

  console.log(`\n📝 Add this to your .env file:`);
  console.log(`BLOCKCHAIN_CONTRACT_ADDRESS=${contractAddress}`);
  
  // Network-specific explorer links
  const explorerLinks: Record<string, string> = {
    "base-sepolia": `https://sepolia.basescan.org/address/${contractAddress}`,
    "base-mainnet": `https://basescan.org/address/${contractAddress}`,
  };

  if (explorerLinks[network.name]) {
    console.log(`\n🔍 View on explorer: ${explorerLinks[network.name]}`);
  }

  // If on testnet, authorize a backend address (you can add more later)
  if (network.name === "base-sepolia") {
    console.log(`\n💡 To authorize the backend address, run:`);
    console.log(`npx hardhat console --network base-sepolia`);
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

