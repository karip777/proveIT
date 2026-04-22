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
import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { upsertUserProfile } from '../lib/supabase';
import { verifyAttestation } from '../services/appAttest';
import {
  buildAndroidRegistrationRequestHash,
  verifyPlayIntegrityToken,
} from '../services/playIntegrity';
import { config } from '../config';
import { ApiError } from '../lib/errors';

export const authRouter = Router();

function canBypassAndroidAttestationInDevelopment() {
  return config.nodeEnv === 'development' && (
    !config.playIntegrity.enabled
    || !config.playIntegrity.cloudProjectNumber
    || !config.playIntegrity.serviceAccountEmail
    || !config.playIntegrity.privateKey
  );
}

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
    attest_key_id: z.string().max(256).optional(),
    play_integrity_token: z.string().max(16384).optional(),
  }),
});

const submitAttestationSchema = z.object({
  body: z.object({
    device_id: z.string().min(1).max(256),
    attestation: z.string().min(1).max(65536),
    key_id: z.string().min(1).max(256),
  }),
});

const usernameRegex = /^[a-zA-Z0-9_]{3,30}$/;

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

const syncProfileSchema = z.object({
  body: z.object({
    display_name: z.string().max(100).optional(),
    is_anonymous: z.boolean().optional(),
    username: z
      .string()
      .min(3, 'Username must be at least 3 characters')
      .max(30, 'Username must be at most 30 characters')
      .regex(usernameRegex, 'Username may only contain letters, numbers, and underscores')
      .optional(),
  }).transform((data) => ({
    displayName: data.display_name,
    isAnonymous: data.is_anonymous,
    username: data.username,
  })),
});

// ==================== Routes ====================

/**
 * Check username availability (no auth required — called before signup)
 * GET /auth/check-username/:username
 */
authRouter.get('/check-username/:username', async (req, res, next) => {
  try {
    const username = req.params.username;

    if (!usernameRegex.test(username)) {
      res.json({ available: false, reason: 'Username must be 3–30 characters: letters, numbers, or underscores.' });
      return;
    }

    if (RESERVED_USERNAMES.has(username.toLowerCase())) {
      res.json({ available: false, reason: 'This username is not available.' });
      return;
    }

    const taken = await prisma.profile.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      select: { id: true },
    });

    res.json({ available: !taken, reason: taken ? 'This username is not available.' : null });
  } catch (error) {
    next(error);
  }
});

/**
 * Sync profile after Supabase signup
 * POST /auth/sync-profile
 * 
 * Creates or updates the profile record for the authenticated user.
 * Called by mobile app after successful Supabase signup.
 */
