import request from 'supertest';
import sharp from 'sharp';
import { prismaMock, mockComputePerceptualHash, mockAuthenticatedUser } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();
const AUTH_HEADER = 'Bearer test-token-search';

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthenticatedUser();
});

async function createTestJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 10, height: 10, channels: 3, background: { r: 128, g: 64, b: 200 } },
  })
    .jpeg()
    .toBuffer();
}

describe('POST /api/v1/search/by-image', () => {
  it('returns 401 when no auth token is provided', async () => {
    const res = await request(app).post('/api/v1/search/by-image');
    expect(res.status).toBe(401);
  });

  it('returns 400 when no file is provided', async () => {
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no image/i);
  });

  it('returns 400 when pHash computation fails', async () => {
    mockComputePerceptualHash.mockResolvedValueOnce(null);
    const img = await createTestJpeg();

    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/could not process/i);
  });

  it('returns matches sorted by distance', async () => {
    const queryHash = 'abcdef0123456789';
    mockComputePerceptualHash.mockResolvedValueOnce(queryHash);

    prismaMock.capture.findMany.mockResolvedValueOnce([
      {
        id: 'cap-1',
        perceptualHash: 'abcdef0123456789',
        fileHash: 'a'.repeat(64),
        wordCode: null,
        filePath: 'captures/1.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        profile: null,
      },
      {
        id: 'cap-2',
        perceptualHash: 'abcdef0123456788',
        fileHash: 'b'.repeat(64),
        wordCode: null,
        filePath: 'captures/2.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-07-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        profile: null,
      },
    ]);

    const img = await createTestJpeg();
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.query_hash).toBe(queryHash);
    expect(res.body.match_count).toBe(2);
    expect(res.body.matches[0].id).toBe('cap-1');
    expect(res.body.matches[0].distance).toBe(0);
    expect(res.body.matches[0].trust).toBeDefined();
    expect(res.body.matches[1].id).toBe('cap-2');
    expect(res.body.matches[1].distance).toBe(1);
    expect(prismaMock.capture.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        verificationStatus: 'VERIFIED',
      }),
    }));
  });

  it('returns the persisted collision-safe word code for matches', async () => {
    mockComputePerceptualHash.mockResolvedValueOnce('abcdef0123456789');

    prismaMock.capture.findMany.mockResolvedValueOnce([
      {
        id: 'cap-fallback-code',
        perceptualHash: 'abcdef0123456789',
        fileHash: '26fa8418827440ca47efd9d42fff18d5d46d5a0d6badadd54f3d089fc6b89416',
        wordCode: 'evaporimeter·sept·interlude',
        filePath: 'captures/fallback.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        verificationLog: [],
        profile: null,
      },
    ]);

    const img = await createTestJpeg();
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.matches[0].word_code).toBe('evaporimeter·sept·interlude');
  });

  it('excludes captures from suspended users', async () => {
    mockComputePerceptualHash.mockResolvedValueOnce('abcdef0123456789');

    prismaMock.capture.findMany.mockResolvedValueOnce([
      {
        id: 'cap-suspended',
        perceptualHash: 'abcdef0123456789',
        fileHash: 'c'.repeat(64),
        wordCode: null,
        filePath: 'captures/3.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        profile: { suspendedAt: new Date('2025-01-01') },
      },
    ]);

    const img = await createTestJpeg();
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.match_count).toBe(0);
    expect(res.body.matches).toHaveLength(0);
  });

  it('excludes captures beyond the Hamming distance threshold', async () => {
    mockComputePerceptualHash.mockResolvedValueOnce('0000000000000000');

    prismaMock.capture.findMany.mockResolvedValueOnce([
      {
        id: 'cap-far',
        perceptualHash: 'ffffffffffffffff',
        fileHash: 'd'.repeat(64),
        wordCode: null,
        filePath: 'captures/4.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        profile: null,
      },
    ]);

    const img = await createTestJpeg();
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.match_count).toBe(0);
  });

  it('returns verification_url for each match', async () => {
    mockComputePerceptualHash.mockResolvedValueOnce('abcdef0123456789');

    prismaMock.capture.findMany.mockResolvedValueOnce([
      {
        id: 'cap-url',
        perceptualHash: 'abcdef0123456789',
        fileHash: 'e'.repeat(64),
        wordCode: null,
        filePath: 'captures/5.jpg',
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: null,
        longitude: null,
        profile: null,
      },
    ]);

    const img = await createTestJpeg();
    const res = await request(app)
      .post('/api/v1/search/by-image')
      .set('Authorization', AUTH_HEADER)
      .attach('image', img, 'test.jpg');

    expect(res.status).toBe(200);
    expect(res.body.matches[0].verification_url).toContain('/verify/cap-url');
  });
});
