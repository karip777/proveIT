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
});

describe('GET /api/v1/users/me', () => {
  it('returns user profile with stats', async () => {
    const { userId } = mockAuthenticatedUser();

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
      .mockResolvedValueOnce(7);  // verified

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('testuser');
    expect(res.body.stats.total_captures).toBe(10);
    expect(res.body.stats.verified_captures).toBe(7);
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
