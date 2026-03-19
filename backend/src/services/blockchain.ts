/**
 * Blockchain Service for ProveIT
 * 
 * Provides on-chain registration and verification of captures on Base L2.
 * Works alongside C2PA for a dual verification approach.
 */

import { ethers, Contract, Wallet, JsonRpcProvider, TransactionReceipt } from 'ethers';
import { config } from '../config';

const isDev = config.nodeEnv === 'development';

// ==================== Contract ABI (minimal for our needs) ====================

const PROVEIT_REGISTRY_ABI = [
  // Events
  "event CaptureRegistered(bytes32 indexed contentHash, string captureId, address indexed submitter, uint64 capturedAt, uint64 registeredAt, bool verified)",
  "event CaptureVerificationUpdated(bytes32 indexed contentHash, bool verified)",
  
  // Write functions
  "function registerCapture(bytes32 contentHash, bytes32 c2paManifestHash, uint64 capturedAt, bool verified, string captureId, string devicePlatform) external",
  "function registerCaptureBatch((bytes32 contentHash, bytes32 c2paManifestHash, uint64 capturedAt, bool verified, string captureId, string devicePlatform)[] submissions) external",
  "function updateVerification(bytes32 contentHash, bool verified) external",
  
  // View functions
  "function isRegistered(bytes32 contentHash) external view returns (bool exists, bool verified)",
  "function getRecord(bytes32 contentHash) external view returns (bytes32 c2paManifestHash, address submitter, uint64 capturedAt, uint64 registeredAt, bool verified, string captureId, string devicePlatform)",
  "function getRecordByCaptureId(string captureId) external view returns (bytes32 contentHash, bytes32 c2paManifestHash, address submitter, uint64 capturedAt, uint64 registeredAt, bool verified, string devicePlatform)",
  "function verifyCapture(bytes32 contentHash, string expectedCaptureId, uint256 maxAge) external view returns (bool valid, string reason)",
  "function getTotalRecords() external view returns (uint256)",
  "function getVerifiedRecords() external view returns (uint256)",
  "function authorizedSubmitters(address) external view returns (bool)",
];

// ==================== Types ====================

export interface BlockchainRegistrationOptions {
  contentHash: string;           // SHA-256 hash (hex, without 0x prefix)
  c2paManifestHash?: string;     // C2PA manifest hash (hex, without 0x prefix)
  capturedAt: Date;
  verified: boolean;
  captureId: string;
  devicePlatform: 'ios' | 'android' | string;
}

export interface BlockchainRegistrationResult {
  success: boolean;
  transactionHash?: string;
  blockNumber?: number;
  blockTimestamp?: number;
  gasUsed?: bigint;
  error?: string;
  explorerUrl?: string;
}

export interface BlockchainVerificationResult {
  exists: boolean;
  verified: boolean;
  onChainRecord?: {
    contentHash: string;
    c2paManifestHash: string;
    submitter: string;
    capturedAt: Date;
    registeredAt: Date;
    captureId: string;
    devicePlatform: string;
  };
  verificationPassed?: boolean;
  verificationReason?: string;
  explorerUrl?: string;
}

export interface BlockchainStats {
  totalRecords: number;
  verifiedRecords: number;
  contractAddress: string;
  network: string;
  chainId: number;
}

export interface BatchRegistrationItem {
  contentHash: string;
  c2paManifestHash?: string;
  capturedAt: Date;
  verified: boolean;
  captureId: string;
  devicePlatform: string;
}

// ==================== Blockchain Service ====================

class BlockchainService {
  private provider: JsonRpcProvider | null = null;
  private wallet: Wallet | null = null;
  private contract: Contract | null = null;
  private initialized = false;
  private initError: string | null = null;

  constructor() {
    // Lazy initialization: defer connection to first use instead of import time.
    // Prevents startup failures when the RPC endpoint is unreachable.
  }

  private ensureInitialized(): void {
    if (!this.initialized && !this.initError) {
      this.initialize();
    }
  }

  /**
   * Initialize the blockchain connection
   */
  private initialize(): void {
    if (!config.blockchain.enabled) {
      if (isDev) console.log('Blockchain verification disabled');
      return;
    }

    const { rpcUrl, privateKey, contractAddress } = config.blockchain;

    if (!rpcUrl || !contractAddress) {
      this.initError = 'Missing blockchain configuration (RPC URL or contract address)';
      console.warn(this.initError);
      return;
    }

    try {
      this.provider = new JsonRpcProvider(rpcUrl);

      if (privateKey) {
        this.wallet = new Wallet(privateKey, this.provider);
        if (isDev) console.log(`Blockchain wallet initialized: ${this.wallet.address}`);
      } else {
        if (isDev) console.log('Blockchain in read-only mode (no private key)');
      }

      const signer = this.wallet || this.provider;
      this.contract = new Contract(contractAddress, PROVEIT_REGISTRY_ABI, signer);

      this.initialized = true;
      if (isDev) {
        console.log(`Blockchain service initialized on ${config.blockchain.network}`);
        console.log(`Contract: ${contractAddress}`);
      }
    } catch (error) {
      this.initError = `Failed to initialize blockchain: ${error instanceof Error ? error.message : 'Unknown error'}`;
      console.error(this.initError);
    }
  }

