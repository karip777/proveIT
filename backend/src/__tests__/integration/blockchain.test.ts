import request from 'supertest';
import crypto from 'crypto';
import { prismaMock, mockAuthenticatedUser } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findMany.mockResolvedValue([]);
});

function makeJpegBuffer(): Buffer {
  const header = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);
  const padding = Buffer.alloc(64);
  return Buffer.concat([header, padding]);
}

function hashBuffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// ── Blockchain fields in upload response ────────────────────────

describe('POST /api/v1/captures (blockchain fields)', () => {
  it('includes blockchain fields in response when blockchain is disabled', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-bc-1',
      userId,
      filePath: 'captures/user-1/cap-bc-1.jpg',
      fileHash: hash,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'PENDING',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
      blockchainEnabled: false,
      blockchainStatus: 'DISABLED',
      blockchainTxHash: null,
      blockchainNetwork: null,
    });
    prismaMock.verificationLog.createMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({ client_hash: hash }));

    expect(res.status).toBe(201);
    expect(res.body.capture.blockchain_enabled).toBe(false);
    expect(res.body.capture.blockchain_status).toBe('disabled');
  });
});

// ── GET /api/v1/captures/:id/verify-blockchain ──────────────────

describe('GET /api/v1/captures/:id/verify-blockchain', () => {
  const captureId = 'aaaaaaaa-1111-2222-3333-444444444444';

  it('returns blockchain_enabled: false when blockchain is disabled', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .get(`/api/v1/captures/${captureId}/verify-blockchain`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.blockchain_enabled).toBe(false);
    expect(res.body.message).toContain('not enabled');
  });

  it('returns 400 for invalid capture ID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .get('/api/v1/captures/not-a-uuid/verify-blockchain')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 401 without auth', async () => {
    const res = await request(app)
      .get(`/api/v1/captures/${captureId}/verify-blockchain`);

    expect(res.status).toBe(401);
  });
});
