import request from 'supertest';
import { prismaMock, mockAuthenticatedUser, supabaseAdminMock } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

// Mock createClient for the ephemeral Supabase client used in password verification
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    auth: {
      signInWithPassword: jest.fn().mockResolvedValue({ error: null }),
      signOut: jest.fn().mockResolvedValue({}),
    },
  })),
}));

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findFirst.mockReset();
  prismaMock.capture.findMany.mockReset();
});

describe('GET /api/v1/users/me', () => {
  it('returns user profile with stats', async () => {
    const { userId } = mockAuthenticatedUser();
    const photoReset = new Date('2026-04-14T00:00:00.000Z');
    const videoReset = new Date('2026-04-15T00:00:00.000Z');

    prismaMock.profile.findUnique.mockResolvedValue({
      id: userId,
      username: 'testuser',
      displayName: 'Test User',
      avatarUrl: null,
      isAnonymous: false,
      attributionDefault: true,
      usernameChangedAt: null,
      displayNameChangedAt: null,
      emailChangedAt: null,
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-06-01'),
    });
    prismaMock.capture.count
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(7);
    prismaMock.capture.findMany
      .mockResolvedValueOnce([
        { uploadedAt: new Date(photoReset.getTime() - 7 * 24 * 60 * 60 * 1000), durationSeconds: null },
        { uploadedAt: new Date('2026-04-08T00:00:00.000Z'), durationSeconds: null },
        { uploadedAt: new Date('2026-04-09T00:00:00.000Z'), durationSeconds: null },
        { uploadedAt: new Date('2026-04-10T00:00:00.000Z'), durationSeconds: null },
      ])
      .mockResolvedValueOnce([
        { uploadedAt: new Date(videoReset.getTime() - 7 * 24 * 60 * 60 * 1000), durationSeconds: 2 },
        { uploadedAt: new Date('2026-04-10T00:00:00.000Z'), durationSeconds: 5 },
      ]);

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('testuser');
    expect(res.body.stats.total_captures).toBe(10);
    expect(res.body.stats.verified_captures).toBe(7);
    expect(res.body.stats.quota.photos.limit).toBe(50);
    expect(res.body.stats.quota.photos.remaining).toBe(46);
    expect(res.body.stats.quota.photos.next_reset_at).toBe(photoReset.toISOString());
    expect(res.body.stats.quota.videos.limit).toBe(20);
    expect(res.body.stats.quota.videos.remaining).toBe(18);
    expect(res.body.stats.quota.video_duration_limit_seconds).toBe(300);
    expect(res.body.stats.quota.videos.used_duration_seconds).toBe(7);
    expect(res.body.stats.quota.remaining_video_duration_seconds).toBe(293);
    expect(res.body.stats.quota.videos.next_reset_at).toBe(videoReset.toISOString());
    expect(res.body.stats.quota.next_quota_refresh_at).toBe(photoReset.toISOString());
  });

  it('creates profile on first access if none exists', async () => {
    const { userId } = mockAuthenticatedUser();

    prismaMock.profile.findUnique.mockResolvedValue(null);
    prismaMock.profile.create.mockResolvedValue({
      id: userId,
      username: null,
      displayName: 'test',
      avatarUrl: null,
      isAnonymous: false,
      attributionDefault: true,
      usernameChangedAt: null,
      displayNameChangedAt: null,
      emailChangedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.capture.count.mockResolvedValue(0);
    prismaMock.capture.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(prismaMock.profile.create).toHaveBeenCalled();
  });
});

describe('DELETE /api/v1/users/me (account deletion)', () => {
  it('deletes account, orphans verified captures, removes unverified', async () => {
    const { userId } = mockAuthenticatedUser();

    prismaMock.capture.findMany.mockResolvedValue([
      { filePath: 'captures/user/unverified.jpg' },
    ]);
    prismaMock.$transaction.mockResolvedValue([{}, {}, {}, {}, {}]);
    supabaseAdminMock.auth.admin.deleteUser.mockResolvedValue({ data: {}, error: null });

    const res = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token')
      .send({ password: 'correctpassword' });

    expect(res.status).toBe(204);
    expect(prismaMock.$transaction).toHaveBeenCalled();
    expect(supabaseAdminMock.auth.admin.deleteUser).toHaveBeenCalledWith(userId);
    expect(prismaMock.profile.updateMany).toHaveBeenCalledWith({
      where: { id: userId },
      data: expect.objectContaining({
        displayName: null,
        avatarUrl: null,
      }),
    });
  });

  it('returns 500 and leaves local cleanup untouched when auth deletion fails', async () => {
    mockAuthenticatedUser();

    prismaMock.capture.findMany.mockResolvedValue([]);
    supabaseAdminMock.auth.admin.deleteUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'delete failed' },
    });

    const res = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token')
      .send({ password: 'correctpassword' });

    expect(res.status).toBe(500);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('requires a password', async () => {
    mockAuthenticatedUser();

    const res = await request(app)
      .delete('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token')
      .send({});

    expect(res.status).toBe(422);
  });
});

describe('PATCH /api/v1/users/me', () => {
  it('rejects username changes', async () => {
    mockAuthenticatedUser();
    prismaMock.profile.findUnique.mockResolvedValue({
      id: 'test-id',
      username: 'existing',
      displayName: 'Test',
    });

    const res = await request(app)
      .patch('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token')
      .send({ username: 'newname' });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Username cannot be changed');
  });
});
