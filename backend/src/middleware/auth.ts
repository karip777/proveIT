import { Request, Response, NextFunction } from 'express';
import { User } from '@supabase/supabase-js';
import { verifySupabaseToken, getUserProfile } from '../lib/supabase';
import { ApiError } from '../lib/errors';

// Extend Express Request type
declare global {
  namespace Express {
    interface Request {
      user?: User;
      userProfile?: {
        id: string;
        displayName: string | null;
        avatarUrl: string | null;
      };
    }
  }
}

/**
 * Authentication middleware using Supabase.
 */
export async function authenticate(
  req: Request,
  _res: Response,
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

    const profile = await getUserProfile(user.id);
    if (profile) {
      req.userProfile = {
        id: profile.id,
        displayName: profile.display_name,
        avatarUrl: profile.avatar_url,
      };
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

        const profile = await getUserProfile(user.id);
        if (profile) {
          req.userProfile = {
            id: profile.id,
            displayName: profile.display_name,
            avatarUrl: profile.avatar_url,
          };
        }
      }
    } catch {
      // Token invalid, okay for optional auth
    }

    next();
  } catch (error) {
    next(error);
  }
}
