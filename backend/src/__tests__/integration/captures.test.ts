import request from 'supertest';
import crypto from 'crypto';
import { prismaMock, mockAuthenticatedUser } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

function makeJpegBuffer(): Buffer {
  const header = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]);
  const padding = Buffer.alloc(64);
  return Buffer.concat([header, padding]);
}

function hashBuffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// ── POST /api/v1/captures ───────────────────────────────────────

describe('POST /api/v1/captures', () => {
  it('returns 400 when no file is provided', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid magic bytes', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', Buffer.from('not-a-jpeg'), {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('content does not match');
  });

  it('returns 400 for invalid metadata JSON', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', '{bad json');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid metadata JSON');
  });

  it('returns 400 for future timestamp', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        captured_at: new Date(Date.now() + 600_000).toISOString(),
      }));

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('future');
  });

  it('returns 422 when client hash mismatches server hash', async () => {
    mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();

    const res = await request(app)
      .post('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token')
      .attach('file', jpegBuf, {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      })
      .field('metadata', JSON.stringify({
        client_hash: 'definitely_wrong_hash',
      }));

    expect(res.status).toBe(422);
    expect(res.body.error).toContain('Hash mismatch');
  });

  it('stores valid hash-only uploads as VERIFIED with browser_hash_only trust', async () => {
    const { userId } = mockAuthenticatedUser();
    const jpegBuf = makeJpegBuffer();
    const hash = hashBuffer(jpegBuf);
    const now = new Date();

    prismaMock.device.findFirst.mockResolvedValue(null);
    prismaMock.capture.create.mockResolvedValue({
      id: 'cap-new',
      userId,
      filePath: 'captures/user-1/cap-new.jpg',
      fileHash: hash,
      fileSize: jpegBuf.length,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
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
    expect(res.body.capture.id).toBe('cap-new');
    expect(res.body.capture.verified).toBe(true);
    expect(res.body.capture.verification_status).toBe('verified');
    expect(res.body.verification_result).toBeDefined();
    expect(res.body.trust.level).toBe('browser_hash_only');
    expect(res.body.trust.label).toContain('Browser');
    expect(prismaMock.capture.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        verified: true,
        verificationStatus: 'VERIFIED',
      }),
    }));
  });

  it('returns 401 without auth', async () => {
    const res = await request(app)
      .post('/api/v1/captures')
      .attach('file', makeJpegBuffer(), {
        filename: 'test.jpg',
        contentType: 'image/jpeg',
      });

    expect(res.status).toBe(401);
  });
});

// ── GET /api/v1/captures ────────────────────────────────────────

describe('GET /api/v1/captures', () => {
  it('returns paginated captures', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();

    prismaMock.capture.findMany.mockResolvedValue([
      {
        id: 'cap-1',
        userId,
        filePath: 'captures/u/1.jpg',
        fileHash: 'abc',
        fileSize: 1024,
        mimeType: 'image/jpeg',
        capturedAt: now,
        uploadedAt: now,
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        deviceId: null,
        device: null,
      },
    ]);
    prismaMock.capture.count.mockResolvedValue(1);

    const res = await request(app)
      .get('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(1);
    expect(res.body.total).toBe(1);
    expect(res.body.has_more).toBe(false);
    expect(res.body.captures[0].trust).toBeDefined();
    expect(res.body.captures[0].trust.level).toBe('browser_hash_only');
  });

  it('returns empty list when no captures', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(0);

    const res = await request(app)
      .get('/api/v1/captures')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(0);
  });
});

// ── GET /api/v1/captures/:id ────────────────────────────────────

describe('GET /api/v1/captures/:id', () => {
  it('returns a capture by ID', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();
    const captureId = '11111111-2222-3333-4444-555555555555';

    prismaMock.capture.findFirst.mockResolvedValue({
      id: captureId,
      userId,
      filePath: 'captures/u/1.jpg',
      fileHash: 'abc',
      fileSize: 1024,
      mimeType: 'image/jpeg',
      capturedAt: now,
      uploadedAt: now,
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
    });

    const res = await request(app)
      .get(`/api/v1/captures/${captureId}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.capture.id).toBe(captureId);
    expect(res.body.capture.trust).toBeDefined();
  });

  it('returns 400 for invalid UUID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .get('/api/v1/captures/not-a-uuid')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 404 when capture not found', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .get('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
  });
});

// ── DELETE /api/v1/captures/:id ─────────────────────────────────

describe('DELETE /api/v1/captures/:id', () => {
  it('returns 400 for invalid UUID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .delete('/api/v1/captures/bad-id')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });

  it('returns 404 when capture not found', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
  });

  it('returns 403 for verified capture', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue({
      id: '11111111-2222-3333-4444-555555555555',
      verificationStatus: 'VERIFIED',
    });

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
  });

  it('deletes a FAILED capture', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findFirst.mockResolvedValue({
      id: '11111111-2222-3333-4444-555555555555',
      filePath: 'captures/u/1.jpg',
      verificationStatus: 'FAILED',
    });
    prismaMock.capture.delete.mockResolvedValue({});

    const res = await request(app)
      .delete('/api/v1/captures/11111111-2222-3333-4444-555555555555')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(204);
  });
});
