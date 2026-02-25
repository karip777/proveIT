import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { upsertUserProfile, supabaseAdmin } from '../lib/supabase';
import { ApiError } from '../lib/errors';

export const usersRouter = Router();

usersRouter.use(authenticate);

// ==================== Schemas ====================

const updateProfileSchema = z.object({
  body: z.object({
    displayName: z.string().min(1).max(100).optional(),
    avatarUrl: z.string().url().optional().nullable(),
    attributionDefault: z.boolean().optional(),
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
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        is_anonymous: profile.isAnonymous,
        attribution_default: profile.attributionDefault,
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
    const { displayName, avatarUrl, attributionDefault } = req.body;
    
    // Ensure profile exists
    const existingProfile = await prisma.profile.findUnique({
      where: { id: userId },
    });
    
    if (!existingProfile) {
      throw new ApiError(404, 'Profile not found');
    }
    
    // Update profile
    const profile = await prisma.profile.update({
      where: { id: userId },
      data: {
        ...(displayName !== undefined && { displayName }),
        ...(avatarUrl !== undefined && { avatarUrl }),
        ...(attributionDefault !== undefined && { attributionDefault }),
      },
    });
    
    // Sync to Supabase profiles table
    await upsertUserProfile(userId, {
      display_name: profile.displayName || undefined,
      avatar_url: profile.avatarUrl || undefined,
    });
    
    res.json({
      user: {
        id: profile.id,
        email: req.user!.email,
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        attribution_default: profile.attributionDefault,
        created_at: profile.createdAt.toISOString(),
        updated_at: profile.updatedAt.toISOString(),
      },
    });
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
 * Deletes the profile, cascaded data, AND the Supabase auth user.
 */
usersRouter.delete('/me', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    
    // Delete profile (cascades to devices and captures)
    await prisma.profile.delete({
      where: { id: userId },
    });

    // Delete the Supabase auth user so credentials cannot be reused
    await supabaseAdmin.auth.admin.deleteUser(userId);
    
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
