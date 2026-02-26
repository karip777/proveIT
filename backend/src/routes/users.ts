import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { upsertUserProfile, supabaseAdmin, supabaseAnon } from '../lib/supabase';
import { ApiError } from '../lib/errors';

export const usersRouter = Router();

usersRouter.use(authenticate);

// ==================== Constants ====================

const CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const RESERVED_USERNAMES = new Set([
  'admin', 'administrator', 'proveit', 'prove_it', 'proveitapp',
  'support', 'help', 'info', 'contact', 'team',
  'verify', 'verified', 'verification', 'author', 'authors',
  'system', 'root', 'mod', 'moderator',
  'official', 'staff', 'security', 'abuse', 'noreply',
  'api', 'app', 'www', 'mail', 'email',
  'feed', 'explore', 'search', 'lookup', 'download',
  'blog', 'news', 'status', 'dev', 'developer',
  'account', 'accounts', 'settings', 'profile', 'profiles',
  'login', 'logout', 'signup', 'signin', 'register',
  'capture', 'captures', 'photo', 'photos', 'video', 'videos',
  'null', 'undefined', 'anonymous', 'unknown', 'deleted',
]);

// ==================== Schemas ====================

const usernameRegex = /^[a-zA-Z0-9_]{3,30}$/;

const updateProfileSchema = z.object({
  body: z.object({
    username: z
      .string()
      .min(3, 'Username must be at least 3 characters')
      .max(30, 'Username must be at most 30 characters')
      .regex(usernameRegex, 'Username may only contain letters, numbers, and underscores')
      .optional(),
    displayName: z.string().min(1).max(100).optional(),
    avatarUrl: z.string().url().optional().nullable(),
    attributionDefault: z.boolean().optional(),
  }),
});

const changePasswordSchema = z.object({
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  }),
});

const deleteAccountSchema = z.object({
  body: z.object({
    password: z.string().min(1, 'Password is required to delete account'),
  }),
});

// ==================== Routes ====================

/**
 * Get current user profile
 * GET /users/me
 */
