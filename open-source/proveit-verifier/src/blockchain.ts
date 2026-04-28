import { Contract, JsonRpcProvider, ethers } from 'ethers';
import { normalizeHex } from './hash.js';
import type { PublicVerificationRecord } from './schema.js';
import type { VerificationCheck } from './report.js';

export const PROVEIT_REGISTRY_ABI = [
  'function isRegistered(bytes32 contentHash) external view returns (bool exists, bool verified)',
  'function getRecord(bytes32 contentHash) external view returns (bytes32 c2paManifestHash, address submitter, uint64 capturedAt, uint64 registeredAt, bool verified, string captureId, string devicePlatform)',
  'function verifyCapture(bytes32 contentHash, string expectedCaptureId, uint256 maxAge) external view returns (bool valid, string reason)',
] as const;

export interface ProveItRegistryRecord {
  contentHash: string;
  c2paManifestHash: string;
  submitter: string;
  capturedAt: Date;
  registeredAt: Date;
  verified: boolean;
  captureId: string;
  devicePlatform: string;
}

export interface ProveItRegistryClient {
  getRecord(contentHash: string): Promise<ProveItRegistryRecord | null>;
  verifyCapture(contentHash: string, captureId: string, maxAgeSeconds?: number): Promise<{
    valid: boolean;
    reason: string;
  }>;
}

export interface EthersRegistryClientOptions {
  rpcUrl: string;
  contractAddress: string;
}

function toBytes32(hex: string): string {
  return `0x${normalizeHex(hex).padStart(64, '0')}`;
}

export class EthersProveItRegistryClient implements ProveItRegistryClient {
  private readonly contract: Contract;

  constructor(options: EthersRegistryClientOptions) {
    const provider = new JsonRpcProvider(options.rpcUrl);
    this.contract = new Contract(options.contractAddress, PROVEIT_REGISTRY_ABI, provider);
  }

  async getRecord(contentHash: string): Promise<ProveItRegistryRecord | null> {
    const contentHashBytes = toBytes32(contentHash);
    const [exists] = await this.contract.isRegistered(contentHashBytes) as [boolean, boolean];
    if (!exists) return null;

    const record = await this.contract.getRecord(contentHashBytes) as [
      string,
      string,
      bigint,
      bigint,
      boolean,
      string,
      string,
    ];

    return {
      contentHash: normalizeHex(contentHash),
      c2paManifestHash: record[0] === ethers.ZeroHash ? '' : normalizeHex(record[0]),
      submitter: record[1],
      capturedAt: new Date(Number(record[2]) * 1000),
      registeredAt: new Date(Number(record[3]) * 1000),
      verified: record[4],
      captureId: record[5],
      devicePlatform: record[6],
    };
  }

  async verifyCapture(contentHash: string, captureId: string, maxAgeSeconds = 0): Promise<{
    valid: boolean;
    reason: string;
  }> {
    const [valid, reason] = await this.contract.verifyCapture(
      toBytes32(contentHash),
      captureId,
      BigInt(maxAgeSeconds),
    ) as [boolean, string];
    return { valid, reason };
  }
}

export async function verifyBlockchainRecord(
  record: PublicVerificationRecord,
  client?: ProveItRegistryClient | null,
): Promise<VerificationCheck[]> {
  if (record.blockchain.status === 'pending' || record.blockchain.status === 'submitted') {
    return [{
      id: 'blockchain_record',
      category: 'blockchain',
      status: 'not_checked',
      summary: 'Blockchain registration is not confirmed yet.',
      details: { status: record.blockchain.status },
    }];
  }

  if (record.blockchain.status === 'failed' || record.blockchain.status === 'disabled') {
    return [{
      id: 'blockchain_record',
      category: 'blockchain',
      status: 'not_applicable',
      summary: 'Public record does not claim a confirmed blockchain anchor.',
      details: { status: record.blockchain.status },
    }];
  }

  if (!client) {
    return [{
      id: 'blockchain_record',
      category: 'blockchain',
      status: 'not_checked',
      summary: 'Blockchain status is confirmed, but no read-only registry client was supplied.',
      details: {
        network: record.blockchain.network,
        tx_hash: record.blockchain.tx_hash,
      },
    }];
  }

  const onChain = await client.getRecord(record.file_hash);
  if (!onChain) {
    return [{
      id: 'blockchain_record',
      category: 'blockchain',
      status: 'fail',
      summary: 'No on-chain registry record was found for the public file hash.',
    }];
  }

  const captureVerification = await client.verifyCapture(record.file_hash, record.id, 0);
  const checks: VerificationCheck[] = [
    {
      id: 'blockchain_content_hash',
      category: 'blockchain',
      status: 'pass',
      summary: 'On-chain registry record exists for the public file hash.',
    },
    {
      id: 'blockchain_capture_id',
      category: 'blockchain',
      status: onChain.captureId === record.id ? 'pass' : 'fail',
      summary: onChain.captureId === record.id
        ? 'On-chain capture ID matches the public record.'
        : 'On-chain capture ID does not match the public record.',
      details: {
        expected: record.id,
        actual: onChain.captureId,
      },
    },
    {
      id: 'blockchain_verified_flag',
      category: 'blockchain',
      status: onChain.verified === record.verified ? 'pass' : 'fail',
      summary: onChainVerifiedSummary(onChain.verified, record.verified),
      details: {
        public_record_verified: record.verified,
        on_chain_verified: onChain.verified,
      },
    },
    {
      id: 'blockchain_contract_verify_capture',
      category: 'blockchain',
      status: captureVerification.valid ? 'pass' : 'fail',
      summary: captureVerification.valid
        ? 'Contract verifyCapture returned valid.'
        : 'Contract verifyCapture did not validate this record.',
      details: {
        reason: captureVerification.reason,
      },
    },
  ];

  if (record.c2pa.enabled && record.c2pa.manifest_hash) {
    checks.push({
      id: 'blockchain_c2pa_manifest_hash',
      category: 'blockchain',
      status: onChain.c2paManifestHash === normalizeHex(record.c2pa.manifest_hash) ? 'pass' : 'warning',
      summary: onChain.c2paManifestHash === normalizeHex(record.c2pa.manifest_hash)
        ? 'On-chain C2PA manifest hash matches the public record.'
        : 'On-chain C2PA manifest hash was absent or did not match the public record.',
      details: {
        expected: normalizeHex(record.c2pa.manifest_hash),
        actual: onChain.c2paManifestHash,
      },
    });
  }

  return checks;
}

function onChainVerifiedSummary(onChainVerified: boolean, publicVerified: boolean): string {
  return onChainVerified === publicVerified
    ? 'On-chain verified flag matches the public record.'
    : 'On-chain verified flag does not match the public record.';
}
