import request from 'supertest';
import { prismaMock, mockAuthenticatedUser, mockVerifyToken } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findMany.mockResolvedValue([]);
});

describe('authenticate middleware', () => {
  it('rejects requests without Authorization header', async () => {
    const res = await request(app).get('/api/v1/users/me');
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Authentication required');
  });

  it('rejects requests with invalid token format', async () => {
    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'InvalidFormat');
    expect(res.status).toBe(401);
  });

  it('rejects expired/invalid tokens', async () => {
    mockVerifyToken.mockResolvedValue(null);

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer expired-token');
    expect(res.status).toBe(401);
    expect(res.body.error).toContain('Invalid or expired');
  });

  it('blocks suspended users', async () => {
    mockAuthenticatedUser({ suspended_at: '2025-01-01T00:00:00Z' });

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('suspended');
  });

  it('blocks soft-deleted users', async () => {
    mockAuthenticatedUser({ deleted_at: '2025-01-01T00:00:00Z' });

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('deleted');
  });

  it('allows valid authenticated users', async () => {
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prismaMock.capture.count.mockResolvedValue(5);
    prismaMock.capture.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get('/api/v1/users/me')
      .set('Authorization', 'Bearer valid-token');
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(userId);
  });
});