usersRouter.get('/me', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    
    // Get or create profile
    let profile = await prisma.profile.findUnique({
      where: { id: userId },
    });
    
    if (!profile) {
      const hasEmail = !!req.user!.email;
      profile = await prisma.profile.create({
        data: {
          id: userId,
          displayName: hasEmail ? (req.user!.email!.split('@')[0] || 'User') : null,
          isAnonymous: !hasEmail,
        },
      });
    }
    
    // Get stats
    const [captureCount, verifiedCount] = await Promise.all([
      prisma.capture.count({ where: { userId } }),
      prisma.capture.count({ where: { userId, verified: true } }),
    ]);
    
    res.json({
      user: {
        id: profile.id,
        email: req.user!.email || null,
        username: profile.username,
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        is_anonymous: profile.isAnonymous,
        attribution_default: profile.attributionDefault,
        username_changed_at: profile.usernameChangedAt?.toISOString() || null,
        display_name_changed_at: profile.displayNameChangedAt?.toISOString() || null,
        email_changed_at: profile.emailChangedAt?.toISOString() || null,
        created_at: profile.createdAt.toISOString(),
        updated_at: profile.updatedAt.toISOString(),
      },
      stats: {
        total_captures: captureCount,
        verified_captures: verifiedCount,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Update current user profile
 * PATCH /users/me
 */
usersRouter.patch('/me', validateRequest(updateProfileSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const { username, displayName, avatarUrl, attributionDefault } = req.body;
    
    const existingProfile = await prisma.profile.findUnique({
      where: { id: userId },
    });
    
    if (!existingProfile) {
      throw new ApiError(404, 'Profile not found');
    }
    
    if (username !== undefined) {
      if (RESERVED_USERNAMES.has(username.toLowerCase())) {
        throw new ApiError(409, 'This username is reserved');
      }

      if (existingProfile.usernameChangedAt) {
        const elapsed = Date.now() - existingProfile.usernameChangedAt.getTime();
        if (elapsed < CHANGE_COOLDOWN_MS) {
          const daysLeft = Math.ceil((CHANGE_COOLDOWN_MS - elapsed) / (24 * 60 * 60 * 1000));
          throw new ApiError(429, `Username can only be changed every 30 days. Try again in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`);
        }
      }

      const taken = await prisma.profile.findFirst({
        where: {
          username: { equals: username, mode: 'insensitive' },
          id: { not: userId },
        },
      });
      if (taken) {
        throw new ApiError(409, 'Username is already taken');
      }
    }
    
    if (displayName !== undefined && existingProfile.displayNameChangedAt) {
      const elapsed = Date.now() - existingProfile.displayNameChangedAt.getTime();
      if (elapsed < CHANGE_COOLDOWN_MS) {
        const daysLeft = Math.ceil((CHANGE_COOLDOWN_MS - elapsed) / (24 * 60 * 60 * 1000));
        throw new ApiError(429, `Display name can only be changed every 30 days. Try again in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`);
      }
    }
    
    const profile = await prisma.profile.update({
      where: { id: userId },
      data: {
        ...(username !== undefined && { username, usernameChangedAt: new Date() }),
        ...(displayName !== undefined && { displayName, displayNameChangedAt: new Date() }),
        ...(avatarUrl !== undefined && { avatarUrl }),
        ...(attributionDefault !== undefined && { attributionDefault }),
      },
    });
    
    await upsertUserProfile(userId, {
      display_name: profile.displayName || undefined,
      avatar_url: profile.avatarUrl || undefined,
    });
    
    res.json({
      user: {
        id: profile.id,
        email: req.user!.email,
        username: profile.username,
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        attribution_default: profile.attributionDefault,
        username_changed_at: profile.usernameChangedAt?.toISOString() || null,
        display_name_changed_at: profile.displayNameChangedAt?.toISOString() || null,
        email_changed_at: profile.emailChangedAt?.toISOString() || null,
        created_at: profile.createdAt.toISOString(),
        updated_at: profile.updatedAt.toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Pre-check and record an email change (for rate limiting).
 * Called by iOS BEFORE the Supabase email update to enforce the cooldown.
 * POST /users/me/email-changed
 */
usersRouter.post('/me/email-changed', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const profile = await prisma.profile.findUnique({ where: { id: userId } });
    
    if (!profile) {
      throw new ApiError(404, 'Profile not found');
    }
    
    if (profile.emailChangedAt) {
      const elapsed = Date.now() - profile.emailChangedAt.getTime();
      if (elapsed < CHANGE_COOLDOWN_MS) {
        const daysLeft = Math.ceil((CHANGE_COOLDOWN_MS - elapsed) / (24 * 60 * 60 * 1000));
        throw new ApiError(429, `Email can only be changed every 30 days. Try again in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`);
      }
    }
    
    await prisma.profile.update({
      where: { id: userId },
      data: { emailChangedAt: new Date() },
    });
    
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/**
 * Change password (requires current password verification).
 * POST /users/me/change-password
 */
usersRouter.post('/me/change-password', validateRequest(changePasswordSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const email = req.user!.email;
    const { currentPassword, newPassword } = req.body;

    if (!email) {
      throw new ApiError(400, 'No email associated with this account');
    }

    const { error: signInError } = await supabaseAnon.auth.signInWithPassword({
      email,
      password: currentPassword,
    });

    if (signInError) {
      throw new ApiError(401, 'Current password is incorrect');
    }

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: newPassword,
    });

    if (updateError) {
      throw new ApiError(500, 'Failed to update password');
    }

    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

/**
 * Get user's devices
 * GET /users/me/devices
 */
usersRouter.get('/me/devices', async (req, res, next) => {
  try {
    const devices = await prisma.device.findMany({
      where: { userId: req.user!.id },
      orderBy: { lastActiveAt: 'desc' },
    });
    
    res.json({
      devices: devices.map((d) => ({
        id: d.id,
        device_id: d.deviceId,
        platform: d.platform,
        device_name: d.deviceName,
        device_model: d.deviceModel,
        os_version: d.osVersion,
        app_version: d.appVersion,
        registered_at: d.registeredAt.toISOString(),
        last_active_at: d.lastActiveAt.toISOString(),
      })),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Delete user account
 * DELETE /users/me
 * 
 * Requires password verification. Deletes the profile, cascaded data,
 * AND the Supabase auth user.
 */
usersRouter.delete('/me', validateRequest(deleteAccountSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const email = req.user!.email;
    const { password } = req.body;

    if (!email) {
      throw new ApiError(400, 'No email associated with this account');
    }

    const { error: signInError } = await supabaseAnon.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      throw new ApiError(401, 'Password is incorrect');
    }

    await prisma.profile.delete({
      where: { id: userId },
    });

    await supabaseAdmin.auth.admin.deleteUser(userId);
    
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
