import request from 'supertest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { prismaMock } from '../helpers/mocks';
import { createPublicTestApp, createTestApp } from '../helpers/app';
import { getSignedUrl } from '../../lib/storage';

const mockHeicConvert = jest.fn();

jest.mock('heic-convert', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockHeicConvert(...args),
}));

const app = createTestApp();
const publicApp = createPublicTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findUnique.mockReset();
  mockHeicConvert.mockResolvedValue(Buffer.from('jpeg-data'));
});

const VALID_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const currentPublicVerifyFixture = JSON.parse(
  readFileSync(
    path.resolve(__dirname, '../../../../open-source/proveit-verifier/fixtures/current-backend-public-verify.json'),
    'utf8',
  ),
);

function mockCapture(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_UUID,
    fileHash: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
    wordCode: null,
    filePath: 'captures/test.jpg',
    fileSize: 2048,
    mimeType: 'image/jpeg',
    capturedAt: new Date('2025-06-01'),
    uploadedAt: new Date('2025-06-02'),
    verified: true,
    verificationStatus: 'VERIFIED',
    hiddenAt: null,
    latitude: 40.71,
    longitude: -74.00,
    depthCapability: null,
    screenDetected: null,
    moireScore: null,
    moireDetected: null,
    c2paEnabled: false,
    c2paManifestHash: null,
    c2paClaimGenerator: null,
    c2paCertIssuer: null,
    c2paTimestamp: null,
    c2paIngredients: null,
    blockchainStatus: 'CONFIRMED',
    blockchainTxHash: '0xabc123def456',
    blockchainBlockNum: 12345,
    blockchainNetwork: 'base-sepolia',
    blockchainTimestamp: new Date('2025-06-02T01:00:00Z'),
    profile: { suspendedAt: null },
    verificationLog: [],
    ...overrides,
  };
}

