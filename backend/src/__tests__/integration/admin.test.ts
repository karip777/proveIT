import request from 'supertest';
import {
  prismaMock,
  mockAuthenticatedUser,
  supabaseAdminMock,
} from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

function mockAdmin() {
  return mockAuthenticatedUser({ role: 'admin' });
}

function mockModerator() {
  return mockAuthenticatedUser({ role: 'moderator' });
}

beforeEach(() => {
  jest.clearAllMocks();
});

// ── GET /api/v1/admin/queue ─────────────────────────────────────

describe('GET /api/v1/admin/queue', () => {
  it('returns paginated moderation items', async () => {
    mockAdmin();
    const now = new Date();

    prismaMock.moderationItem.findMany.mockResolvedValue([
      {
        id: 'mod-1',
        targetType: 'CAPTURE',
        targetId: 'cap-1',
        reason: 'SPAM',
        details: null,
        status: 'OPEN',
        reporter: null,
        reviewer: null,
        reviewedAt: null,
        actionTaken: null,
        createdAt: now,
      },
    ]);
    prismaMock.moderationItem.count.mockResolvedValue(1);

    const res = await request(app)
      .get('/api/v1/admin/queue')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].status).toBe('OPEN');
    expect(res.body.pagination.total).toBe(1);
  });

  it('filters by status', async () => {
    mockAdmin();
    prismaMock.moderationItem.findMany.mockResolvedValue([]);
    prismaMock.moderationItem.count.mockResolvedValue(0);

    const res = await request(app)
      .get('/api/v1/admin/queue?status=DISMISSED')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(prismaMock.moderationItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'DISMISSED' }),
      }),
    );
  });

  it('returns 403 for regular user', async () => {
    mockAuthenticatedUser({ role: 'user' });

    const res = await request(app)
      .get('/api/v1/admin/queue')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
  });
});

// ── PATCH /api/v1/admin/queue/:id ───────────────────────────────

describe('PATCH /api/v1/admin/queue/:id', () => {
  const modItemId = '11111111-2222-3333-4444-555555555555';

  it('dismisses an open moderation item', async () => {
    mockAdmin();
    prismaMock.moderationItem.findUnique.mockResolvedValue({
      id: modItemId,
      status: 'OPEN',
      targetType: 'CAPTURE',
      targetId: 'cap-1',
    });
    prismaMock.moderationItem.update.mockResolvedValue({});

    const res = await request(app)
      .patch(`/api/v1/admin/queue/${modItemId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'dismiss', note: 'Not actionable' });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.action_taken).toBe('Dismissed');
  });

  it('hides a capture', async () => {
    mockAdmin();
    prismaMock.moderationItem.findUnique.mockResolvedValue({
      id: modItemId,
      status: 'OPEN',
      targetType: 'CAPTURE',
      targetId: 'cap-1',
    });
    prismaMock.capture.update.mockResolvedValue({});
    prismaMock.moderationItem.update.mockResolvedValue({});

    const res = await request(app)
      .patch(`/api/v1/admin/queue/${modItemId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'hide_capture' });

    expect(res.status).toBe(200);
    expect(res.body.action_taken).toBe('Capture hidden');
  });

  it('returns 400 when trying to resolve already-resolved item', async () => {
    mockAdmin();
    prismaMock.moderationItem.findUnique.mockResolvedValue({
      id: modItemId,
      status: 'REVIEWED',
    });

    const res = await request(app)
      .patch(`/api/v1/admin/queue/${modItemId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'dismiss' });

    expect(res.status).toBe(400);
  });

  it('suspends a user from a PROFILE moderation item', async () => {
    mockAdmin();
    const targetUserId = '99999999-8888-7777-6666-555555555555';

    prismaMock.moderationItem.findUnique.mockResolvedValue({
      id: modItemId,
      status: 'OPEN',
      targetType: 'PROFILE',
      targetId: targetUserId,
    });
    prismaMock.profile.update.mockResolvedValue({
      username: 'baduser',
      suspensionReason: 'Spam',
    });
    prismaMock.moderationItem.update.mockResolvedValue({});
    supabaseAdminMock.auth.admin.getUserById.mockResolvedValue({
      data: { user: { email: 'bad@test.com' } },
      error: null,
    });

    const res = await request(app)
      .patch(`/api/v1/admin/queue/${modItemId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'suspend_user', note: 'Spam' });

    expect(res.status).toBe(200);
    expect(res.body.action_taken).toContain('suspended');
  });
});

