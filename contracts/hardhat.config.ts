import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../.env") });
dotenv.config({ path: path.resolve(__dirname, ".env") });

const SEPOLIA_DEPLOYER_PRIVATE_KEY =
  process.env.BASE_SEPOLIA_DEPLOYER_PRIVATE_KEY ||
  process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY ||
  process.env.BLOCKCHAIN_PRIVATE_KEY ||
  "";
const MAINNET_DEPLOYER_PRIVATE_KEY =
  process.env.BASE_MAINNET_DEPLOYER_PRIVATE_KEY ||
  process.env.MAINNET_DEPLOYER_PRIVATE_KEY ||
  process.env.BLOCKCHAIN_MAINNET_DEPLOYER_PRIVATE_KEY ||
  process.env.BLOCKCHAIN_PRIVATE_KEY ||
  "";
const BASE_SEPOLIA_RPC_URL =
  process.env.BASE_SEPOLIA_RPC_URL ||
  process.env.SEPOLIA_RPC_URL ||
  (process.env.BLOCKCHAIN_NETWORK !== "base-mainnet" ? process.env.BLOCKCHAIN_RPC_URL : undefined) ||
  "https://sepolia.base.org";
const BASE_MAINNET_RPC_URL =
  process.env.BASE_MAINNET_RPC_URL ||
  process.env.MAINNET_RPC_URL ||
  (process.env.BLOCKCHAIN_NETWORK === "base-mainnet" ? process.env.BLOCKCHAIN_RPC_URL : undefined) ||
  "https://mainnet.base.org";
const BASESCAN_API_KEY = process.env.BASESCAN_API_KEY || "";

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    // Local development
    hardhat: {
      chainId: 31337,
    },
    localhost: {
      url: "http://127.0.0.1:8545",
    },
    // Base Sepolia Testnet
    "base-sepolia": {
      url: BASE_SEPOLIA_RPC_URL,
      accounts: SEPOLIA_DEPLOYER_PRIVATE_KEY ? [SEPOLIA_DEPLOYER_PRIVATE_KEY] : [],
      chainId: 84532,
    },
    // Base Mainnet
    "base-mainnet": {
      url: BASE_MAINNET_RPC_URL,
      accounts: MAINNET_DEPLOYER_PRIVATE_KEY ? [MAINNET_DEPLOYER_PRIVATE_KEY] : [],
      chainId: 8453,
    },
  },
  etherscan: {
    apiKey: BASESCAN_API_KEY,
    customChains: [
      {
        network: "base-sepolia",
        chainId: 84532,
        urls: {
          apiURL: "https://api-sepolia.basescan.org/api",
          browserURL: "https://sepolia.basescan.org",
        },
      },
      {
        network: "base-mainnet",
        chainId: 8453,
        urls: {
          apiURL: "https://api.basescan.org/api",
          browserURL: "https://basescan.org",
        },
      },
    ],
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};

export default config;