describe('GET /api/v1/verify/:id', () => {
  it('matches the open-source verifier public JSON fixture', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture({
      fileHash: currentPublicVerifyFixture.file_hash,
      wordCode: currentPublicVerifyFixture.word_code,
      fileSize: currentPublicVerifyFixture.file_size,
      mimeType: currentPublicVerifyFixture.mime_type,
      capturedAt: new Date(currentPublicVerifyFixture.captured_at),
      uploadedAt: new Date(currentPublicVerifyFixture.uploaded_at),
      showAttribution: true,
      latitude: 51.507351,
      longitude: -0.127758,
      depthCapability: currentPublicVerifyFixture.depth_capability,
      screenDetected: currentPublicVerifyFixture.screen_detected,
      moireScore: currentPublicVerifyFixture.moire_score,
      moireDetected: currentPublicVerifyFixture.moire_detected,
      c2paEnabled: true,
      c2paManifestHash: currentPublicVerifyFixture.c2pa.manifest_hash,
      c2paClaimGenerator: currentPublicVerifyFixture.c2pa.claim_generator,
      c2paCertIssuer: currentPublicVerifyFixture.c2pa.cert_issuer,
      c2paTimestamp: new Date(currentPublicVerifyFixture.c2pa.signed_at),
      c2paIngredients: currentPublicVerifyFixture.c2pa.ingredients,
      blockchainStatus: 'CONFIRMED',
      blockchainTxHash: currentPublicVerifyFixture.blockchain.tx_hash,
      blockchainBlockNum: currentPublicVerifyFixture.blockchain.block_number,
      blockchainNetwork: currentPublicVerifyFixture.blockchain.network,
      blockchainTimestamp: new Date(currentPublicVerifyFixture.blockchain.registered_at),
      profile: {
        suspendedAt: null,
        username: 'tester',
        displayName: 'Test User',
      },
      verificationLog: currentPublicVerifyFixture.verification_checks.map((check: {
        check: string;
        passed: boolean;
        checked_at: string;
      }) => ({
        checkName: check.check,
        passed: check.passed,
        checkedAt: new Date(check.checked_at),
      })),
    }));

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(currentPublicVerifyFixture);
  });

  it('returns verification data for a valid capture', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(VALID_UUID);
    expect(res.body.verified).toBe(true);
    expect(res.body.file_hash).toBeDefined();
    expect(res.body.word_code).toBeDefined();
    expect(res.body.word_code).toContain('·');
    expect(res.body.blockchain).toBeDefined();
    expect(res.body.blockchain.status).toBe('confirmed');
    expect(res.body.blockchain.tx_hash).toBe('0xabc123def456');
    expect(res.body.blockchain.explorer_url).toContain('basescan.org');
    expect(res.body.trust).toBeDefined();
    expect(res.body.trust.level).toBe('browser_hash_only');
  });

  it('returns 400 for invalid UUID', async () => {
    const res = await request(app).get('/api/v1/verify/not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid');
  });

  it('returns 404 for non-existent capture', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(null);

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(404);
  });

  it('returns 410 for hidden captures', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({ hiddenAt: new Date() })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(410);
  });

  it('returns 410 for captures from suspended users', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({ profile: { suspendedAt: new Date() } })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(410);
  });

  it('handles captures from deleted users (null profile)', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({ profile: null })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(true);
  });

  it('includes C2PA data when enabled', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        c2paEnabled: true,
        c2paManifestHash: 'manifest-abc123',
        c2paClaimGenerator: 'ProveIT',
        c2paCertIssuer: 'Self-signed',
        c2paTimestamp: new Date('2025-06-01T12:00:00Z'),
        c2paIngredients: [{ title: 'Source asset', format: 'video/mp4' }],
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(200);
    expect(res.body.c2pa.enabled).toBe(true);
    expect(res.body.c2pa.claim_generator).toBe('ProveIT');
    expect(res.body.c2pa.manifest_hash).toBe('manifest-abc123');
    expect(res.body.c2pa.ingredients).toEqual([{ title: 'Source asset', format: 'video/mp4' }]);
  });

  it('exposes verified video Content Credentials through the public API', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/test.mp4',
        mimeType: 'video/mp4',
        c2paEnabled: true,
        c2paManifestHash: 'video-manifest-hash',
        c2paClaimGenerator: 'ProveIT/1.0.0',
        c2paCertIssuer: 'ProveIT Dev Cert',
        c2paTimestamp: new Date('2025-06-01T12:00:00Z'),
        c2paIngredients: [{ title: 'Original upload', format: 'video/mp4' }],
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body.is_video).toBe(true);
    expect(res.body.c2pa).toEqual(expect.objectContaining({
      enabled: true,
      manifest_hash: 'video-manifest-hash',
      claim_generator: 'ProveIT/1.0.0',
      cert_issuer: 'ProveIT Dev Cert',
      ingredients: [{ title: 'Original upload', format: 'video/mp4' }],
    }));
  });

  it('reduces GPS precision to ~1km', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({ latitude: 51.507351, longitude: -0.127758 })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.body.latitude).toBe(51.51);
    expect(res.body.longitude).toBe(-0.13);
  });

  it('includes verification checks', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        verificationLog: [
          { checkName: 'hash_match', passed: true, checkedAt: new Date() },
          { checkName: 'signature_valid', passed: true, checkedAt: new Date() },
        ],
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.body.verification_checks).toHaveLength(2);
    expect(res.body.verification_checks[0].check).toBe('hash_match');
    expect(res.body.verification_checks[0].passed).toBe(true);
  });

  it('exposes scene analysis fields for public verification clients', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        depthCapability: 'lidar',
        screenDetected: false,
        moireScore: 0.12,
        moireDetected: false,
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body.depth_capability).toBe('lidar');
    expect(res.body.screen_detected).toBe(false);
    expect(res.body.moire_score).toBe(0.12);
    expect(res.body.moire_detected).toBe(false);
  });

  it('derives trust tier from verification checks', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        verificationLog: [
          { checkName: 'ecdsa_signature', passed: true, checkedAt: new Date() },
        ],
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);
    expect(res.status).toBe(200);
    expect(res.body.trust.level).toBe('device_signed');
    expect(res.body.trust.equivalent_to_native).toBe(false);
  });

  it('treats pending captures as not yet verified in the public verification experience', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        verified: true,
        verificationStatus: 'PENDING',
      })
    );

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body.verified).toBe(false);
    expect(res.body.verification_status).toBe('pending');
  });
});

