import { mockVerifyToken, mockGetUserProfile } from '../helpers/mocks';
import { optionalAuth, requireRole } from '../../middleware/auth';
import { Request, Response, NextFunction } from 'express';

function mockReq(headers: Record<string, string> = {}): Request {
  return { headers, user: undefined, userProfile: undefined } as unknown as Request;
}

function mockRes(): Response {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res as unknown as Response;
}

describe('optionalAuth', () => {
  it('calls next without setting user when no auth header', async () => {
    const req = mockReq();
    const res = mockRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
  });

  it('calls next without setting user when header is not Bearer', async () => {
    const req = mockReq({ authorization: 'Basic abc' });
    const res = mockRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
  });

  it('calls next without user when token is invalid', async () => {
    mockVerifyToken.mockRejectedValue(new Error('bad token'));

    const req = mockReq({ authorization: 'Bearer invalid-token' });
    const res = mockRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.user).toBeUndefined();
  });

  it('populates req.user when token is valid', async () => {
    const fakeUser = { id: 'user-1', email: 'a@b.com', aud: 'authenticated' };
    mockVerifyToken.mockResolvedValue(fakeUser);
    mockGetUserProfile.mockResolvedValue({
      id: 'user-1',
      display_name: 'Test',
      avatar_url: null,
      role: 'user',
      suspended_at: null,
      suspension_reason: null,
      deleted_at: null,
    });

    const req = mockReq({ authorization: 'Bearer valid-token' });
    const res = mockRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(req.user).toEqual(fakeUser);
    expect(req.userProfile).toBeDefined();
    expect(next).toHaveBeenCalledWith();
  });
});

describe('requireRole', () => {
  it('calls next when user has the required role', () => {
    const middleware = requireRole('admin');
    const req = mockReq();
    req.userProfile = {
      id: 'user-1',
      displayName: 'Admin',
      avatarUrl: null,
      role: 'admin',
      isAnonymous: false,
      suspendedAt: null,
      suspensionReason: null,
      deletedAt: null,
    };
    const res = mockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('calls next when user has one of multiple allowed roles', () => {
    const middleware = requireRole('admin', 'moderator');
    const req = mockReq();
    req.userProfile = {
      id: 'user-1',
      displayName: 'Mod',
      avatarUrl: null,
      role: 'moderator',
      isAnonymous: false,
      suspendedAt: null,
      suspensionReason: null,
      deletedAt: null,
    };
    const res = mockRes();
    const next = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('returns 403 when user role is not allowed', () => {
    const middleware = requireRole('admin');
    const req = mockReq();
    req.userProfile = {
      id: 'user-1',
      displayName: 'User',
      avatarUrl: null,
      role: 'user',
      isAnonymous: false,
      suspendedAt: null,
      suspensionReason: null,
      deletedAt: null,
    };
    const res = mockRes();
    const next: NextFunction = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403 }),
    );
  });

  it('returns 403 when userProfile is missing', () => {
    const middleware = requireRole('admin');
    const req = mockReq();
    const res = mockRes();
    const next: NextFunction = jest.fn();

    middleware(req, res, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ statusCode: 403 }),
    );
  });
});
