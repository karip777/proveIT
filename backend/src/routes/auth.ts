/**
 * Auth Routes
 * 
 * With Supabase handling authentication, these routes handle:
 * - Device registration (needed for capture verification)
 * - Profile sync (ensure profile exists after Supabase signup)
 * 
 * Note: Signup, login, logout, password reset are handled client-side via Supabase SDK
 */

import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { upsertUserProfile } from '../lib/supabase';

export const authRouter = Router();

// ==================== Schemas ====================

const registerDeviceSchema = z.object({
  body: z.object({
    device_id: z.string().min(1).max(256),
    platform: z.enum(['ios', 'android']),
    device_name: z.string().max(256).optional(),
    device_model: z.string().max(256).optional(),
    os_version: z.string().max(64).optional(),
    app_version: z.string().max(32).optional(),
    build_number: z.string().max(32).optional(),
    public_key: z.string().max(4096).optional(),
  }),
});

const syncProfileSchema = z.object({
  body: z.object({
    displayName: z.string().max(100).optional(),
    isAnonymous: z.boolean().optional(),
  }),
});

// ==================== Routes ====================

/**
 * Sync profile after Supabase signup
 * POST /auth/sync-profile
 * 
 * Creates or updates the profile record for the authenticated user.
 * Called by mobile app after successful Supabase signup.
 */
authRouter.post('/sync-profile', authenticate, validateRequest(syncProfileSchema), async (req, res, next) => {
  try {
    const { displayName, isAnonymous } = req.body;
    const userId = req.user!.id;
    const email = req.user!.email;

    const isAnonUser = isAnonymous === true;

    const resolvedName = isAnonUser
      ? null
      : (displayName || email?.split('@')[0] || 'User');

    const profile = await prisma.profile.upsert({
      where: { id: userId },
      create: {
        id: userId,
        displayName: resolvedName,
        isAnonymous: isAnonUser,
      },
      update: {
        ...(resolvedName != null ? { displayName: resolvedName } : {}),
        ...(isAnonymous !== undefined ? { isAnonymous: isAnonUser } : {}),
      },
    });

    await upsertUserProfile(userId, {
      display_name: profile.displayName ?? undefined,
    });

    res.json({
      profile: {
        id: profile.id,
        display_name: profile.displayName,
        avatar_url: profile.avatarUrl,
        is_anonymous: profile.isAnonymous,
        created_at: profile.createdAt.toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Register device
 * POST /auth/device
 * 
 * Registers a device for the authenticated user.
 * Required for capture signature verification.
 */
authRouter.post('/device', authenticate, validateRequest(registerDeviceSchema), async (req, res, next) => {
  try {
    const { 
      device_id: deviceId, 
      platform, 
      device_name: deviceName, 
      device_model: deviceModel, 
      os_version: osVersion, 
      app_version: appVersion, 
      build_number: buildNumber, 
      public_key: publicKey 
    } = req.body;
    const userId = req.user!.id;

    // Ensure profile exists (may be anonymous)
    const hasEmail = !!req.user!.email;
    await prisma.profile.upsert({
      where: { id: userId },
      create: {
        id: userId,
        displayName: hasEmail ? (req.user!.email?.split('@')[0] || 'User') : null,
        isAnonymous: !hasEmail,
      },
      update: {},
    });

    // Upsert device
    const device = await prisma.device.upsert({
      where: {
        userId_deviceId: {
          userId,
          deviceId,
        },
      },
      create: {
        userId,
        deviceId,
        platform,
        deviceName,
        deviceModel,
        osVersion,
        appVersion,
        buildNumber,
        publicKey,
      },
      update: {
        deviceName,
        deviceModel,
        osVersion,
        appVersion,
        buildNumber,
        publicKey,
        lastActiveAt: new Date(),
      },
    });

    res.json({
      device: {
        id: device.id,
        device_id: device.deviceId,
        platform: device.platform,
        device_name: device.deviceName,
        registered_at: device.registeredAt.toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Get registered devices
 * GET /auth/devices
 */
authRouter.get('/devices', authenticate, async (req, res, next) => {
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
 * Remove a device
 * DELETE /auth/devices/:deviceId
 */
authRouter.delete('/devices/:deviceId', authenticate, async (req, res, next) => {
  try {
    await prisma.device.deleteMany({
      where: {
        userId: req.user!.id,
        deviceId: req.params.deviceId,
      },
    });

    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
