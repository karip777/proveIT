import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseVerificationRecord,
  sha256Hex,
  verifyDownloadedMedia,
  verifyProveItArtifact,
  verifyWordCode,
  type ProveItRegistryClient,
  type PublicVerificationRecord,
} from '../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, '..', 'fixtures');

async function readJsonFixture(name: string): Promise<PublicVerificationRecord> {
  return parseVerificationRecord(JSON.parse(await readFile(join(fixtureDir, name), 'utf8')));
}

async function readBytesFixture(name: string): Promise<Buffer> {
  return readFile(join(fixtureDir, name));
}

function cloneRecord(record: PublicVerificationRecord, overrides: Partial<PublicVerificationRecord> = {}) {
  return {
    ...structuredClone(record),
    ...overrides,
  };
}

function mockBlockchainClient(overrides: Partial<{
  captureId: string;
  verified: boolean;
  c2paManifestHash: string;
  valid: boolean;
}> = {}): ProveItRegistryClient {
  return {
    async getRecord(contentHash) {
      return {
        contentHash,
        c2paManifestHash: overrides.c2paManifestHash ?? 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        submitter: '0x0000000000000000000000000000000000000001',
        capturedAt: new Date('2026-04-01T12:00:00.000Z'),
        registeredAt: new Date('2026-04-01T12:02:00.000Z'),
        verified: overrides.verified ?? true,
        captureId: overrides.captureId ?? 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        devicePlatform: 'ios',
      };
    },
    async verifyCapture() {
      return {
        valid: overrides.valid ?? true,
        reason: overrides.valid === false ? 'Capture ID mismatch' : '',
      };
    },
  };
}

describe('public verification schema', () => {
  it('accepts the current backend public verify fixture', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    assert.equal(record.id, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    assert.equal(record.word_code, 'evaporimeter·sept·interlude');
  });
});

describe('hash checks', () => {
  it('passes canonical download bytes that match file_hash', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const bytes = await readBytesFixture('canonical-media.txt');
    assert.equal(sha256Hex(bytes), record.file_hash);

    const check = verifyDownloadedMedia(record, bytes);
    assert.equal(check.status, 'pass');
  });

  it('fails canonical bytes that do not match file_hash', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const check = verifyDownloadedMedia(record, await readBytesFixture('tampered-media.txt'));
    assert.equal(check.status, 'fail');
  });

  it('warns when display media differs from canonical download bytes', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const check = verifyDownloadedMedia(record, await readBytesFixture('display-media.txt'), {
      source: 'display_media',
    });
    assert.equal(check.status, 'warning');
    assert.equal(check.id, 'display_media_hash_warning');
  });
});

describe('word-code checks', () => {
  it('accepts collision-safe fallback codes derived from later hash windows', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const check = verifyWordCode(record);
    assert.equal(check.status, 'warning');
  });

  it('fails malformed word codes', async () => {
    const record = cloneRecord(await readJsonFixture('current-backend-public-verify.json'), {
      word_code: 'not-a-valid-shape',
    });
    assert.equal(verifyWordCode(record).status, 'fail');
  });
});

describe('structured report', () => {
  it('returns structured checks, warnings, and backend assertions', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const report = await verifyProveItArtifact({
      record,
      canonicalMediaBytes: await readBytesFixture('canonical-media.txt'),
      displayMediaBytes: await readBytesFixture('display-media.txt'),
      c2paManifest: {
        claim_generator: 'ProveIT/1.0.0',
        assertions: [{
          label: 'proveit.verification',
          data: { originalFileHash: record.file_hash },
        }],
      },
      blockchainClient: mockBlockchainClient(),
    });

    assert.equal(report.checks.some((check) => check.status === 'backend_assertion'), true);
    assert.equal(report.warnings.some((warning) => warning.id === 'display_media_hash_warning'), true);
    assert.equal(report.independentlyVerified.includes('canonical_file_hash'), true);
    assert.equal(report.independentlyVerified.includes('public_json_schema'), false);
    assert.equal(report.independentlyVerified.includes('c2pa_manifest_present'), false);
    assert.equal(report.independentlyVerified.includes('blockchain_capture_id'), true);
  });

  it('marks pending and failed records without pretending they are independently verified', async () => {
    const base = await readJsonFixture('current-backend-public-verify.json');
    const pending = cloneRecord(base, {
      verified: false,
      verification_status: 'pending',
      blockchain: {
        ...base.blockchain,
        status: 'pending',
        tx_hash: null,
        block_number: null,
        explorer_url: null,
        registered_at: null,
      },
    });
    const failed = cloneRecord(base, {
      verified: false,
      verification_status: 'failed',
      failure_reason: 'device_signature_failed',
      blockchain: {
        ...base.blockchain,
        status: 'failed',
        tx_hash: null,
        block_number: null,
        explorer_url: null,
        registered_at: null,
      },
    });

    const pendingReport = await verifyProveItArtifact({ record: pending });
    const failedReport = await verifyProveItArtifact({ record: failed });

    assert.equal(pendingReport.checks.find((check) => check.id === 'blockchain_record')?.status, 'not_checked');
    assert.equal(failedReport.checks.find((check) => check.id === 'blockchain_record')?.status, 'not_applicable');
    assert.equal(failedReport.assertions.some((assertion) => assertion.id === 'backend_verification_status'), true);
  });

  it('warns when C2PA is claimed but no manifest is supplied', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const report = await verifyProveItArtifact({ record });
    assert.equal(report.checks.find((check) => check.id === 'c2pa_manifest_present')?.status, 'warning');
  });

  it('fails blockchain mismatches from a read-only registry client', async () => {
    const record = await readJsonFixture('current-backend-public-verify.json');
    const report = await verifyProveItArtifact({
      record,
      blockchainClient: mockBlockchainClient({
        captureId: 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee',
        valid: false,
      }),
    });

    assert.equal(report.checks.find((check) => check.id === 'blockchain_capture_id')?.status, 'fail');
    assert.equal(report.checks.find((check) => check.id === 'blockchain_contract_verify_capture')?.status, 'fail');
  });
});
