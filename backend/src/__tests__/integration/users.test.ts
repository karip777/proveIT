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
      .mockResolvedValueOnce(10)  // total
      .mockResolvedValueOnce(7)   // verified
      .mockResolvedValueOnce(4)   // photos used
      .mockResolvedValueOnce(2);  // videos used
    prismaMock.capture.findFirst
      .mockResolvedValueOnce({ uploadedAt: new Date(photoReset.getTime() - 7 * 24 * 60 * 60 * 1000) })
      .mockResolvedValueOnce({ uploadedAt: new Date(videoReset.getTime() - 7 * 24 * 60 * 60 * 1000) });

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('testuser');
    expect(res.body.stats.total_captures).toBe(10);
    expect(res.body.stats.verified_captures).toBe(7);
    expect(res.body.stats.quota.photos.limit).toBe(10);
    expect(res.body.stats.quota.photos.remaining).toBe(6);
    expect(res.body.stats.quota.photos.next_reset_at).toBe(photoReset.toISOString());
    expect(res.body.stats.quota.videos.limit).toBe(5);
    expect(res.body.stats.quota.videos.remaining).toBe(3);
    expect(res.body.stats.quota.videos.next_reset_at).toBe(videoReset.toISOString());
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
    prismaMock.capture.findFirst.mockResolvedValue(null);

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
