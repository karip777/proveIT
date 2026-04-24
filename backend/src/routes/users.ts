import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { createClient } from '@supabase/supabase-js';
import { upsertUserProfile, supabaseAdmin } from '../lib/supabase';
import { ApiError } from '../lib/errors';
import { deleteFiles } from '../lib/storage';
import { config } from '../config';
import { getUserCaptureQuotaSummary } from '../services/captureQuota';

export const usersRouter = Router();

usersRouter.use(authenticate);

// ==================== Constants ====================

const CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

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
    display_name: z.string().min(1).max(100).optional(),
    avatar_url: z.string().url().optional().nullable(),
    attribution_default: z.boolean().optional(),
  }).transform((data) => ({
    username: data.username,
    displayName: data.display_name,
    avatarUrl: data.avatar_url,
    attributionDefault: data.attribution_default,
  })),
});

const changePasswordSchema = z.object({
  body: z.object({
    current_password: z.string().min(1, 'Current password is required'),
    new_password: z.string()
      .min(8, 'New password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters')
      .regex(/[a-z]/, 'Password must contain a lowercase letter')
      .regex(/[A-Z]/, 'Password must contain an uppercase letter')
      .regex(/[0-9]/, 'Password must contain a digit'),
  }).transform((data) => ({
    currentPassword: data.current_password,
    newPassword: data.new_password,
  })),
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
    const [captureCount, verifiedCount, quota] = await Promise.all([
      prisma.capture.count({ where: { userId } }),
      prisma.capture.count({ where: { userId, verificationStatus: 'VERIFIED' } }),
      getUserCaptureQuotaSummary(userId),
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
        quota: {
          window_days: quota.windowDays,
          max_video_duration_seconds: quota.maxVideoDurationSeconds,
          video_duration_limit_seconds: quota.videoDurationLimitSeconds,
          remaining_video_duration_seconds: quota.remainingVideoDurationSeconds,
          next_quota_refresh_at: quota.nextRefreshAt?.toISOString() || null,
          photos: {
            limit: quota.photos.limit,
            used: quota.photos.used,
            remaining: quota.photos.remaining,
            next_reset_at: quota.photos.nextResetAt?.toISOString() || null,
          },
          videos: {
            limit: quota.videos.limit,
            used: quota.videos.used,
            remaining: quota.videos.remaining,
            used_duration_seconds: quota.videos.usedDurationSeconds ?? 0,
            remaining_duration_seconds: quota.videos.remainingDurationSeconds ?? quota.videoDurationLimitSeconds,
            next_reset_at: quota.videos.nextResetAt?.toISOString() || null,
          },
        },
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
      throw new ApiError(400, 'Username cannot be changed after account creation');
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

    if (currentPassword === newPassword) {
      throw new ApiError(400, 'New password must be different from current password');
    }

    const ephemeral = createClient(config.supabase.url, config.supabase.anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInError } = await ephemeral.auth.signInWithPassword({
      email,
      password: currentPassword,
    });

    if (signInError) {
      throw new ApiError(401, 'Current password is incorrect');
    }

    await ephemeral.auth.signOut().catch(() => {});

    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(userId, {
      password: newPassword,
    });

    if (updateError) {
      throw new ApiError(500, 'Failed to update password');
    }

    // Revoke all existing sessions so the user must re-authenticate.
    // This is security-critical — if it fails, stale sessions remain valid.
    const { error: signOutError } = await supabaseAdmin.auth.admin.signOut(userId, 'global');
    if (signOutError) {
      console.error(`[SECURITY] Failed to revoke sessions for user ${userId} after password change:`, signOutError.message);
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
 * Requires password verification. Performs:
 *   1. Deletes unverified captures (files + DB records) — no reason to keep them
 *   2. Orphans verified captures — nulls userId, strips attribution and pHash,
 *      but preserves the public proof (hash, word code, blockchain record)
 *   3. Wipes profile PII and soft-deletes the row when it still exists
 *   4. Deletes all devices and admin sessions
 *   5. Hard-deletes the Supabase auth user (cannot log in again)
 *
 * Verified captures remain publicly verifiable because the user explicitly
 * chose to publish each one. Apple requires deletion of account and personal
 * data, not public records the user voluntarily created.
 */
usersRouter.delete('/me', validateRequest(deleteAccountSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const email = req.user!.email;
    const { password } = req.body;

    if (!email) {
      throw new ApiError(400, 'No email associated with this account');
    }

    const ephemeral = createClient(config.supabase.url, config.supabase.anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInError } = await ephemeral.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError) {
      throw new ApiError(401, 'Password is incorrect');
    }

    await ephemeral.auth.signOut().catch(() => {});

    // Fetch unverified capture file paths so we can delete their storage files
    const unverifiedCaptures = await prisma.capture.findMany({
      where: { userId, verificationStatus: { not: 'VERIFIED' } },
      select: { filePath: true },
    });

    // Delete unverified capture files from storage (best-effort)
    if (unverifiedCaptures.length > 0) {
      const paths = unverifiedCaptures.map((c) => c.filePath);
      await deleteFiles(paths).catch((err) => {
        console.error(`Storage cleanup failed for user ${userId}:`, err instanceof Error ? err.message : err);
      });
    }

    const { error: deleteAuthError } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (deleteAuthError) {
      console.error(`Supabase auth deletion failed for user ${userId}:`, deleteAuthError.message);
      throw new ApiError(500, 'Failed to delete account');
    }

    await prisma.$transaction([
      // Hard-delete unverified captures — files already removed above
      prisma.capture.deleteMany({ where: { userId, verificationStatus: { not: 'VERIFIED' } } }),
      // Orphan verified captures — proof stays public, person is gone
      prisma.capture.updateMany({
        where: { userId, verificationStatus: 'VERIFIED' },
        data: { userId: null, showAttribution: false, perceptualHash: null, deviceId: null },
      }),
      // Supabase auth deletion can cascade the profile row away before this
      // cleanup runs, so make the soft-delete best-effort.
      prisma.profile.updateMany({
        where: { id: userId },
        data: { deletedAt: new Date(), displayName: null, avatarUrl: null },
      }),
      // Delete all registered devices
      prisma.device.deleteMany({ where: { userId } }),
      // Purge any active admin sessions
      prisma.adminSession.deleteMany({ where: { userId } }),
    ]);

    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
