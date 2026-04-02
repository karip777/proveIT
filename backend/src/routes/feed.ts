import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { getDisplayUrl, getDisplayUrls } from '../lib/storage';
import { isValidUuid } from '../lib/errors';
import { validateRequest } from '../middleware/validation';
import { deriveTrustTierFromChecks, TrustCheck, toPublicTrustTier } from '../lib/trustTier';

export const feedRouter = Router();

const feedQuerySchema = z.object({
  query: z.object({
    page: z.preprocess((v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
    }, z.number().int().min(1)),
    limit: z.preprocess((v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 50) : 20;
    }, z.number().int().min(1).max(50)),
  }).catchall(z.unknown()),
});

// No authentication required for feed - it's public

interface CaptureWithProfile {
  id: string;
  userId: string | null;
  filePath: string;
  fileHash: string;
  fileSize: number;
  mimeType: string;
  capturedAt: Date;
  uploadedAt: Date;
  verified: boolean;
  verificationStatus: string;
  latitude: number | null;
  longitude: number | null;
  deviceId: string | null;
  device?: { deviceName: string | null } | null;
  profile?: { id: string; displayName: string | null; avatarUrl: string | null; isAnonymous: boolean } | null;
  verificationLog?: TrustCheck[] | null;
}

/**
 * Reduce GPS precision to ~1km for public display (2 decimal places).
 * Exact coordinates are only available to the capture owner via /captures.
 */
function reduceGpsPrecision(val: number | null): number | null {
  return val !== null ? Math.round(val * 100) / 100 : null;
}

function formatFeedCapture(capture: CaptureWithProfile, displayUrl?: string) {
  const verified = capture.verificationStatus === 'VERIFIED';
  const trustTier = deriveTrustTierFromChecks(capture.verificationStatus, capture.verificationLog ?? []);

  return {
    id: capture.id,
    file_url: displayUrl ?? '',
    file_hash: capture.fileHash,
    file_size: capture.fileSize,
    mime_type: capture.mimeType,
    captured_at: capture.capturedAt.toISOString(),
    uploaded_at: capture.uploadedAt.toISOString(),
    verified,
    verification_status: capture.verificationStatus.toLowerCase(),
    latitude: reduceGpsPrecision(capture.latitude),
    longitude: reduceGpsPrecision(capture.longitude),
    trust: toPublicTrustTier(trustTier),
    user: (capture.profile && !capture.profile.isAnonymous) ? {
      display_name: capture.profile.displayName,
      avatar_url: capture.profile.avatarUrl,
    } : null,
  };
}

/**
 * Get public feed - all verified captures
 * GET /feed
 */
feedRouter.get('/', validateRequest(feedQuerySchema), async (req, res, next) => {
  try {
    const { page, limit } = req.query as unknown as { page: number; limit: number };
    const skip = (page - 1) * limit;
    
    const feedWhere = {
      verificationStatus: 'VERIFIED' as const,
      hiddenAt: null,
      OR: [
        { profile: { is: null } },
        { profile: { suspendedAt: null } },
      ],
    };

    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where: feedWhere,
        include: {
          device: {
            select: { deviceName: true },
          },
          profile: {
            select: { id: true, displayName: true, avatarUrl: true, isAnonymous: true },
          },
          verificationLog: {
            orderBy: { checkedAt: 'desc' },
            take: 10,
            select: {
              checkName: true,
              passed: true,
            },
          },
        },
        orderBy: { capturedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.capture.count({
        where: feedWhere,
      }),
    ]);
    
    
    
    const displayUrls = await getDisplayUrls(captures.map((c) => c.filePath));

    res.json({
      captures: captures.map((c, i) => formatFeedCapture(c as CaptureWithProfile, displayUrls[i])),
      total,
      page,
      limit,
      has_more: skip + captures.length < total,
    });
  } catch (error) {
    
    next(error);
  }
});

/**
 * Get single feed capture
 * GET /feed/:id
 */
feedRouter.get('/:id', async (req, res, next) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid capture ID' });
    return;
  }

  try {
    const capture = await prisma.capture.findFirst({
      where: {
        id: req.params.id,
        verificationStatus: 'VERIFIED',
        hiddenAt: null,
        OR: [
          { profile: { is: null } },
          { profile: { suspendedAt: null } },
        ],
      },
      include: {
        device: {
          select: { deviceName: true },
        },
        profile: {
          select: { id: true, displayName: true, avatarUrl: true, isAnonymous: true },
        },
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 10,
          select: {
            checkName: true,
            passed: true,
          },
        },
      },
    });
    
    if (!capture) {
      res.status(404).json({ error: 'Capture not found' });
      return;
    }
    
    const displayUrl = await getDisplayUrl(capture.filePath);
    res.json({ capture: formatFeedCapture(capture as CaptureWithProfile, displayUrl) });
  } catch (error) {
    next(error);
  }
});
