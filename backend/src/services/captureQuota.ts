import { prisma } from '../lib/prisma';

export const WEEKLY_PHOTO_VERIFICATION_LIMIT = 10;
export const WEEKLY_VIDEO_VERIFICATION_LIMIT = 5;
export const CAPTURE_QUOTA_WINDOW_DAYS = 7;
export const MAX_VIDEO_DURATION_SECONDS = 30;

const CAPTURE_QUOTA_WINDOW_MS = CAPTURE_QUOTA_WINDOW_DAYS * 24 * 60 * 60 * 1000;

type CaptureQuotaMediaType = 'photo' | 'video';

export interface MediaQuotaSnapshot {
  limit: number;
  used: number;
  remaining: number;
  nextResetAt: Date | null;
}

export interface CaptureQuotaSummary {
  windowDays: number;
  maxVideoDurationSeconds: number;
  photos: MediaQuotaSnapshot;
  videos: MediaQuotaSnapshot;
}

function buildWindowStart(now: Date): Date {
  return new Date(now.getTime() - CAPTURE_QUOTA_WINDOW_MS);
}

function getLimitForMediaType(mediaType: CaptureQuotaMediaType): number {
  return mediaType === 'video'
    ? WEEKLY_VIDEO_VERIFICATION_LIMIT
    : WEEKLY_PHOTO_VERIFICATION_LIMIT;
}

function getMimePrefix(mediaType: CaptureQuotaMediaType): string {
  return mediaType === 'video' ? 'video/' : 'image/';
}

export async function getUserMediaQuotaSnapshot(
  userId: string,
  mediaType: CaptureQuotaMediaType,
  now: Date = new Date(),
): Promise<MediaQuotaSnapshot> {
  const windowStart = buildWindowStart(now);
  const limit = getLimitForMediaType(mediaType);
  const mimePrefix = getMimePrefix(mediaType);
  const where = {
    userId,
    verificationStatus: 'VERIFIED' as const,
    uploadedAt: { gte: windowStart },
    mimeType: { startsWith: mimePrefix },
  };

  const [used, oldestVerifiedCapture] = await Promise.all([
    prisma.capture.count({ where }),
    prisma.capture.findFirst({
      where,
      orderBy: { uploadedAt: 'asc' },
      select: { uploadedAt: true },
    }),
  ]);

  return {
    limit,
    used,
    remaining: Math.max(0, limit - used),
    nextResetAt: oldestVerifiedCapture
      ? new Date(oldestVerifiedCapture.uploadedAt.getTime() + CAPTURE_QUOTA_WINDOW_MS)
      : null,
  };
}

export async function getUserCaptureQuotaSummary(
  userId: string,
  now: Date = new Date(),
): Promise<CaptureQuotaSummary> {
  const [photos, videos] = await Promise.all([
    getUserMediaQuotaSnapshot(userId, 'photo', now),
    getUserMediaQuotaSnapshot(userId, 'video', now),
  ]);

  return {
    windowDays: CAPTURE_QUOTA_WINDOW_DAYS,
    maxVideoDurationSeconds: MAX_VIDEO_DURATION_SECONDS,
    photos,
    videos,
  };
}
