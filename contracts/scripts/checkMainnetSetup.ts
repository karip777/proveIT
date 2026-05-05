import { ethers, network } from "hardhat";

const DEPLOYER_ADDRESS =
  process.env.MAINNET_DEPLOYER_ADDRESS ||
  process.env.BASE_MAINNET_DEPLOYER_ADDRESS ||
  "";
const BACKEND_SUBMITTER_ADDRESS =
  process.env.MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BASE_MAINNET_BACKEND_SUBMITTER_ADDRESS ||
  process.env.BACKEND_SUBMITTER_ADDRESS ||
  process.env.BLOCKCHAIN_BACKEND_SUBMITTER_ADDRESS ||
  "";
const CONTRACT_ADDRESS =
  process.env.BLOCKCHAIN_CONTRACT_ADDRESS ||
  process.env.MAINNET_CONTRACT_ADDRESS ||
  process.env.BASE_MAINNET_CONTRACT_ADDRESS ||
  "";
const MAINNET_DEPLOYER_PRIVATE_KEY =
  process.env.BASE_MAINNET_DEPLOYER_PRIVATE_KEY ||
  process.env.MAINNET_DEPLOYER_PRIVATE_KEY ||
  process.env.BLOCKCHAIN_MAINNET_DEPLOYER_PRIVATE_KEY ||
  "";
const BACKEND_SUBMITTER_PRIVATE_KEY =
  process.env.MAINNET_BACKEND_SUBMITTER_PRIVATE_KEY ||
  process.env.BASE_MAINNET_BACKEND_SUBMITTER_PRIVATE_KEY ||
  "";

const DEPLOYER_MIN_BALANCE_ETH = process.env.MAINNET_DEPLOYER_MIN_BALANCE_ETH || "0.002";
const SUBMITTER_MIN_BALANCE_ETH = process.env.MAINNET_SUBMITTER_MIN_BALANCE_ETH || "0.001";

function requireAddress(name: string, value: string): string {
  if (!value || !ethers.isAddress(value)) {
    throw new Error(`Set ${name} to a valid address.`);
  }
  return ethers.getAddress(value);
}

function verifyPrivateKeyMatches(name: string, privateKey: string, expectedAddress: string): void {
  if (!privateKey) return;
  const wallet = new ethers.Wallet(privateKey);
  if (ethers.getAddress(wallet.address) !== ethers.getAddress(expectedAddress)) {
    throw new Error(`${name} does not match ${expectedAddress}. It derives ${wallet.address}.`);
  }
}

async function checkBalance(label: string, address: string, minBalanceEth: string): Promise<void> {
  const balance = await ethers.provider.getBalance(address);
  const minBalance = ethers.parseEther(minBalanceEth);
  const formatted = ethers.formatEther(balance);
  const status = balance >= minBalance ? "OK" : "LOW";
  console.log(`${label} balance: ${formatted} ETH (${status}, minimum ${minBalanceEth} ETH)`);
  if (balance === 0n) {
    throw new Error(`${label} wallet has zero Base ETH.`);
  }
}

async function main() {
  const chain = await ethers.provider.getNetwork();
  if (network.name !== "base-mainnet" || chain.chainId !== 8453n) {
    throw new Error(`Run with --network base-mainnet. Current network=${network.name}, chainId=${chain.chainId}.`);
  }

  const deployerAddress = requireAddress("MAINNET_DEPLOYER_ADDRESS", DEPLOYER_ADDRESS);
  const submitterAddress = requireAddress("MAINNET_BACKEND_SUBMITTER_ADDRESS", BACKEND_SUBMITTER_ADDRESS);

  verifyPrivateKeyMatches("MAINNET_DEPLOYER_PRIVATE_KEY", MAINNET_DEPLOYER_PRIVATE_KEY, deployerAddress);
  verifyPrivateKeyMatches(
    "MAINNET_BACKEND_SUBMITTER_PRIVATE_KEY",
    BACKEND_SUBMITTER_PRIVATE_KEY,
    submitterAddress,
  );

  console.log("Base mainnet RPC check passed (chainId 8453).");
  console.log(`Deployer: ${deployerAddress}`);
  console.log(`Backend submitter: ${submitterAddress}`);

  await checkBalance("Deployer", deployerAddress, DEPLOYER_MIN_BALANCE_ETH);
  await checkBalance("Backend submitter", submitterAddress, SUBMITTER_MIN_BALANCE_ETH);

  if (CONTRACT_ADDRESS) {
    const contractAddress = requireAddress("BLOCKCHAIN_CONTRACT_ADDRESS", CONTRACT_ADDRESS);
    const code = await ethers.provider.getCode(contractAddress);
    if (code === "0x") {
      throw new Error(`No contract bytecode found at ${contractAddress}.`);
    }

    const registry = await ethers.getContractAt("ProveITRegistry", contractAddress);
    const [owner, submitterAuthorized, totalRecords, verifiedRecords] = await Promise.all([
      registry.owner(),
      registry.authorizedSubmitters(submitterAddress),
      registry.totalRecords(),
      registry.verifiedRecords(),
    ]);

    console.log(`Contract: ${contractAddress}`);
    console.log(`Contract owner: ${owner}`);
    console.log(`Backend submitter authorized: ${submitterAuthorized}`);
    console.log(`Total records: ${totalRecords.toString()}`);
    console.log(`Verified records: ${verifiedRecords.toString()}`);

    if (!submitterAuthorized) {
      throw new Error("Backend submitter is not authorized on the configured contract.");
    }
  } else {
    console.log("No BLOCKCHAIN_CONTRACT_ADDRESS set; skipping contract authorization check.");
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