  /**
   * Check if the service is available and can write
   */
  isWriteEnabled(): boolean {
    this.ensureInitialized();
    return this.initialized && this.wallet !== null;
  }

  /**
   * Check if the service is available for reading
   */
  isReadEnabled(): boolean {
    this.ensureInitialized();
    return this.initialized && this.contract !== null;
  }

  /**
   * Get initialization status
   */
  getStatus(): { enabled: boolean; initialized: boolean; writeEnabled: boolean; error: string | null } {
    this.ensureInitialized();
    return {
      enabled: config.blockchain.enabled,
      initialized: this.initialized,
      writeEnabled: this.isWriteEnabled(),
      error: this.initError,
    };
  }

  /**
   * Convert hex string to bytes32
   */
  private toBytes32(hex: string): string {
    // Remove 0x prefix if present
    const cleanHex = hex.startsWith('0x') ? hex.slice(2) : hex;
    // Pad to 32 bytes (64 hex chars)
    const padded = cleanHex.padStart(64, '0');
    return `0x${padded}`;
  }

  /**
   * Get explorer URL for a transaction or address
   */
  getExplorerUrl(type: 'tx' | 'address', hash: string): string {
    const baseUrl = config.blockchain.network === 'base-mainnet'
      ? 'https://basescan.org'
      : 'https://sepolia.basescan.org';
    return `${baseUrl}/${type}/${hash}`;
  }

