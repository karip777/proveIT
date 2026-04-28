import { sha256Hex, type ByteInput } from './hash.js';
import { threeWordCode, threeWordsAtOffset } from './word-code.js';
import { verifyC2paConsistency, type C2paManifestLike } from './c2pa.js';
import { verifyBlockchainRecord, type ProveItRegistryClient } from './blockchain.js';
import { createReport, type VerificationCheck, type VerificationReport } from './report.js';
import { parseVerificationRecord, type PublicVerificationRecord } from './schema.js';

export interface VerifyMediaOptions {
  source?: 'canonical_download' | 'display_media';
}

export interface VerifyArtifactOptions {
  record: unknown;
  canonicalMediaBytes?: ByteInput;
  displayMediaBytes?: ByteInput;
  c2paManifest?: C2paManifestLike | null;
  blockchainClient?: ProveItRegistryClient | null;
}

export function verifyDownloadedMedia(
  record: PublicVerificationRecord,
  mediaBytes: ByteInput,
  options: VerifyMediaOptions = {},
): VerificationCheck {
  const actual = sha256Hex(mediaBytes);
  const source = options.source ?? 'canonical_download';
  const matches = actual === record.file_hash.toLowerCase();

  if (source === 'display_media' && !matches) {
    return {
      id: 'display_media_hash_warning',
      category: 'hash',
      status: 'warning',
      summary: 'Display media bytes do not match file_hash; use the canonical download for file-hash verification.',
      details: {
        expected: record.file_hash,
        actual,
      },
    };
  }

  return {
    id: 'canonical_file_hash',
    category: 'hash',
    status: matches ? 'pass' : 'fail',
    summary: matches
      ? 'Canonical media SHA-256 matches the public file_hash.'
      : 'Canonical media SHA-256 does not match the public file_hash.',
    details: {
      expected: record.file_hash,
      actual,
    },
  };
}

export function verifyWordCode(record: PublicVerificationRecord): VerificationCheck {
  const normalised = record.word_code.replace(/[\u00B7·.,\-\s]+/g, '\u00B7').toLowerCase();
  const parts = normalised.split('\u00B7');
  if (parts.length !== 3 && parts.length !== 4) {
    return {
      id: 'word_code_consistency',
      category: 'word_code',
      status: 'fail',
      summary: 'Public word_code is malformed.',
      details: { word_code: record.word_code },
    };
  }

  const primary = threeWordCode(record.file_hash).toLowerCase();
  const candidateCodes = [0, 6, 12, 18, 24].map((offset) => (
    threeWordsAtOffset(record.file_hash, offset).join('\u00B7').toLowerCase()
  ));
  const baseWithSuffix = /^\d+$/.test(parts[3] ?? '') && normalised.startsWith(`${primary}\u00B7`);
  const matches = candidateCodes.includes(normalised) || baseWithSuffix;

  return {
    id: 'word_code_consistency',
    category: 'word_code',
    status: matches ? (normalised === primary ? 'pass' : 'warning') : 'fail',
    summary: matches
      ? normalised === primary
        ? 'Public word_code matches the primary hash-derived code.'
        : 'Public word_code is a valid collision-safe fallback for the hash.'
      : 'Public word_code is not derived from the public file_hash.',
    details: {
      expected_primary: primary,
      actual: normalised,
    },
  };
}

export function backendAssertionChecks(record: PublicVerificationRecord): VerificationCheck[] {
  return [
    {
      id: 'backend_verification_status',
      category: 'backend',
      status: 'backend_assertion',
      summary: 'Verification status is asserted by the ProveIT backend.',
      details: {
        verified: record.verified,
        verification_status: record.verification_status,
        failure_reason: record.failure_reason ?? null,
      },
    },
    {
      id: 'backend_device_trust',
      category: 'backend',
      status: 'backend_assertion',
      summary: 'Device signature, App Attest, Play Integrity, registration, and scene-analysis checks depend on ProveIT backend verification state.',
      details: {
        trust: record.trust,
        verification_checks: record.verification_checks,
      },
    },
  ];
}

export async function verifyProveItArtifact(options: VerifyArtifactOptions): Promise<VerificationReport> {
  const checks: VerificationCheck[] = [];
  const record = parseVerificationRecord(options.record);

  checks.push({
    id: 'public_json_schema',
    category: 'schema',
    status: 'pass',
    summary: 'Public verification JSON matches the expected schema.',
  });

  if (options.canonicalMediaBytes) {
    checks.push(verifyDownloadedMedia(record, options.canonicalMediaBytes, { source: 'canonical_download' }));
  } else {
    checks.push({
      id: 'canonical_file_hash',
      category: 'hash',
      status: 'not_checked',
      summary: 'Canonical downloaded media bytes were not supplied.',
    });
  }

  if (options.displayMediaBytes) {
    checks.push(verifyDownloadedMedia(record, options.displayMediaBytes, { source: 'display_media' }));
  }

  checks.push(verifyWordCode(record));
  checks.push(...verifyC2paConsistency(record, options.c2paManifest));
  checks.push(...await verifyBlockchainRecord(record, options.blockchainClient));
  checks.push(...backendAssertionChecks(record));

  return createReport(checks);
}
