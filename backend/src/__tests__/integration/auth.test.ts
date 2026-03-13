import request from 'supertest';
import {
  prismaMock,
  mockAuthenticatedUser,
  mockUpsertUserProfile,
} from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

// ── check-username ──────────────────────────────────────────────

describe('GET /api/v1/check-username/:username', () => {
  it('returns available true for a valid, untaken username', async () => {
    prismaMock.profile.findFirst.mockResolvedValue(null);

    const res = await request(app).get('/api/v1/check-username/newuser123');

    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.reason).toBeNull();
  });

  it('returns available false for invalid format', async () => {
    const res = await request(app).get('/api/v1/check-username/ab');

    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.reason).toContain('3–30');
  });

  it('returns available false for reserved username', async () => {
    const res = await request(app).get('/api/v1/check-username/admin');

    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.reason).toContain('not available');
  });

  it('returns available false when username is taken', async () => {
    prismaMock.profile.findFirst.mockResolvedValue({ id: 'other-user' });

    const res = await request(app).get('/api/v1/check-username/takenuser');

    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
    expect(res.body.reason).toContain('not available');
  });
});

// ── sync-profile ────────────────────────────────────────────────

describe('POST /api/v1/sync-profile', () => {
  it('creates a new profile for authenticated user', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();

    prismaMock.profile.findFirst.mockResolvedValue(null);
    prismaMock.profile.findUnique.mockResolvedValue(null);
    prismaMock.profile.upsert.mockResolvedValue({
      id: userId,
      displayName: 'cooluser',
      avatarUrl: null,
      username: 'cooluser',
      isAnonymous: false,
      createdAt: now,
      usernameChangedAt: now,
    });
    mockUpsertUserProfile.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/v1/sync-profile')
      .set('Authorization', 'Bearer valid-token')
      .send({ username: 'cooluser' });

    expect(res.status).toBe(200);
    expect(res.body.profile.username).toBe('cooluser');
    expect(res.body.profile.is_anonymous).toBe(false);
  });

  it('returns 409 for reserved username', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .post('/api/v1/sync-profile')
      .set('Authorization', 'Bearer valid-token')
      .send({ username: 'admin' });

    expect(res.status).toBe(409);
  });

  it('returns 409 when username is taken', async () => {
    mockAuthenticatedUser();
    prismaMock.profile.findFirst.mockResolvedValue({ id: 'other-user' });

    const res = await request(app)
      .post('/api/v1/sync-profile')
      .set('Authorization', 'Bearer valid-token')
      .send({ username: 'takenuser' });

    expect(res.status).toBe(409);
  });

  it('creates anonymous profile when is_anonymous is true', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();

    prismaMock.profile.findUnique.mockResolvedValue(null);
    prismaMock.profile.upsert.mockResolvedValue({
      id: userId,
      displayName: null,
      avatarUrl: null,
      username: null,
      isAnonymous: true,
      createdAt: now,
    });
    mockUpsertUserProfile.mockResolvedValue(undefined);

    const res = await request(app)
      .post('/api/v1/sync-profile')
      .set('Authorization', 'Bearer valid-token')
      .send({ is_anonymous: true });

    expect(res.status).toBe(200);
    expect(res.body.profile.is_anonymous).toBe(true);
  });
});

// ── device registration ─────────────────────────────────────────

describe('POST /api/v1/device', () => {
  it('registers a new device', async () => {
    const { userId } = mockAuthenticatedUser();
    const now = new Date();

    prismaMock.profile.upsert.mockResolvedValue({ id: userId });
    prismaMock.device.upsert.mockResolvedValue({
      id: 'db-dev-1',
      userId,
      deviceId: 'device-abc',
      platform: 'ios',
      deviceName: 'iPhone 15',
      deviceModel: 'iPhone15,4',
      osVersion: '17.0',
      appVersion: '1.0.0',
      buildNumber: '1',
      publicKey: null,
      attested: false,
      registeredAt: now,
      lastActiveAt: now,
    });

    const res = await request(app)
      .post('/api/v1/device')
      .set('Authorization', 'Bearer valid-token')
      .send({
        device_id: 'device-abc',
        platform: 'ios',
        device_name: 'iPhone 15',
        device_model: 'iPhone15,4',
        os_version: '17.0',
        app_version: '1.0.0',
        build_number: '1',
      });

    expect(res.status).toBe(200);
    expect(res.body.device.device_id).toBe('device-abc');
    expect(res.body.device.platform).toBe('ios');
    expect(res.body.attest_challenge).toBeNull();
  });

  it('returns 401 without auth header', async () => {
    const res = await request(app)
      .post('/api/v1/device')
      .send({ device_id: 'dev-1', platform: 'ios' });

    expect(res.status).toBe(401);
  });
});

// ── delete device ───────────────────────────────────────────────

describe('DELETE /api/v1/devices/:deviceId', () => {
  it('deletes a device successfully', async () => {
    mockAuthenticatedUser();
    prismaMock.device.deleteMany.mockResolvedValue({ count: 1 });

    const res = await request(app)
      .delete('/api/v1/devices/my-device')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(204);
  });

  it('returns 400 for overly long device ID', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .delete(`/api/v1/devices/${'x'.repeat(300)}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(400);
  });
});