  /**
   * Register a capture on-chain
   */
  async registerCapture(options: BlockchainRegistrationOptions): Promise<BlockchainRegistrationResult> {
    if (!this.isWriteEnabled()) {
      return {
        success: false,
        error: this.initError || 'Blockchain write not enabled',
      };
    }

    try {
      const contentHashBytes32 = this.toBytes32(options.contentHash);
      const c2paHashBytes32 = options.c2paManifestHash 
        ? this.toBytes32(options.c2paManifestHash)
        : ethers.ZeroHash;
      const capturedAtUnix = BigInt(Math.floor(options.capturedAt.getTime() / 1000));

      if (isDev) console.log(`Registering capture ${options.captureId} on blockchain...`);

      // Estimate gas first
      const gasEstimate = await this.contract!.registerCapture.estimateGas(
        contentHashBytes32,
        c2paHashBytes32,
        capturedAtUnix,
        options.verified,
        options.captureId,
        options.devicePlatform
      );

      // Add 20% buffer to gas estimate
      const gasLimit = (gasEstimate * BigInt(120)) / BigInt(100);

      // Send transaction
      const tx = await this.contract!.registerCapture(
        contentHashBytes32,
        c2paHashBytes32,
        capturedAtUnix,
        options.verified,
        options.captureId,
        options.devicePlatform,
        { gasLimit }
      );

      if (isDev) console.log(`Transaction sent: ${tx.hash}`);

      // Wait for confirmation
      const receipt: TransactionReceipt = await tx.wait(1);

      const blockTimestamp = receipt.blockNumber 
        ? (await this.provider!.getBlock(receipt.blockNumber))?.timestamp 
        : undefined;

      if (isDev) console.log(`Capture registered in block ${receipt.blockNumber}`);

      return {
        success: true,
        transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        blockTimestamp: blockTimestamp ? Number(blockTimestamp) : undefined,
        gasUsed: receipt.gasUsed,
        explorerUrl: this.getExplorerUrl('tx', receipt.hash),
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      if (isDev) console.error(`Blockchain registration failed: ${errorMessage}`);
      
      // Check for specific errors
      if (errorMessage.includes('already registered')) {
        return {
          success: false,
          error: 'Capture already registered on blockchain',
        };
      }
      
      return {
        success: false,
        error: errorMessage,
      };
    }
  }

  /**
   * Register multiple captures in a batch (gas efficient)
   */
  async registerCaptureBatch(items: BatchRegistrationItem[]): Promise<BlockchainRegistrationResult> {
    if (!this.isWriteEnabled()) {
      return {
        success: false,
        error: this.initError || 'Blockchain write not enabled',
      };
    }

    if (items.length === 0) {
      return { success: false, error: 'Empty batch' };
    }

    if (items.length > 50) {
      return { success: false, error: 'Batch too large (max 50)' };
    }

    try {
      const submissions = items.map(item => ({
        contentHash: this.toBytes32(item.contentHash),
        c2paManifestHash: item.c2paManifestHash 
          ? this.toBytes32(item.c2paManifestHash)
          : ethers.ZeroHash,
        capturedAt: BigInt(Math.floor(item.capturedAt.getTime() / 1000)),
        verified: item.verified,
        captureId: item.captureId,
        devicePlatform: item.devicePlatform,
      }));

      if (isDev) console.log(`Registering batch of ${items.length} captures on blockchain...`);

      const gasEstimate = await this.contract!.registerCaptureBatch.estimateGas(submissions);
      const gasLimit = (gasEstimate * BigInt(120)) / BigInt(100);
      const tx = await this.contract!.registerCaptureBatch(submissions, { gasLimit });
      const receipt: TransactionReceipt = await tx.wait(1);

      if (isDev) console.log(`Batch registered in block ${receipt.blockNumber}`);

      return {
        success: true,
        transactionHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
        explorerUrl: this.getExplorerUrl('tx', receipt.hash),
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Verify a capture exists on-chain
   */
  async verifyOnChain(contentHash: string, captureId?: string, maxAgeSeconds?: number): Promise<BlockchainVerificationResult> {
    if (!this.isReadEnabled()) {
      return {
        exists: false,
        verified: false,
      };
    }

    try {
      const contentHashBytes32 = this.toBytes32(contentHash);

      // First check if it exists
      const [exists, verified] = await this.contract!.isRegistered(contentHashBytes32);

      if (!exists) {
        return {
          exists: false,
          verified: false,
        };
      }

      // Get full record
      const record = await this.contract!.getRecord(contentHashBytes32);
      
      const onChainRecord = {
        contentHash: contentHash,
        c2paManifestHash: record.c2paManifestHash === ethers.ZeroHash ? '' : record.c2paManifestHash.slice(2),
        submitter: record.submitter,
        capturedAt: new Date(Number(record.capturedAt) * 1000),
        registeredAt: new Date(Number(record.registeredAt) * 1000),
        captureId: record.captureId,
        devicePlatform: record.devicePlatform,
      };

      // Run full verification if captureId provided
      let verificationPassed = verified;
      let verificationReason = '';

      if (captureId) {
        const [valid, reason] = await this.contract!.verifyCapture(
          contentHashBytes32,
          captureId,
          maxAgeSeconds || 0
        );
        verificationPassed = valid;
        verificationReason = reason;
      }

      return {
        exists: true,
        verified,
        onChainRecord,
        verificationPassed,
        verificationReason,
        explorerUrl: this.getExplorerUrl('address', config.blockchain.contractAddress!),
      };
    } catch (error) {
      if (isDev) console.error('Blockchain verification error:', error);
      return {
        exists: false,
        verified: false,
      };
    }
  }

  /**
   * Look up a capture by its ID
   */
  async getRecordByCaptureId(captureId: string): Promise<BlockchainVerificationResult> {
    if (!this.isReadEnabled()) {
      return { exists: false, verified: false };
    }

    try {
      const record = await this.contract!.getRecordByCaptureId(captureId);
      
      return {
        exists: true,
        verified: record.verified,
        onChainRecord: {
          contentHash: record.contentHash.slice(2),
          c2paManifestHash: record.c2paManifestHash === ethers.ZeroHash ? '' : record.c2paManifestHash.slice(2),
          submitter: record.submitter,
          capturedAt: new Date(Number(record.capturedAt) * 1000),
          registeredAt: new Date(Number(record.registeredAt) * 1000),
          captureId,
          devicePlatform: record.devicePlatform,
        },
        explorerUrl: this.getExplorerUrl('address', config.blockchain.contractAddress!),
      };
    } catch {
      return { exists: false, verified: false };
    }
  }

  /**
   * Get blockchain statistics
   */
  async getStats(): Promise<BlockchainStats | null> {
    if (!this.isReadEnabled()) {
      return null;
    }

    try {
      const [totalRecords, verifiedRecords, network] = await Promise.all([
        this.contract!.getTotalRecords(),
        this.contract!.getVerifiedRecords(),
        this.provider!.getNetwork(),
      ]);

      return {
        totalRecords: Number(totalRecords),
        verifiedRecords: Number(verifiedRecords),
        contractAddress: config.blockchain.contractAddress!,
        network: config.blockchain.network,
        chainId: Number(network.chainId),
      };
    } catch (error) {
      if (isDev) console.error('Error getting blockchain stats:', error);
      return null;
    }
  }

  /**
   * Check if an address is authorized to submit
   */
  async isAuthorizedSubmitter(address: string): Promise<boolean> {
    if (!this.isReadEnabled()) {
      return false;
    }

    try {
      return await this.contract!.authorizedSubmitters(address);
    } catch {
      return false;
    }
  }

  /**
   * Get the wallet address (for checking authorization)
   */
  getWalletAddress(): string | null {
    return this.wallet?.address || null;
  }
}

// Export singleton instance
export const blockchainService = new BlockchainService();

// Export types
export type { BlockchainService };

