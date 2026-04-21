import { prisma } from '../lib/prisma';

export const WEEKLY_PHOTO_VERIFICATION_LIMIT = 50;
export const WEEKLY_VIDEO_VERIFICATION_LIMIT = 20;
export const CAPTURE_QUOTA_WINDOW_DAYS = 7;
export const MAX_VIDEO_DURATION_SECONDS = 30;
export const WEEKLY_VIDEO_DURATION_LIMIT_SECONDS = 5 * 60;

const CAPTURE_QUOTA_WINDOW_MS = CAPTURE_QUOTA_WINDOW_DAYS * 24 * 60 * 60 * 1000;

type CaptureQuotaMediaType = 'photo' | 'video';
type QuotaWindowCapture = {
  uploadedAt: Date;
  durationSeconds: number | null;
};

export interface MediaQuotaSnapshot {
  limit: number;
  used: number;
  remaining: number;
  nextResetAt: Date | null;
  usedDurationSeconds?: number;
  remainingDurationSeconds?: number;
}

export interface CaptureQuotaSummary {
  windowDays: number;
  maxVideoDurationSeconds: number;
  videoDurationLimitSeconds: number;
  remainingVideoDurationSeconds: number;
  nextRefreshAt: Date | null;
  photos: MediaQuotaSnapshot;
  videos: MediaQuotaSnapshot;
}

export interface VideoQuotaAvailability {
  isAvailable: boolean;
  nextAvailableAt: Date | null;
  snapshot: MediaQuotaSnapshot;
}

function getNextRefreshAt(...snapshots: MediaQuotaSnapshot[]): Date | null {
  const nextDates = snapshots
    .map((snapshot) => snapshot.nextResetAt)
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime());

  return nextDates[0] ?? null;
}

function buildWindowStart(now: Date): Date {
  return new Date(now.getTime() - CAPTURE_QUOTA_WINDOW_MS);
}

function getLimitForMediaType(mediaType: CaptureQuotaMediaType): number {
  return mediaType === 'video'
    ? WEEKLY_VIDEO_VERIFICATION_LIMIT
    : WEEKLY_PHOTO_VERIFICATION_LIMIT;
}

function getVideoDurationLimitSeconds(): number {
  return WEEKLY_VIDEO_DURATION_LIMIT_SECONDS;
}

function getMimePrefix(mediaType: CaptureQuotaMediaType): string {
  return mediaType === 'video' ? 'video/' : 'image/';
}

function getDurationUsageSeconds(captures: QuotaWindowCapture[]): number {
  return captures.reduce((sum, capture) => sum + (capture.durationSeconds ?? 0), 0);
}

function roundDurationSeconds(seconds: number): number {
  return Math.max(0, Math.round(seconds));
}

function buildQuotaSnapshot(
  mediaType: CaptureQuotaMediaType,
  captures: QuotaWindowCapture[],
): MediaQuotaSnapshot {
  const limit = getLimitForMediaType(mediaType);
  const oldestVerifiedCapture = captures[0] ?? null;
  const usedDurationSeconds = mediaType === 'video'
    ? roundDurationSeconds(getDurationUsageSeconds(captures))
    : undefined;
  const remainingDurationSeconds = mediaType === 'video'
    ? Math.max(0, getVideoDurationLimitSeconds() - (usedDurationSeconds ?? 0))
    : undefined;

  return {
    limit,
    used: captures.length,
    remaining: Math.max(0, limit - captures.length),
    nextResetAt: oldestVerifiedCapture
      ? new Date(oldestVerifiedCapture.uploadedAt.getTime() + CAPTURE_QUOTA_WINDOW_MS)
      : null,
    ...(usedDurationSeconds !== undefined ? { usedDurationSeconds } : {}),
    ...(remainingDurationSeconds !== undefined ? { remainingDurationSeconds } : {}),
  };
}

async function getVerifiedWindowCaptures(
  userId: string,
  mediaType: CaptureQuotaMediaType,
  now: Date,
): Promise<QuotaWindowCapture[]> {
  return prisma.capture.findMany({
    where: {
      userId,
      verificationStatus: 'VERIFIED' as const,
      uploadedAt: { gte: buildWindowStart(now) },
      mimeType: { startsWith: getMimePrefix(mediaType) },
    },
    orderBy: { uploadedAt: 'asc' },
    select: {
      uploadedAt: true,
      durationSeconds: true,
    },
  });
}

export async function getUserMediaQuotaSnapshot(
  userId: string,
  mediaType: CaptureQuotaMediaType,
  now: Date = new Date(),
): Promise<MediaQuotaSnapshot> {
  const captures = await getVerifiedWindowCaptures(userId, mediaType, now);
  return buildQuotaSnapshot(mediaType, captures);
}

export async function getUserVideoQuotaAvailability(
  userId: string,
  requestedDurationSeconds: number,
  now: Date = new Date(),
): Promise<VideoQuotaAvailability> {
  const captures = await getVerifiedWindowCaptures(userId, 'video', now);
  const snapshot = buildQuotaSnapshot('video', captures);
  const durationLimitSeconds = getVideoDurationLimitSeconds();
  const requestedSeconds = Math.max(0, requestedDurationSeconds);
  const currentDurationUsage = getDurationUsageSeconds(captures);

  if (
    captures.length < WEEKLY_VIDEO_VERIFICATION_LIMIT &&
    currentDurationUsage + requestedSeconds <= durationLimitSeconds + 0.01
  ) {
    return {
      isAvailable: true,
      nextAvailableAt: null,
      snapshot,
    };
  }

  let rollingCount = captures.length;
  let rollingDurationUsage = currentDurationUsage;

  for (const capture of captures) {
    rollingCount -= 1;
    rollingDurationUsage -= capture.durationSeconds ?? 0;
    const availableAt = new Date(capture.uploadedAt.getTime() + CAPTURE_QUOTA_WINDOW_MS);

    if (
      rollingCount < WEEKLY_VIDEO_VERIFICATION_LIMIT &&
      rollingDurationUsage + requestedSeconds <= durationLimitSeconds + 0.01
    ) {
      return {
        isAvailable: false,
        nextAvailableAt: availableAt,
        snapshot,
      };
    }
  }

  return {
    isAvailable: false,
    nextAvailableAt: snapshot.nextResetAt,
    snapshot,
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
    videoDurationLimitSeconds: getVideoDurationLimitSeconds(),
    remainingVideoDurationSeconds: videos.remainingDurationSeconds ?? getVideoDurationLimitSeconds(),
    nextRefreshAt: getNextRefreshAt(photos, videos),
    photos,
    videos,
  };
}
