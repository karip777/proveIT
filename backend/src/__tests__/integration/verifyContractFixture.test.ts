import request from 'supertest';
import primaryFixture from '@proveit/verification-contract/fixtures/primary.json';
import { prismaMock } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findUnique.mockReset();
});

describe('GET /api/v1/verify/:id public contract fixture', () => {
  it('matches the open-source verifier fixture field shape', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({
      id: primaryFixture.id,
      fileHash: primaryFixture.file_hash,
      wordCode: primaryFixture.word_code,
      wordCodeVersion: 1,
      filePath: 'captures/fixture.jpg',
      fileSize: primaryFixture.file_size,
      mimeType: primaryFixture.mime_type,
      capturedAt: new Date(primaryFixture.captured_at),
      uploadedAt: new Date(primaryFixture.uploaded_at),
      verified: primaryFixture.verified,
      verificationStatus: 'VERIFIED',
      showAttribution: false,
      hiddenAt: null,
      latitude: primaryFixture.latitude,
      longitude: primaryFixture.longitude,
      depthCapability: primaryFixture.depth_capability,
      screenDetected: primaryFixture.screen_detected,
      moireScore: primaryFixture.moire_score,
      moireDetected: primaryFixture.moire_detected,
      c2paEnabled: primaryFixture.c2pa.enabled,
      c2paManifestHash: null,
      c2paClaimGenerator: null,
      c2paCertIssuer: null,
      c2paTimestamp: null,
      c2paIngredients: null,
      blockchainStatus: primaryFixture.blockchain.status.toUpperCase(),
      blockchainTxHash: primaryFixture.blockchain.tx_hash,
      blockchainBlockNum: primaryFixture.blockchain.block_number,
      blockchainNetwork: primaryFixture.blockchain.network,
      blockchainTimestamp: null,
      profile: null,
      verificationLog: primaryFixture.verification_checks.map((check) => ({
        checkName: check.check,
        passed: check.passed,
        checkedAt: new Date(check.checked_at),
      })),
    });

    const res = await request(app).get(`/api/v1/verify/${primaryFixture.id}`);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([...Object.keys(primaryFixture), 'word_code_version'].sort());
    expect(Object.keys(res.body.c2pa).sort()).toEqual(Object.keys(primaryFixture.c2pa).sort());
    expect(Object.keys(res.body.blockchain).sort()).toEqual(Object.keys(primaryFixture.blockchain).sort());
    expect(Object.keys(res.body.trust).sort()).toEqual(Object.keys(primaryFixture.trust).sort());
    expect(res.body.word_code).toBe(primaryFixture.word_code);
    expect(res.body.word_code_version).toBe(1);
    expect(res.body.file_hash).toBe(primaryFixture.file_hash);
    expect(res.body.verification_checks.map((check: { check: string }) => check.check)).toEqual(
      primaryFixture.verification_checks.map((check) => check.check),
    );
  });
});