describe('GET /verify/:id', () => {
  it('renders the persisted collision-safe word code on the public page', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        wordCode: 'evaporimeter·sept·interlude',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('evaporimeter·sept·interlude');
  });

  it('renders persisted numeric-suffix word codes on the public page', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        wordCode: 'psi·ridge·sgraffito·2',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('psi·ridge·sgraffito·2');
  });

  it('renders persisted word codes on author capture cards', async () => {
    prismaMock.profile.findFirst.mockResolvedValue({
      id: 'profile-1',
      username: 'tester',
      displayName: 'Tester',
      avatarUrl: null,
      suspendedAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    prismaMock.capture.findMany.mockResolvedValue([
      {
        id: VALID_UUID,
        fileHash: '26fa8418827440ca47efd9d42fff18d5d46d5a0d6badadd54f3d089fc6b89416',
        wordCode: 'evaporimeter·sept·interlude',
        filePath: 'captures/test.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2026-04-01T12:00:00.000Z'),
      },
    ]);

    const res = await request(publicApp).get('/author/tester');

    expect(res.status).toBe(200);
    expect(res.text).toContain('evaporimeter·sept·interlude');
  });

  it('renders Content Credentials for verified videos', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/test.mp4',
        mimeType: 'video/mp4',
        c2paEnabled: true,
        c2paClaimGenerator: 'ProveIT/1.0.0',
        c2paCertIssuer: 'ProveIT Dev Cert',
        c2paTimestamp: new Date('2025-06-01T12:00:00Z'),
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('Content Credentials (C2PA)');
    expect(res.text).toContain('This video contains an embedded C2PA manifest');
    expect(res.text).toContain('<video controls preload="metadata" playsinline>');
    expect(res.text).toContain(`<source src="/verify/${VALID_UUID}/media"`);
  });

  it('renders a public proof watermark overlay for verified captures', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('class="media-frame"');
    expect(res.text).toContain('proof-watermark');
    expect(res.text).toContain('proveit-app.com');
  });

  it('uses the verify media route for HEIC captures so browsers receive a renderable image', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/test.heic',
        mimeType: 'image/heic',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain(`<img src="/verify/${VALID_UUID}/media"`);
  });

  it('renders failed captures with not-verified metadata and copy', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        verified: false,
        verificationStatus: 'FAILED',
        blockchainStatus: 'FAILED',
        blockchainTxHash: null,
        blockchainBlockNum: null,
        blockchainTimestamp: null,
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('Not Verified');
    expect(res.text).toContain('failed verification checks');
    expect(res.text).toContain('ProveIT Not Verified');
    expect(res.text).toContain('Not Verified by ProveIT');
    expect(res.text).toContain('did not pass ProveIT verification');
    expect(res.text).toContain('Capture that did not pass verification');
    expect(res.text).not.toContain('Cryptographically verified photo');
    expect(res.text).not.toContain('alt="Verified capture"');
  });
});

describe('GET /verify/:id/media', () => {
  it('converts HEIC captures to JPEG for browser rendering', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/test.heic',
        mimeType: 'image/heic',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/jpeg');
    expect(res.body).toEqual(Buffer.from('jpeg-data'));
    expect(mockHeicConvert).toHaveBeenCalledWith({
      buffer: expect.any(Buffer),
      format: 'JPEG',
      quality: 0.82,
    });
  });

  it('redirects browser-native image formats to the display URL', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://cdn.example.com/test.jpg');
    expect(mockHeicConvert).not.toHaveBeenCalled();
  });
});

describe('GET /download/:id', () => {
  it('uses the persisted collision-safe word code in the download filename', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        wordCode: 'evaporimeter·sept·interlude',
      })
    );

    const res = await request(publicApp).get(`/download/${VALID_UUID}`);

    expect(res.status).toBe(302);
    expect(getSignedUrl).toHaveBeenCalledWith(
      expect.any(String),
      300,
      { download: 'ProveIT-evaporimeter-sept-interlude.jpg' },
    );
  });

  it('uses persisted numeric-suffix word codes in the download filename', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        wordCode: 'psi·ridge·sgraffito·2',
      })
    );

    const res = await request(publicApp).get(`/download/${VALID_UUID}`);

    expect(res.status).toBe(302);
    expect(getSignedUrl).toHaveBeenCalledWith(
      expect.any(String),
      300,
      { download: 'ProveIT-psi-ridge-sgraffito-2.jpg' },
    );
  });
});