// ── GET /api/v1/admin/users ─────────────────────────────────────

describe('GET /api/v1/admin/users', () => {
  it('returns paginated users for admin', async () => {
    mockAdmin();
    const now = new Date();

    prismaMock.profile.findMany.mockResolvedValue([
      {
        id: 'user-1',
        username: 'alice',
        displayName: 'Alice',
        role: 'user',
        isAnonymous: false,
        suspendedAt: null,
        deletedAt: null,
        createdAt: now,
        _count: { captures: 5 },
      },
    ]);
    prismaMock.profile.count.mockResolvedValue(1);

    const res = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.users).toHaveLength(1);
    expect(res.body.users[0].capture_count).toBe(5);
  });

  it('returns 403 for moderator (admin-only route)', async () => {
    mockModerator();

    const res = await request(app)
      .get('/api/v1/admin/users')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
  });
});

// ── PATCH /api/v1/admin/users/:id ───────────────────────────────

describe('PATCH /api/v1/admin/users/:id', () => {
  const targetId = '99999999-8888-7777-6666-555555555555';

  it('suspends a user', async () => {
    mockAdmin();
    const now = new Date();

    prismaMock.profile.update.mockResolvedValue({
      id: targetId,
      username: 'baduser',
      displayName: 'Bad User',
      role: 'user',
      suspendedAt: now,
      suspensionReason: 'Violated guidelines',
      deletedAt: null,
      createdAt: now,
    });
    supabaseAdminMock.auth.admin.getUserById.mockResolvedValue({
      data: { user: { email: 'bad@test.com' } },
      error: null,
    });

    const res = await request(app)
      .patch(`/api/v1/admin/users/${targetId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ suspended: true, suspensionReason: 'Violated guidelines' });

    expect(res.status).toBe(200);
    expect(res.body.suspended_at).toBeTruthy();
    expect(res.body.suspension_reason).toBe('Violated guidelines');
  });

  it('changes a user role', async () => {
    mockAdmin();
    const now = new Date();

    prismaMock.profile.update.mockResolvedValue({
      id: targetId,
      username: 'trusted',
      displayName: 'Trusted',
      role: 'moderator',
      suspendedAt: null,
      suspensionReason: null,
      deletedAt: null,
      createdAt: now,
    });

    const res = await request(app)
      .patch(`/api/v1/admin/users/${targetId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ role: 'moderator' });

    expect(res.status).toBe(200);
    expect(res.body.role).toBe('moderator');
  });

  it('returns 400 when admin tries to change own role', async () => {
    const { userId } = mockAdmin();

    const res = await request(app)
      .patch(`/api/v1/admin/users/${userId}`)
      .set('Authorization', 'Bearer valid-token')
      .send({ role: 'user' });

    expect(res.status).toBe(400);
  });
});

// ── GET /api/v1/admin/stats ─────────────────────────────────────

describe('GET /api/v1/admin/stats', () => {
  it('returns aggregated counts', async () => {
    mockAdmin();

    prismaMock.moderationItem.count
      .mockResolvedValueOnce(3)   // open
      .mockResolvedValueOnce(10); // reviewed
    prismaMock.profile.count
      .mockResolvedValueOnce(50)  // total
      .mockResolvedValueOnce(2)   // suspended
      .mockResolvedValueOnce(1);  // deleted
    prismaMock.capture.count
      .mockResolvedValueOnce(100) // total
      .mockResolvedValueOnce(5);  // hidden

    const res = await request(app)
      .get('/api/v1/admin/stats')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.open_reports).toBe(3);
    expect(res.body.reviewed_reports).toBe(10);
    expect(res.body.total_users).toBe(50);
    expect(res.body.suspended_users).toBe(2);
    expect(res.body.deleted_users).toBe(1);
    expect(res.body.total_captures).toBe(100);
    expect(res.body.hidden_captures).toBe(5);
  });
});
