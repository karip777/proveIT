import request from 'supertest';
import { prismaMock, mockAuthenticatedUser } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

// ── POST /api/v1/reports (authenticated) ────────────────────────

describe('POST /api/v1/reports', () => {
  const captureTargetId = '11111111-2222-3333-4444-555555555555';

  it('creates a report for a capture', async () => {
    mockAuthenticatedUser();
    const now = new Date();

    prismaMock.capture.findUnique.mockResolvedValue({ id: captureTargetId });
    prismaMock.moderationItem.findFirst.mockResolvedValue(null);
    prismaMock.moderationItem.create.mockResolvedValue({
      id: 'mod-1',
      status: 'OPEN',
      createdAt: now,
    });

    const res = await request(app)
      .post('/api/v1/reports')
      .set('Authorization', 'Bearer valid-token')
      .send({
        target_type: 'CAPTURE',
        target_id: captureTargetId,
        reason: 'SPAM',
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBe('mod-1');
    expect(res.body.status).toBe('OPEN');
  });

  it('returns 404 when capture target not found', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/v1/reports')
      .set('Authorization', 'Bearer valid-token')
      .send({
        target_type: 'CAPTURE',
        target_id: captureTargetId,
        reason: 'SPAM',
      });

    expect(res.status).toBe(404);
  });

  it('returns 400 for self-report on profile', async () => {
    const { userId } = mockAuthenticatedUser();
    prismaMock.profile.findUnique.mockResolvedValue({ id: userId });

    const res = await request(app)
      .post('/api/v1/reports')
      .set('Authorization', 'Bearer valid-token')
      .send({
        target_type: 'PROFILE',
        target_id: userId,
        reason: 'SPAM',
      });

    expect(res.status).toBe(400);
  });

  it('returns 409 for duplicate open report', async () => {
    mockAuthenticatedUser();
    prismaMock.capture.findUnique.mockResolvedValue({ id: captureTargetId });
    prismaMock.moderationItem.findFirst.mockResolvedValue({ id: 'existing-report' });

    const res = await request(app)
      .post('/api/v1/reports')
      .set('Authorization', 'Bearer valid-token')
      .send({
        target_type: 'CAPTURE',
        target_id: captureTargetId,
        reason: 'INAPPROPRIATE',
      });

    expect(res.status).toBe(409);
  });

  it('returns 401 without auth', async () => {
    const res = await request(app)
      .post('/api/v1/reports')
      .send({
        target_type: 'CAPTURE',
        target_id: captureTargetId,
        reason: 'SPAM',
      });

    expect(res.status).toBe(401);
  });
});

// ── POST /report-content (public) ──────────────────────────────

describe('POST /report-content', () => {
  const captureId = '11111111-2222-3333-4444-555555555555';

  it('creates an anonymous report', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({ id: captureId });
    prismaMock.moderationItem.findFirst.mockResolvedValue(null);
    prismaMock.moderationItem.create.mockResolvedValue({ id: 'mod-anon' });

    const res = await request(app)
      .post('/report-content')
      .send({
        target_type: 'CAPTURE',
        target_id: captureId,
        reason: 'INAPPROPRIATE',
        details: 'Offensive content',
      });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
  });

  it('deduplicates anonymous reports', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({ id: captureId });
    prismaMock.moderationItem.findFirst.mockResolvedValue({ id: 'existing' });

    const res = await request(app)
      .post('/report-content')
      .send({
        target_type: 'CAPTURE',
        target_id: captureId,
        reason: 'INAPPROPRIATE',
      });

    expect(res.status).toBe(201);
    expect(res.body.ok).toBe(true);
    expect(prismaMock.moderationItem.create).not.toHaveBeenCalled();
  });
});
