import request from 'supertest';
import { browserDisplayDerivativeMock, prismaMock } from '../helpers/mocks';
import { createPublicTestApp, createTestApp } from '../helpers/app';
import { getDisplayUrl } from '../../lib/storage';
import { clearVerifyPerformanceCachesForTest } from '../../routes/verify';
import { config } from '../../config';

const mockGetDisplayUrl = getDisplayUrl as jest.Mock;

const app = createTestApp();
const publicApp = createPublicTestApp();
const originalPostHogConfig = {
  appEnv: config.analytics.appEnv,
  key: config.analytics.posthog.key,
  host: config.analytics.posthog.host,
};

beforeEach(() => {
  jest.clearAllMocks();
  clearVerifyPerformanceCachesForTest();
  prismaMock.capture.findUnique.mockReset();
  browserDisplayDerivativeMock.getOrCreateHeifBrowserDisplayDerivativePath.mockResolvedValue('captures/test.display.jpg');
});

afterEach(() => {
  config.analytics.appEnv = originalPostHogConfig.appEnv;
  config.analytics.posthog.key = originalPostHogConfig.key;
  config.analytics.posthog.host = originalPostHogConfig.host;
});

const VALID_UUID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

function mockCapture(overrides: Record<string, unknown> = {}) {
  return {
    id: VALID_UUID,
    fileHash: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
    wordCode: 'stored·word·code',
    wordCodeVersion: 1,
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
  it('returns verification data for a valid capture', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(app).get(`/api/v1/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(VALID_UUID);
    expect(res.body.verified).toBe(true);
    expect(res.body.file_hash).toBeDefined();
    expect(res.body.word_code).toBe('stored·word·code');
    expect(res.body.word_code_version).toBe(1);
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

  it('omits PostHog analytics when the public key is missing', async () => {
    config.analytics.posthog.key = '';
    config.analytics.posthog.host = 'https://us.i.posthog.com';
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).not.toContain('posthog.init');
    expect(res.text).toContain('verify_page_viewed');
  });

  it('renders PostHog and verify-specific analytics when configured', async () => {
    config.analytics.appEnv = 'production';
    config.analytics.posthog.key = 'phc_test';
    config.analytics.posthog.host = 'https://us.i.posthog.com';
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture({
      filePath: 'captures/test.mp4',
      mimeType: 'video/mp4',
      verificationStatus: 'VERIFIED',
    }));

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('https://us-assets.i.posthog.com/static/array.js');
    expect(res.text).toContain('posthog.init("phc_test"');
    expect(res.text).toContain('verify_page_viewed');
    expect(res.text).toContain('verify_result_loaded');
    expect(res.text).toContain('verify_share_clicked');
    expect(res.text).toContain('verify_copy_link_clicked');
    expect(res.text).toContain('verify_app_store_clicked');
    expect(res.text).toContain('verify_open_source_clicked');
    expect(res.text).not.toContain('production_verify_page_viewed');
    expect(res.text).toContain('"proof_id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"');
    expect(res.text).toContain('"verification_status":"verified"');
    expect(res.text).toContain('"media_type":"video"');
    expect(res.text).toContain('"source":"web"');
    expect(res.text).toContain('eventProperties.app_env = "production"');
    expect(res.text).toContain("this.capture('$pageview'");
    expect(res.text).toContain('"disable_session_recording":true');
  });

  it('keeps the canonical verify URL as HTML even when markdown is accepted', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp)
      .get(`/verify/${VALID_UUID}`)
      .set('Accept', 'text/markdown');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('Verified by ProveIT');
    expect(res.text).toContain(`href="https://proveit-app.com/verify/${VALID_UUID}.md"`);
  });

  it('serves explicit markdown verify alternates', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp).get(`/verify/${VALID_UUID}.md`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/markdown');
    expect(res.text).toContain(`- Public page: https://proveit-app.com/verify/${VALID_UUID}`);
    expect(res.text).toContain('- SHA-256: a1b2c3d4e5f6');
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

  it('does not generate signed media URLs before rendering browser-native capture pages', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/browser-native.jpg',
        mimeType: 'image/jpeg',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain(`<img src="/verify/${VALID_UUID}/media"`);
    expect(mockGetDisplayUrl).not.toHaveBeenCalled();
  });

  it('primes media metadata while rendering the verify page', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/primed-video.mov',
        mimeType: 'video/quicktime',
      })
    );

    const page = await request(publicApp).get(`/verify/${VALID_UUID}`);
    const media = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(page.status).toBe(200);
    expect(media.status).toBe(302);
    expect(media.headers.location).toBe('https://cdn.example.com/test.jpg');
    expect(prismaMock.capture.findUnique).toHaveBeenCalledTimes(1);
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
  it('redirects HEIC captures to a browser-display JPEG derivative', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/test.heic',
        mimeType: 'image/heic',
      })
    );

    const res = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://cdn.example.com/test.jpg');
    expect(mockGetDisplayUrl).toHaveBeenCalledWith('captures/test.display.jpg');
    expect(browserDisplayDerivativeMock.getOrCreateHeifBrowserDisplayDerivativePath).not.toHaveBeenCalled();
  });

  it('redirects browser-native image formats to the display URL', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(mockCapture());

    const res = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://cdn.example.com/test.jpg');
    expect(browserDisplayDerivativeMock.getOrCreateHeifBrowserDisplayDerivativePath).not.toHaveBeenCalled();
  });

  it('caches display URL redirects for repeated browser-native media requests', async () => {
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/cached-browser-native.jpg',
        mimeType: 'image/jpeg',
      })
    );

    const first = await request(publicApp).get(`/verify/${VALID_UUID}/media`);
    const second = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(first.status).toBe(302);
    expect(second.status).toBe(302);
    expect(mockGetDisplayUrl).toHaveBeenCalledTimes(1);
  });

  it('creates a missing HEIC browser-display derivative once on demand', async () => {
    mockGetDisplayUrl
      .mockRejectedValueOnce(new Error('Failed to create display URL: Object not found'))
      .mockResolvedValue('https://cdn.example.com/test.jpg');
    prismaMock.capture.findUnique.mockResolvedValue(
      mockCapture({
        filePath: 'captures/missing-display.heic',
        mimeType: 'image/heic',
      })
    );

    const first = await request(publicApp).get(`/verify/${VALID_UUID}/media`);
    const second = await request(publicApp).get(`/verify/${VALID_UUID}/media`);

    expect(first.status).toBe(302);
    expect(second.status).toBe(302);
    expect(browserDisplayDerivativeMock.getOrCreateHeifBrowserDisplayDerivativePath).toHaveBeenCalledTimes(1);
    expect(browserDisplayDerivativeMock.getOrCreateHeifBrowserDisplayDerivativePath).toHaveBeenCalledWith(
      'captures/missing-display.heic',
      'image/heic',
    );
  });
});
