import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { getPublicUrl } from '../lib/storage';

export const feedRouter = Router();

// No authentication required for feed - it's public

interface CaptureWithProfile {
  id: string;
  userId: string;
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
  profile?: { id: string; displayName: string | null; avatarUrl: string | null } | null;
}

function formatFeedCapture(capture: CaptureWithProfile) {
  return {
    id: capture.id,
    user_id: capture.userId,
    file_url: getPublicUrl(capture.filePath),
    file_hash: capture.fileHash,
    file_size: capture.fileSize,
    mime_type: capture.mimeType,
    captured_at: capture.capturedAt.toISOString(),
    uploaded_at: capture.uploadedAt.toISOString(),
    verified: capture.verified,
    verification_status: capture.verificationStatus.toLowerCase(),
    latitude: capture.latitude,
    longitude: capture.longitude,
    device_id: capture.deviceId,
    device_name: capture.device?.deviceName || null,
    user: capture.profile ? {
      id: capture.profile.id,
      display_name: capture.profile.displayName,
      avatar_url: capture.profile.avatarUrl,
    } : null,
  };
}

/**
 * Get public feed - all verified captures
 * GET /feed
 */
feedRouter.get('/', async (req, res, next) => {
  try {
    console.log('📰 Feed request received');
    
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);
    const skip = (page - 1) * limit;
    
    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where: {
          verified: true,
        },
        include: {
          device: {
            select: { deviceName: true },
          },
          profile: {
            select: { id: true, displayName: true, avatarUrl: true },
          },
        },
        orderBy: { capturedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.capture.count({
        where: { verified: true },
      }),
    ]);
    
    console.log(`📰 Returning ${captures.length} captures (total: ${total})`);
    
    res.json({
      captures: captures.map((c) => formatFeedCapture(c as CaptureWithProfile)),
      total,
      page,
      limit,
      has_more: skip + captures.length < total,
    });
  } catch (error) {
    console.error('❌ Feed error:', error);
    next(error);
  }
});

/**
 * Get single feed capture
 * GET /feed/:id
 */
feedRouter.get('/:id', async (req, res, next) => {
  try {
    const capture = await prisma.capture.findFirst({
      where: {
        id: req.params.id,
        verified: true,
      },
      include: {
        device: {
          select: { deviceName: true },
        },
        profile: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
      },
    });
    
    if (!capture) {
      res.status(404).json({ error: 'Capture not found' });
      return;
    }
    
    res.json({ capture: formatFeedCapture(capture as CaptureWithProfile) });
  } catch (error) {
    next(error);
  }
});