authRouter.post('/sync-profile', authenticate, validateRequest(syncProfileSchema), async (req, res, next) => {
  try {
    const { displayName, isAnonymous, username } = req.body;
    const userId = req.user!.id;
    const email = req.user!.email;

    const isAnonUser = isAnonymous === true;

    // Username is the canonical identity — use it as displayName
    const resolvedName = isAnonUser
      ? null
      : (username || displayName || email?.split('@')[0] || 'User');

    if (username) {
      if (RESERVED_USERNAMES.has(username.toLowerCase())) {
        throw new ApiError(409, 'This username is reserved');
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

    const existing = await prisma.profile.findUnique({ where: { id: userId } });

    const profile = await prisma.profile.upsert({
      where: { id: userId },
      create: {
        id: userId,
        displayName: resolvedName,
        isAnonymous: isAnonUser,
        ...(username ? { username, usernameChangedAt: new Date() } : {}),
      },
      update: {
        ...(resolvedName != null ? { displayName: resolvedName } : {}),
        ...(isAnonymous !== undefined ? { isAnonymous: isAnonUser } : {}),
        // Only set username if the profile doesn't already have one
        ...(username && !existing?.username ? { username, usernameChangedAt: new Date() } : {}),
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
        username: profile.username,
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
      public_key: publicKey,
      play_integrity_token: playIntegrityToken,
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

    const incomingAttestKeyId = req.body.attest_key_id;
    const needsFreshAppAttestEnrollment = (
      config.appAttest.enabled
      && platform === 'ios'
      && Boolean(incomingAttestKeyId)
      && (
        !device.attested
        || device.attestKeyId !== incomingAttestKeyId
      )
    );

    // If App Attest is enabled and the device needs enrollment (or re-enrollment),
    // issue a fresh challenge and bind the device row to the current App Attest key.
    let attestChallenge: string | null = null;
    let deviceAttested = device.attested;
    if (needsFreshAppAttestEnrollment) {
      attestChallenge = crypto.randomBytes(32).toString('base64');
      await prisma.device.update({
        where: { id: device.id },
        data: {
          attested: false,
          attestCounter: 0,
          attestKeyId: incomingAttestKeyId,
          // Temporarily store challenge in attestPublicKey field (overwritten on attestation success)
          attestPublicKey: attestChallenge,
        },
      });
      console.log('[auth/device] Issued App Attest challenge', {
        platform,
        deviceId,
        attestKeyId: incomingAttestKeyId,
      });
      deviceAttested = false;
    }

    if (platform === 'android' && playIntegrityToken && publicKey) {
      const requestHash = buildAndroidRegistrationRequestHash(deviceId, publicKey);
      const result = await verifyPlayIntegrityToken({
        integrityToken: playIntegrityToken,
        expectedRequestHash: requestHash,
      });

      if (!result.valid) {
        throw new ApiError(400, `Play Integrity verification failed: ${result.detail}`);
      }

      await prisma.device.update({
        where: { id: device.id },
        data: {
          attested: true,
          attestCounter: 0,
        },
      });
      deviceAttested = true;
    } else if (platform === 'android' && publicKey && canBypassAndroidAttestationInDevelopment()) {
      await prisma.device.update({
        where: { id: device.id },
        data: {
          attested: true,
          attestCounter: 0,
        },
      });
      deviceAttested = true;
      console.warn('[auth/device] Bypassing Play Integrity enrollment in local development', {
        deviceId,
      });
    }

    res.json({
      device: {
        id: device.id,
        device_id: device.deviceId,
        platform: device.platform,
        device_name: device.deviceName,
        registered_at: device.registeredAt.toISOString(),
      },
      device_attested: !needsFreshAppAttestEnrollment && deviceAttested,
      attest_challenge: attestChallenge,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Submit App Attest attestation
 * POST /auth/attest
 *
 * After receiving an attest_challenge from device registration,
 * the client calls DCAppAttestService.attestKey() with the challenge
 * and sends the resulting CBOR attestation object here.
 */
authRouter.post('/attest', authenticate, validateRequest(submitAttestationSchema), async (req, res, next) => {
  try {
    if (!config.appAttest.enabled) {
      throw new ApiError(404, 'App Attest is not enabled');
    }

    const { device_id: deviceId, attestation, key_id: keyId } = req.body;
    const userId = req.user!.id;

    const device = await prisma.device.findUnique({
      where: { userId_deviceId: { userId, deviceId } },
    });

    if (!device) {
      throw new ApiError(404, 'Device not found');
    }

    if (device.attested) {
      res.json({ ok: true });
      return;
    }

    if (device.attestKeyId !== keyId) {
      throw new ApiError(400, 'Key ID mismatch');
    }

    // Retrieve the stored challenge nonce (temporarily stored in attestPublicKey)
    const storedChallenge = device.attestPublicKey;
    if (!storedChallenge) {
      throw new ApiError(400, 'No attestation challenge found — re-register the device first');
    }

    const result = verifyAttestation(
      attestation,
      storedChallenge,
      config.appAttest.appId,
    );

    await prisma.device.update({
      where: { id: device.id },
      data: {
        attested: true,
        attestPublicKey: result.publicKey,
        attestCounter: result.counter,
      },
    });

    res.json({ ok: true });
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
  if (req.params.deviceId.length > 256) {
    res.status(400).json({ error: 'Invalid device ID' });
    return;
  }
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
