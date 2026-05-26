import { Request, Response, NextFunction } from 'express';
import { User } from '@supabase/supabase-js';
import { verifySupabaseToken, getUserProfile } from '../lib/supabase';
import { ApiError } from '../lib/errors';

interface SuspensionResponse {
  error: string;
  code: 'ACCOUNT_SUSPENDED';
  reason: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: User;
      userProfile?: {
        id: string;
        displayName: string | null;
        avatarUrl: string | null;
        role: string;
        isAnonymous: boolean;
        suspendedAt: Date | null;
        suspensionReason: string | null;
        deletedAt: Date | null;
      };
    }
  }
}

async function loadProfile(req: Request): Promise<void> {
  const profile = await getUserProfile(req.user!.id);
  if (profile) {
    req.userProfile = {
      id: profile.id,
      displayName: profile.display_name,
      avatarUrl: profile.avatar_url,
      role: profile.role ?? 'user',
      isAnonymous: profile.is_anonymous ?? false,
      suspendedAt: profile.suspended_at ? new Date(profile.suspended_at) : null,
      suspensionReason: profile.suspension_reason ?? null,
      deletedAt: profile.deleted_at ? new Date(profile.deleted_at) : null,
    };
  }
}

/**
 * Authentication middleware using Supabase.
 * Blocks suspended users from all authenticated actions.
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new ApiError(401, 'Authentication required');
    }

    const token = authHeader.substring(7);
    const user = await verifySupabaseToken(token);

    if (!user) {
      throw new ApiError(401, 'Invalid or expired token');
    }

    req.user = user;
    await loadProfile(req);

    if (req.userProfile?.deletedAt) {
      throw new ApiError(403, 'Account has been deleted');
    }

    if (req.userProfile?.suspendedAt) {
      const body: SuspensionResponse = {
        error: 'Account suspended',
        code: 'ACCOUNT_SUSPENDED',
        reason: req.userProfile.suspensionReason,
      };
      res.status(403).json(body);
      return;
    }

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Optional authentication middleware.
 */
export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }

    const token = authHeader.substring(7);

    try {
      const user = await verifySupabaseToken(token);

      if (user) {
        req.user = user;
        await loadProfile(req);
      }
    } catch {
      // Token invalid, okay for optional auth
    }

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Role-gating middleware. Must come after `authenticate`.
 * Returns 403 if the user's role is not in the allowed set.
 */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const userRole = req.userProfile?.role;
    if (!userRole || !roles.includes(userRole)) {
      return next(new ApiError(403, 'Insufficient permissions'));
    }
    next();
  };
}
