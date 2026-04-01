import request from 'supertest';
import { prismaMock } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GET /api/v1/feed', () => {
  it('queries only VERIFIED captures for the public feed', async () => {
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(0);

    const res = await request(app).get('/api/v1/feed');

    expect(res.status).toBe(200);
    expect(prismaMock.capture.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        verificationStatus: 'VERIFIED',
      }),
    }));
    expect(prismaMock.capture.count).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        verificationStatus: 'VERIFIED',
      }),
    }));
  });

  it('returns paginated verified captures', async () => {
    const mockCaptures = [
      {
        id: 'cap-1',
        userId: 'user-1',
        filePath: 'captures/test1.jpg',
        fileHash: 'abc123',
        fileSize: 1024,
        mimeType: 'image/jpeg',
        capturedAt: new Date('2025-06-01'),
        uploadedAt: new Date('2025-06-01'),
        verified: true,
        verificationStatus: 'VERIFIED',
        latitude: 40.71,
        longitude: -74.00,
        deviceId: null,
        device: null,
        profile: { id: 'user-1', displayName: 'Alice', avatarUrl: null, isAnonymous: false },
      },
    ];

    prismaMock.capture.findMany.mockResolvedValue(mockCaptures);
    prismaMock.capture.count.mockResolvedValue(1);

    const res = await request(app).get('/api/v1/feed');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(1);
    expect(res.body.captures[0].verified).toBe(true);
    expect(res.body.captures[0].trust).toBeDefined();
    expect(res.body.total).toBe(1);
    expect(res.body.page).toBe(1);
    expect(res.body.has_more).toBe(false);
  });

  it('returns empty feed when no captures exist', async () => {
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(0);

    const res = await request(app).get('/api/v1/feed');

    expect(res.status).toBe(200);
    expect(res.body.captures).toHaveLength(0);
    expect(res.body.total).toBe(0);
  });

  it('respects pagination parameters', async () => {
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(100);

    const res = await request(app).get('/api/v1/feed?page=3&limit=10');

    expect(res.status).toBe(200);
    expect(res.body.page).toBe(3);
    expect(res.body.limit).toBe(10);
  });

  it('clamps limit to maximum of 50', async () => {
    prismaMock.capture.findMany.mockResolvedValue([]);
    prismaMock.capture.count.mockResolvedValue(0);

    const res = await request(app).get('/api/v1/feed?limit=999');

    expect(res.status).toBe(200);
    expect(res.body.limit).toBe(50);
  });

  it('reduces GPS precision for public display', async () => {
    prismaMock.capture.findMany.mockResolvedValue([{
      id: 'cap-gps',
      userId: 'user-1',
      filePath: 'test.jpg',
      fileHash: 'abc',
      fileSize: 100,
      mimeType: 'image/jpeg',
      capturedAt: new Date(),
      uploadedAt: new Date(),
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: 40.712776,
      longitude: -74.005974,
      deviceId: null,
      device: null,
      profile: null,
    }]);
    prismaMock.capture.count.mockResolvedValue(1);

    const res = await request(app).get('/api/v1/feed');

    expect(res.status).toBe(200);
    const capture = res.body.captures[0];
    // Should be rounded to 2 decimal places (~1km precision)
    expect(capture.latitude).toBe(40.71);
    expect(capture.longitude).toBe(-74.01);
  });

  it('handles captures from deleted users (null profile)', async () => {
    prismaMock.capture.findMany.mockResolvedValue([{
      id: 'cap-orphan',
      userId: null,
      filePath: 'test.jpg',
      fileHash: 'def456',
      fileSize: 200,
      mimeType: 'image/jpeg',
      capturedAt: new Date(),
      uploadedAt: new Date(),
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
      profile: null,
    }]);
    prismaMock.capture.count.mockResolvedValue(1);

    const res = await request(app).get('/api/v1/feed');

    expect(res.status).toBe(200);
    expect(res.body.captures[0].user).toBeNull();
  });
});

describe('GET /api/v1/feed/:id', () => {
  it('looks up only VERIFIED captures by id', async () => {
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app).get('/api/v1/feed/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

    expect(res.status).toBe(404);
    expect(prismaMock.capture.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        verificationStatus: 'VERIFIED',
      }),
    }));
  });

  it('returns a single capture', async () => {
    prismaMock.capture.findFirst.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      userId: 'user-1',
      filePath: 'test.jpg',
      fileHash: 'abc',
      fileSize: 100,
      mimeType: 'image/jpeg',
      capturedAt: new Date(),
      uploadedAt: new Date(),
      verified: true,
      verificationStatus: 'VERIFIED',
      latitude: null,
      longitude: null,
      deviceId: null,
      device: null,
      profile: { id: 'user-1', displayName: 'Alice', avatarUrl: null, isAnonymous: false },
    });

    const res = await request(app).get('/api/v1/feed/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(res.status).toBe(200);
    expect(res.body.capture).toBeDefined();
    expect(res.body.capture.trust).toBeDefined();
  });

  it('returns 400 for invalid UUID', async () => {
    const res = await request(app).get('/api/v1/feed/not-a-uuid');
    expect(res.status).toBe(400);
  });

  it('returns 404 for non-existent capture', async () => {
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app).get('/api/v1/feed/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(res.status).toBe(404);
  });
});
