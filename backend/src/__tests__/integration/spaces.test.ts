import request from 'supertest';
import { prismaMock, mockAuthenticatedUser, mockGetUserProfile } from '../helpers/mocks';
import { createTestApp } from '../helpers/app';

const app = createTestApp();

const userId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const otherUserId = 'bbbbbbbb-cccc-dddd-eeee-ffffffffffff';
const spaceId = '11111111-2222-3333-4444-555555555555';
const captureId = '66666666-7777-8888-9999-aaaaaaaaaaaa';

function makeSpace(overrides: Record<string, unknown> = {}) {
  return {
    id: spaceId,
    name: 'Viral On X',
    visibility: 'public',
    isFrozen: false,
    inviteToken: 'invite-token-123',
    creatorUserId: userId,
    createdAt: new Date('2026-05-26T10:00:00.000Z'),
    updatedAt: new Date('2026-05-26T10:00:00.000Z'),
    members: [{ role: 'creator' }],
    captures: [
      {
        comment: 'Shared context',
        capture: {
          id: captureId,
          capturedAt: new Date('2026-05-26T10:10:00.000Z'),
          mimeType: 'image/jpeg',
          wordCode: 'sky-sell-snow',
        },
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('spaces API', () => {
  it('returns spaces for the authenticated member with real names and verified captures', async () => {
    mockAuthenticatedUser({ id: userId });
    prismaMock.space.findMany.mockResolvedValue([makeSpace()]);

    const res = await request(app)
      .get('/api/v1/spaces')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(res.body.spaces[0]).toMatchObject({
      id: spaceId,
      name: 'Viral On X',
      invite_token: 'invite-token-123',
      membership_role: 'creator',
      shared_captures: [
        {
          verification_id: captureId,
          media_type: 'photo',
          word_code: 'sky-sell-snow',
          comment: 'Shared context',
        },
      ],
    });
  });

  it('accepts an invite and returns the creator-provided space name', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findUnique.mockResolvedValue({ id: spaceId });
    prismaMock.spaceMember.upsert.mockResolvedValue({});
    prismaMock.space.findFirst.mockResolvedValue(makeSpace({
      members: [{ role: 'participant' }],
    }));

    const res = await request(app)
      .post('/api/v1/spaces/invite/invite-token-123/accept')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(prismaMock.spaceMember.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        spaceId_userId: {
          spaceId,
          userId: otherUserId,
        },
      },
    }));
    expect(res.body.space.name).toBe('Viral On X');
    expect(res.body.space.membership_role).toBe('participant');
  });

  it('treats repeated invite accepts as an idempotent membership upsert', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findUnique.mockResolvedValue({ id: spaceId });
    prismaMock.spaceMember.upsert.mockResolvedValue({});
    prismaMock.space.findFirst.mockResolvedValue(makeSpace({
      members: [{ role: 'participant' }],
    }));

    const res = await request(app)
      .post('/api/v1/spaces/invite/invite-token-123/accept')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(200);
    expect(prismaMock.spaceMember.upsert).toHaveBeenCalledWith({
      where: {
        spaceId_userId: {
          spaceId,
          userId: otherUserId,
        },
      },
      create: {
        spaceId,
        userId: otherUserId,
        role: 'participant',
      },
      update: {},
    });
    expect(res.body.space.id).toBe(spaceId);
  });

  it('returns 404 when an invite token is not available', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findUnique.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/v1/spaces/invite/missing-token/accept')
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
    expect(prismaMock.spaceMember.upsert).not.toHaveBeenCalled();
  });

  it('lets participants add their verified capture to a joined space', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findFirst
      .mockResolvedValueOnce(makeSpace({
        creatorUserId: userId,
        members: [{ role: 'participant' }],
        captures: [],
      }))
      .mockResolvedValueOnce(makeSpace({
        creatorUserId: userId,
        members: [{ role: 'participant' }],
      }));
    prismaMock.capture.findFirst.mockResolvedValue({ id: captureId });
    prismaMock.spaceCapture.upsert.mockResolvedValue({});

    const res = await request(app)
      .post(`/api/v1/spaces/${spaceId}/captures`)
      .set('Authorization', 'Bearer valid-token')
      .send({ capture_id: captureId, comment: 'Participant capture' });

    expect(res.status).toBe(201);
    expect(prismaMock.spaceCapture.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        spaceId_captureId: {
          spaceId,
          captureId,
        },
      },
      create: expect.objectContaining({
        addedByUserId: otherUserId,
        comment: 'Participant capture',
      }),
    }));
    expect(res.body.space.shared_captures).toHaveLength(1);
  });

  it('lets the creator delete a space without deleting captures', async () => {
    mockAuthenticatedUser({ id: userId });
    prismaMock.space.findFirst.mockResolvedValue({
      id: spaceId,
      creatorUserId: userId,
    });
    prismaMock.space.delete.mockResolvedValue({});

    const res = await request(app)
      .delete(`/api/v1/spaces/${spaceId}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(204);
    expect(prismaMock.space.delete).toHaveBeenCalledWith({
      where: { id: spaceId },
    });
    expect(prismaMock.capture.delete).not.toHaveBeenCalled();
  });

  it('rejects participant space deletion', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findFirst.mockResolvedValue({
      id: spaceId,
      creatorUserId: userId,
    });

    const res = await request(app)
      .delete(`/api/v1/spaces/${spaceId}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(403);
    expect(prismaMock.space.delete).not.toHaveBeenCalled();
  });

  it('returns 404 when deleting a space outside the user membership', async () => {
    mockAuthenticatedUser({ id: otherUserId });
    prismaMock.space.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .delete(`/api/v1/spaces/${spaceId}`)
      .set('Authorization', 'Bearer valid-token');

    expect(res.status).toBe(404);
    expect(prismaMock.space.delete).not.toHaveBeenCalled();
  });

  it('rejects anonymous users creating spaces', async () => {
    mockAuthenticatedUser({ id: userId });
    mockGetUserProfile.mockResolvedValue({
      id: userId,
      username: null,
      display_name: null,
      avatar_url: null,
      role: 'user',
      is_anonymous: true,
      suspended_at: null,
      deleted_at: null,
    });

    const res = await request(app)
      .post('/api/v1/spaces')
      .set('Authorization', 'Bearer valid-token')
      .send({ name: 'Blocked' });

    expect(res.status).toBe(403);
    expect(prismaMock.space.create).not.toHaveBeenCalled();
  });

  it('rejects space creation when no verified profile is loaded', async () => {
    mockAuthenticatedUser({ id: userId });
    mockGetUserProfile.mockResolvedValue(null);

    const res = await request(app)
      .post('/api/v1/spaces')
      .set('Authorization', 'Bearer valid-token')
      .send({ name: 'Blocked' });

    expect(res.status).toBe(403);
    expect(prismaMock.space.create).not.toHaveBeenCalled();
  });
});
