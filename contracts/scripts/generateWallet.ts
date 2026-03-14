import { ethers } from "hardhat";

async function main() {
  const wallet = ethers.Wallet.createRandom();

  console.log("\n=== New ProveIT Deployer Wallet ===\n");
  console.log(`Address:     ${wallet.address}`);
  console.log(`Private Key: ${wallet.privateKey}`);
  console.log(`\nNext steps:`);
  console.log(`  1. Fund this address with Base Sepolia ETH from https://www.base.org/faucet`);
  console.log(`  2. Export the private key:`);
  console.log(`     export BLOCKCHAIN_PRIVATE_KEY=${wallet.privateKey}`);
  console.log(`  3. Deploy the contract:`);
  console.log(`     npm run deploy:base-sepolia`);
  console.log(`\nSave the private key securely — it cannot be recovered.\n`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
