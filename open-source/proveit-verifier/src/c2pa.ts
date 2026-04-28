import type { PublicVerificationRecord } from './schema.js';
import type { VerificationCheck } from './report.js';

export interface C2paManifestLike {
  claim_generator?: string;
  assertions?: Array<{
    label?: string;
    data?: unknown;
  }>;
}

function findAssertion(manifest: C2paManifestLike, label: string) {
  return manifest.assertions?.find((assertion) => assertion.label === label);
}

function readOriginalFileHash(manifest: C2paManifestLike): string | null {
  const assertion = findAssertion(manifest, 'proveit.verification');
  const data = assertion?.data;
  if (data && typeof data === 'object' && 'originalFileHash' in data) {
    const value = (data as { originalFileHash?: unknown }).originalFileHash;
    return typeof value === 'string' ? value.toLowerCase() : null;
  }
  return null;
}

export function verifyC2paConsistency(
  record: PublicVerificationRecord,
  manifest?: C2paManifestLike | null,
): VerificationCheck[] {
  if (!record.c2pa.enabled) {
    return [{
      id: 'c2pa_manifest_present',
      category: 'c2pa',
      status: 'not_applicable',
      summary: 'Public record does not claim C2PA credentials are enabled.',
    }];
  }

  if (!manifest) {
    return [{
      id: 'c2pa_manifest_present',
      category: 'c2pa',
      status: 'warning',
      summary: 'Public record claims C2PA credentials, but no manifest was supplied for independent inspection.',
      details: {
        claim_generator: record.c2pa.claim_generator,
        manifest_hash: record.c2pa.manifest_hash,
      },
    }];
  }

  const checks: VerificationCheck[] = [{
    id: 'c2pa_manifest_present',
    category: 'c2pa',
    status: 'pass',
    summary: 'A C2PA-like manifest was supplied for inspection.',
  }];

  if (record.c2pa.claim_generator) {
    checks.push({
      id: 'c2pa_claim_generator',
      category: 'c2pa',
      status: manifest.claim_generator === record.c2pa.claim_generator ? 'pass' : 'fail',
      summary: manifest.claim_generator === record.c2pa.claim_generator
        ? 'C2PA claim generator matches the public record.'
        : 'C2PA claim generator does not match the public record.',
      details: {
        expected: record.c2pa.claim_generator,
        actual: manifest.claim_generator ?? null,
      },
    });
  }

  const manifestHash = readOriginalFileHash(manifest);
  checks.push({
    id: 'c2pa_original_hash',
    category: 'c2pa',
    status: manifestHash === record.file_hash ? 'pass' : 'warning',
    summary: manifestHash === record.file_hash
      ? 'C2PA ProveIT assertion binds to the public file hash.'
      : 'C2PA ProveIT assertion did not expose a matching original file hash.',
    details: {
      expected: record.file_hash,
      actual: manifestHash,
    },
  });

  return checks;
}
