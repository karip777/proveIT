import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { uploadFile, deleteFile, deleteFiles, getDisplayUrl, getDisplayUrls, getCaptureFilePath, getOriginalFilePath } from '../lib/storage';
import { ApiError, isValidUuid } from '../lib/errors';
import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import { signAsset, isC2PAEnabled } from '../services/c2pa';
import { verifyAssertion } from '../services/appAttest';
import { uniqueThreeWordCode } from '../lib/hashWordMapper';
import { blockchainService } from '../services/blockchain';
import { computePerceptualHash } from '../services/imageFingerprint';
import {
  buildAndroidUploadRequestHash,
  verifyPlayIntegrityToken,
} from '../services/playIntegrity';
import { deriveTrustTierFromEvidence, deriveTrustTierFromSignals, toPublicTrustTier, TrustCheck } from '../lib/trustTier';
import { deriveFailureReasonFromChecks } from '../lib/verificationFailure';
import {
  ALLOWED_CAPTURE_MIME_TYPES,
  getAllowedNativeCaptureMimeTypes,
  getFileExtensionForMimeType,
  isHeifLikeMimeType,
  isAllowedNativeCaptureMimeType,
} from '../lib/media';
import { extractVideoDurationSeconds } from '../lib/videoDuration';
import { scheduleHeifBrowserDisplayDerivative } from '../services/browserDisplayDerivative';
import {
  CAPTURE_QUOTA_WINDOW_DAYS,
  getUserMediaQuotaSnapshot,
  getUserVideoQuotaAvailability,
  MAX_VIDEO_DURATION_SECONDS,
  WEEKLY_VIDEO_DURATION_LIMIT_SECONDS,
} from '../services/captureQuota';

export const capturesRouter = Router();

type CaptureUploadTimings = Record<string, number>;

function recordTiming(timings: CaptureUploadTimings, name: string, startedAt: number): void {
  timings[`${name}_ms`] = Date.now() - startedAt;
}

function canBypassAndroidAttestationInDevelopment() {
  return config.nodeEnv === 'development' && (
    !config.playIntegrity.enabled
    || !config.playIntegrity.cloudProjectNumber
    || !config.playIntegrity.serviceAccountEmail
    || !config.playIntegrity.privateKey
  );
}

// All routes require authentication
capturesRouter.use(authenticate);

const captureMetadataSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  captured_at: z.string().datetime({ offset: true }).optional(),
  client_hash: z.string().max(128).optional(),
  signature: z.string().max(4096).optional(),
  signature_algorithm: z.string().max(32).optional(),
  device_id: z.string().max(256).optional(),
  signed_metadata: z.string().max(8192).optional(),
  show_attribution: z.union([z.boolean(), z.literal('true'), z.literal('false')]).optional(),
  app_attest_assertion: z.string().max(16384).optional(),
  play_integrity_token: z.string().max(16384).optional(),
  media_type: z.string().max(32).optional(),
  duration: z.coerce.number().nonnegative().optional(),
  depth_capability: z.enum(['lidar', 'stereo', 'none']).optional(),
  depth_variance: z.coerce.number().nonnegative().optional(),
  flat_surface_ratio: z.coerce.number().min(0).max(1).optional(),
  moire_score: z.coerce.number().min(0).max(1).optional(),
  moire_detected: z.union([z.boolean(), z.literal('true'), z.literal('false')]).optional(),
  screen_detected: z.union([z.boolean(), z.literal('true'), z.literal('false')]).optional(),
}).strict();

// Explicit MIME type allowlist — SVG and other dangerous types are excluded
const captureListQuerySchema = z.object({
  query: z.object({
    page: z.preprocess((v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
    }, z.number().int().min(1)),
    limit: z.preprocess((v) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 100) : 30;
    }, z.number().int().min(1).max(100)),
  }).catchall(z.unknown()),
});

/**
 * Validate the actual file content matches the claimed MIME type using magic bytes.
 * Prevents MIME-type spoofing attacks (e.g. uploading SVG as image/jpeg).
 */
function validateMagicBytes(buffer: Buffer, claimedMime: string): boolean {
  if (buffer.length < 12) return false;

  // JPEG: starts with FF D8 FF
  if (claimedMime === 'image/jpeg') {
    return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  }

  // PNG: starts with 89 50 4E 47 0D 0A 1A 0A
  if (claimedMime === 'image/png') {
    return (
      buffer[0] === 0x89 && buffer[1] === 0x50 &&
      buffer[2] === 0x4E && buffer[3] === 0x47 &&
      buffer[4] === 0x0D && buffer[5] === 0x0A &&
      buffer[6] === 0x1A && buffer[7] === 0x0A
    );
  }

  // WebP: starts with RIFF....WEBP
  if (claimedMime === 'image/webp') {
    return (
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }

  // HEIC/HEIF: ftyp box at offset 4 with heic/heix/mif1/hevc brand
  if (claimedMime === 'image/heic' || claimedMime === 'image/heif') {
    if (buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
    const brand = buffer.toString('ascii', 8, 12);
    return ['heic', 'heix', 'mif1', 'hevc', 'hevx'].includes(brand);
  }

  // MP4 / MOV / QuickTime container formats
  if (['video/mp4', 'video/quicktime', 'video/mov'].includes(claimedMime)) {
    // Look for ftyp box — it may be at offset 4 directly, or we scan the first 64 bytes
    // since some files lead with wide/free/skip atoms before ftyp
    for (let offset = 0; offset + 8 <= Math.min(buffer.length, 64); ) {
      const boxSize = buffer.readUInt32BE(offset);
      const boxType = buffer.toString('ascii', offset + 4, offset + 8);

      if (boxType === 'ftyp') {
        if (offset + 12 > buffer.length) return false;
        const brand = buffer.toString('ascii', offset + 8, offset + 12);
        const validBrands = [
          'isom', 'mp41', 'mp42', 'M4V ', 'MSNV', 'avc1', 'qt  ', 'mp71',
          'NDAS', 'NDSC', 'NDSH', 'NDSM', 'NDSP', 'NDSS', 'NDXH', 'NDXM',
        ];
        return validBrands.includes(brand) || brand.startsWith('mp4');
      }
      // QuickTime atoms that may precede ftyp
      if (['wide', 'free', 'skip', 'pnot'].includes(boxType)) {
        offset += (boxSize > 0 && boxSize < buffer.length) ? boxSize : 8;
        continue;
      }
      // moov or mdat as first atom means valid QuickTime (pre-ISO base media format)
      if (['moov', 'mdat'].includes(boxType)) return true;
      break;
    }
    return false;
  }

  return false;
}


// Multer config for file uploads (photos and videos)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadSizeMb * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_CAPTURE_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPEG, PNG, HEIC, WebP images and MP4/MOV videos are allowed'));
    }
  },
});

// ==================== Helpers ====================

interface CaptureRecord {
  id: string;
  userId: string | null;
  filePath: string;
  fileHash: string;
  fileSize: number;
  mimeType: string;
  capturedAt: Date;
  uploadedAt: Date;
  durationSeconds?: number | null;
  verified: boolean;
  verificationStatus: string;
  latitude: number | null;
  longitude: number | null;
  deviceId: string | null;
  signatureAlgorithm?: string | null;
  device?: { deviceName: string | null } | null;
  perceptualHash?: string | null;
  wordCode?: string | null;
  wordCodeVersion?: number | null;
  blockchainEnabled?: boolean;
  blockchainStatus?: string;
  blockchainTxHash?: string | null;
  blockchainNetwork?: string | null;
  verificationLog?: TrustCheck[] | null;
}

async function formatCapture(capture: CaptureRecord, displayUrl?: string) {
  const verified = capture.verificationStatus === 'VERIFIED';
  const failureReason = deriveFailureReasonFromChecks(capture.verificationLog ?? []);
  const trustTier = deriveTrustTierFromEvidence({
    verificationStatus: capture.verificationStatus,
    signatureAlgorithm: capture.signatureAlgorithm,
    checks: capture.verificationLog ?? [],
  });

  const formatted: Record<string, unknown> = {
    id: capture.id,
    user_id: capture.userId,
    file_url: displayUrl ?? await getDisplayUrl(capture.filePath),
    file_hash: capture.fileHash,
    file_size: capture.fileSize,
    mime_type: capture.mimeType,
    captured_at: capture.capturedAt.toISOString(),
    uploaded_at: capture.uploadedAt.toISOString(),
    verified,
    verification_status: capture.verificationStatus.toLowerCase(),
    failure_reason: failureReason,
    latitude: capture.latitude,
    longitude: capture.longitude,
    device_id: capture.deviceId,
    device_name: capture.device?.deviceName || null,
    perceptual_hash: capture.perceptualHash || null,
    word_code: capture.wordCode || null,
    word_code_version: capture.wordCodeVersion || null,
    trust: toPublicTrustTier(trustTier),
  };

  if (capture.blockchainEnabled !== undefined) {
    formatted.blockchain_enabled = capture.blockchainEnabled;
    formatted.blockchain_status = (capture.blockchainStatus || 'DISABLED').toLowerCase();
    formatted.blockchain_tx_hash = capture.blockchainTxHash || null;
    formatted.blockchain_network = capture.blockchainNetwork || null;
    if (capture.blockchainTxHash) {
      formatted.blockchain_explorer_url = blockchainService.getExplorerUrl('tx', capture.blockchainTxHash);
    }
  }

  return formatted;
}

function formatDurationUntil(target: Date, now: Date): string {
  const totalSeconds = Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);

  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${Math.max(1, minutes)}m`;
}

function formatQuotaResetDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

function registerCaptureOnChainInBackground(params: {
  captureId: string;
  contentHash: string;
  c2paManifestHash: string | null;
  capturedAt: Date;
  devicePlatform: string;
}): void {
  setImmediate(async () => {
    try {
      await prisma.capture.update({
        where: { id: params.captureId },
        data: { blockchainStatus: 'SUBMITTED' },
      });

      const bcResult = await blockchainService.registerCapture({
        contentHash: params.contentHash,
        c2paManifestHash: params.c2paManifestHash || undefined,
        capturedAt: params.capturedAt,
        verified: true,
        captureId: params.captureId,
        devicePlatform: params.devicePlatform,
      });

      await prisma.capture.update({
        where: { id: params.captureId },
        data: bcResult.success
          ? {
              blockchainTxHash: bcResult.transactionHash,
              blockchainBlockNum: bcResult.blockNumber,
              blockchainTimestamp: bcResult.blockTimestamp
                ? new Date(bcResult.blockTimestamp * 1000)
                : null,
              blockchainNetwork: config.blockchain.network,
              blockchainStatus: 'CONFIRMED',
            }
          : { blockchainStatus: 'FAILED' },
      });
    } catch (error) {
      console.warn('Blockchain registration failed:', error);
      try {
        await prisma.capture.update({
          where: { id: params.captureId },
          data: { blockchainStatus: 'FAILED' },
        });
      } catch (updateError) {
        console.warn('Failed to persist blockchain failure state:', updateError);
      }
    }
  });
}

// ==================== Routes ====================

/**
 * Upload capture - SIMPLIFIED VERSION
 * POST /captures
 */
capturesRouter.post('/', upload.single('file'), async (req, res, next) => {
  const uploadedFilePaths: string[] = [];

  try {
    const startTime = Date.now();
    const timings: CaptureUploadTimings = {};
    let stepStart = startTime;
    
    if (!req.file) {
      throw new ApiError(400, 'No file provided');
    }

    // Validate magic bytes match the claimed MIME type (prevents MIME spoofing)
    if (!validateMagicBytes(req.file.buffer, req.file.mimetype)) {
      throw new ApiError(400, 'File content does not match declared type');
    }
    
    const userId = req.user!.id;
    const captureId = uuidv4();
    const isVideo = req.file.mimetype.startsWith('video/');
    const normalizedMimeType = req.file.mimetype.toLowerCase();

    if (isVideo && !config.videoUploadEnabled) {
      throw new ApiError(403, 'Video uploads are not currently enabled');
    }
    
    // Parse and validate metadata via Zod schema
    let latitude: number | null = null;
    let longitude: number | null = null;
    let capturedAt = new Date();
    let clientHash: string | null = null;
    let clientSignature: string | null = null;
    let signatureAlgorithm = 'none';
    let clientDeviceId: string | null = null;
    let signedMetadataRaw: string | null = null;
    let showAttribution = false;
    let appAttestAssertion: string | null = null;
    let depthCapability: string | null = null;
    let depthVariance: number | null = null;
    let flatSurfaceRatio: number | null = null;
    let moireScore: number | null = null;
    let moireDetected: boolean | null = null;
    let screenDetected: boolean | null = null;
    let playIntegrityToken: string | null = null;
    let reportedDuration: number | null = null;
    let actualDurationSeconds: number | null = null;
    const metadataRawString = typeof req.body.metadata === 'string' ? req.body.metadata : '';
    const attestationPayloadString = typeof req.body.attestation_payload === 'string'
      ? req.body.attestation_payload
      : metadataRawString;
    
    if (req.body.metadata) {
      let rawMetadata: unknown;
      try {
        rawMetadata = JSON.parse(req.body.metadata);
      } catch {
        throw new ApiError(400, 'Invalid metadata JSON');
      }

      const parseResult = captureMetadataSchema.safeParse(rawMetadata);
      if (!parseResult.success) {
        const firstError = parseResult.error.errors[0];
        throw new ApiError(400, `Metadata validation failed: ${firstError.path.join('.')} ${firstError.message}`);
      }

      const metadata = parseResult.data;

      latitude = metadata.latitude ?? null;
      longitude = metadata.longitude ?? null;

      if (metadata.captured_at) {
        const ts = new Date(metadata.captured_at);
        const now = Date.now();
        const futureToleranceMs = config.captureTimestampFutureToleranceSeconds * 1000;
        if (ts.getTime() > now + futureToleranceMs) {
          throw new ApiError(400, 'Capture timestamp is in the future');
        }
        capturedAt = ts;
      }

      clientHash = metadata.client_hash ?? null;
      clientSignature = metadata.signature ?? null;
      clientDeviceId = metadata.device_id ?? null;
      signedMetadataRaw = metadata.signed_metadata ?? null;
      signatureAlgorithm = metadata.signature_algorithm ?? 'none';
      showAttribution = metadata.show_attribution === true || metadata.show_attribution === 'true';
      appAttestAssertion = metadata.app_attest_assertion ?? null;
      depthCapability = metadata.depth_capability ?? null;
      depthVariance = metadata.depth_variance ?? null;
      flatSurfaceRatio = metadata.flat_surface_ratio ?? null;
      moireScore = metadata.moire_score ?? null;
      moireDetected = metadata.moire_detected === true || metadata.moire_detected === 'true'
        ? true
        : metadata.moire_detected === false || metadata.moire_detected === 'false'
          ? false
          : null;
      screenDetected = metadata.screen_detected === true || metadata.screen_detected === 'true'
        ? true
        : metadata.screen_detected === false || metadata.screen_detected === 'false'
          ? false
          : null;
      playIntegrityToken = metadata.play_integrity_token ?? null;
      reportedDuration = metadata.duration ?? null;
      depthCapability = metadata.depth_capability ?? null;
      depthVariance = metadata.depth_variance ?? null;
      flatSurfaceRatio = metadata.flat_surface_ratio ?? null;
      moireScore = metadata.moire_score ?? null;
      moireDetected = metadata.moire_detected === true || metadata.moire_detected === 'true'
        ? true
        : metadata.moire_detected === false || metadata.moire_detected === 'false'
          ? false
          : null;
      screenDetected = metadata.screen_detected === true || metadata.screen_detected === 'true'
        ? true
        : metadata.screen_detected === false || metadata.screen_detected === 'false'
          ? false
          : null;
      playIntegrityToken = metadata.play_integrity_token ?? null;
    }

    if (isVideo) {
      stepStart = Date.now();
      actualDurationSeconds = extractVideoDurationSeconds(req.file.buffer);
      recordTiming(timings, 'video_duration', stepStart);
      if (actualDurationSeconds === null) {
        throw new ApiError(400, 'Could not determine uploaded video duration');
      }
      if (actualDurationSeconds > MAX_VIDEO_DURATION_SECONDS + 0.01) {
        throw new ApiError(400, `Videos must be ${MAX_VIDEO_DURATION_SECONDS} seconds or shorter`);
      }
      if (reportedDuration !== null && reportedDuration > MAX_VIDEO_DURATION_SECONDS + 0.01) {
        throw new ApiError(400, `Videos must be ${MAX_VIDEO_DURATION_SECONDS} seconds or shorter`);
      }
    }

    stepStart = Date.now();
    const photoQuotaSnapshot = !isVideo
      ? await getUserMediaQuotaSnapshot(userId, 'photo')
      : null;
    const videoQuotaAvailability = isVideo && actualDurationSeconds !== null
      ? await getUserVideoQuotaAvailability(userId, actualDurationSeconds)
      : null;
    const quotaSnapshot = isVideo
      ? videoQuotaAvailability?.snapshot ?? await getUserMediaQuotaSnapshot(userId, 'video')
      : photoQuotaSnapshot;
    recordTiming(timings, 'quota', stepStart);

    const videoDurationExceeded = isVideo
      && videoQuotaAvailability !== null
      && !videoQuotaAvailability.isAvailable
      && (quotaSnapshot?.remainingDurationSeconds ?? 0) < Math.ceil(actualDurationSeconds ?? 0);

    if (quotaSnapshot && (quotaSnapshot.remaining <= 0 || videoDurationExceeded)) {
      const mediaLabel = isVideo ? 'video' : 'photo';
      const limitLabel = isVideo && videoDurationExceeded
        ? WEEKLY_VIDEO_DURATION_LIMIT_SECONDS
        : quotaSnapshot.limit;
      const nextResetAt = (
        isVideo
          ? videoQuotaAvailability?.nextAvailableAt
          : quotaSnapshot.nextResetAt
      ) ?? new Date(Date.now() + CAPTURE_QUOTA_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const relativeDelay = formatDurationUntil(nextResetAt, new Date());
      const errorMessage = videoDurationExceeded
        ? `You've already used ${quotaSnapshot.usedDurationSeconds ?? 0} of ${WEEKLY_VIDEO_DURATION_LIMIT_SECONDS} seconds of verified video time in the last ${CAPTURE_QUOTA_WINDOW_DAYS} days. You can verify another video on ${formatQuotaResetDate(nextResetAt)} (in ${relativeDelay}).`
        : `You've already verified ${limitLabel} ${mediaLabel}${limitLabel === 1 ? '' : 's'} in the last ${CAPTURE_QUOTA_WINDOW_DAYS} days. You can verify again on ${formatQuotaResetDate(nextResetAt)} (in ${relativeDelay}).`;
      throw new ApiError(
        429,
        errorMessage,
        undefined,
        {
          code: 'QUOTA_LIMIT_REACHED',
          quota: {
            media_type: mediaLabel,
            limit: limitLabel,
            limit_kind: videoDurationExceeded ? 'duration' : 'count',
            duration_limit_seconds: isVideo ? WEEKLY_VIDEO_DURATION_LIMIT_SECONDS : undefined,
            requested_duration_seconds: isVideo ? Math.ceil(actualDurationSeconds ?? 0) : undefined,
            remaining_duration_seconds: quotaSnapshot.remainingDurationSeconds,
            used_duration_seconds: quotaSnapshot.usedDurationSeconds,
            next_reset_at: nextResetAt.toISOString(),
            retry_after_seconds: Math.max(1, Math.ceil((nextResetAt.getTime() - Date.now()) / 1000)),
            window_days: CAPTURE_QUOTA_WINDOW_DAYS,
          },
        },
      );
    }
    
    // Calculate SHA-256 hash of the file
    stepStart = Date.now();
    const serverHash = crypto
      .createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');
    recordTiming(timings, 'hash', stepStart);

    // Compute perceptual hash (visual fingerprint for reverse image lookup).
    // Skipped for private captures in future — pHash is partially reversible.
    stepStart = Date.now();
    const perceptualHash = !isVideo
      ? await computePerceptualHash(req.file.buffer, req.file.mimetype)
      : null;
    recordTiming(timings, 'perceptual_hash', stepStart);
    
    // ── Verification checks ──────────────────────────────────────
    const checks: { name: string; passed: boolean; detail?: string }[] = [];

    // Check 1: Hash integrity (client hash vs server hash)
    // The client_hash is an unsigned advisory check — the real tamper proof is the
    // ECDSA-signed imageHash inside the signed_metadata (verified in Check 2).
    const hasClientHash = !!clientHash && clientHash.length > 0;
    const hashMatch = !hasClientHash || clientHash === serverHash;
    checks.push({
      name: 'hash_integrity',
      passed: hashMatch,
      detail: hasClientHash
        ? (hashMatch ? 'Client and server hashes match' : 'Hash mismatch — file may have been tampered with in transit')
        : 'No client hash provided',
    });
    if (!hashMatch) {
      throw new ApiError(422, 'Hash mismatch: file integrity check failed');
    }

    const nativeVerificationAttempted = !!(
      clientDeviceId
      || clientSignature
      || signedMetadataRaw
      || appAttestAssertion
      || playIntegrityToken
    );

    // Look up device once for both signature verification and request-bound attestation
    stepStart = Date.now();
    const deviceRecord = (clientDeviceId)
      ? await prisma.device.findFirst({
          where: { userId, deviceId: clientDeviceId },
          select: {
            id: true,
            platform: true,
            publicKey: true,
            attested: true,
            attestPublicKey: true,
            attestCounter: true,
          },
        })
      : null;
    recordTiming(timings, 'device_lookup', stepStart);
    const devicePlatform = deviceRecord?.platform?.toLowerCase() ?? null;
    const deviceRegistrationValid = !nativeVerificationAttempted || !!deviceRecord;

    if (nativeVerificationAttempted) {
      checks.push({
        name: 'device_registration',
        passed: deviceRegistrationValid,
        detail: deviceRegistrationValid
          ? 'Registered device found for this user'
          : 'Device is not registered to this user',
      });
    }

    if (devicePlatform && !isAllowedNativeCaptureMimeType(devicePlatform, normalizedMimeType)) {
      const allowedMimeTypes = getAllowedNativeCaptureMimeTypes(devicePlatform);
      const allowedList = allowedMimeTypes ? Array.from(allowedMimeTypes).join(', ') : 'none';
      throw new ApiError(
        415,
        `${devicePlatform} captures must use one of: ${allowedList}`,
      );
    }

    // Check 2: Signature verification (ECDSA P-256)
    stepStart = Date.now();
    let signatureValid = false;
    if (clientSignature && clientDeviceId && signedMetadataRaw) {
      const signatureAlgorithmSupported = signatureAlgorithm === 'ECDSA-P256';
      if (deviceRecord?.publicKey) {
        try {
          const sigBuffer = Buffer.from(clientSignature, 'base64');
          const metadataBuffer = Buffer.from(signedMetadataRaw, 'utf8');

          if (signatureAlgorithmSupported) {
            // ECDSA P-256 verification using the device's DER-encoded public key
            const keyBuffer = Buffer.from(deviceRecord.publicKey, 'base64');
            const publicKey = crypto.createPublicKey({
              key: keyBuffer,
              format: 'der',
              type: 'spki',
            });
            signatureValid = crypto.verify(
              'sha256',
              metadataBuffer,
              publicKey,
              sigBuffer,
            );
          }

          // Verify that the image hash inside the signed metadata matches the server hash
          if (signatureValid) {
            try {
              const signedMeta = JSON.parse(signedMetadataRaw);
              if (signedMeta.imageHash && signedMeta.imageHash !== serverHash) {
                signatureValid = false;
                checks.push({ name: 'signature_hash_bind', passed: false, detail: 'Signed imageHash does not match server file hash' });
              } else {
                checks.push({ name: 'signature_hash_bind', passed: true, detail: 'Signed imageHash matches server file hash' });
              }
            } catch {
              signatureValid = false;
            }
          }
        } catch {
          signatureValid = false;
        }
      }

      checks.push({
        name: 'ecdsa_signature',
        passed: signatureValid,
        detail: !deviceRecord?.publicKey
          ? 'No signing key registered for device'
          : signatureAlgorithmSupported
            ? (signatureValid ? 'ECDSA-P256 signature verified' : 'Signature mismatch')
            : `Unsupported signature algorithm: ${signatureAlgorithm}`,
      });
    } else if (nativeVerificationAttempted) {
      checks.push({ name: 'device_signature', passed: false, detail: 'No signature provided by client' });
    }
    recordTiming(timings, 'signature', stepStart);

    // Check 3: Platform attestation (required for native mobile verification)
    stepStart = Date.now();
    let attestAssertionValid = false;
    let attestationFailureDetail = 'App Attest assertion failed or device not attested';
    if (nativeVerificationAttempted && devicePlatform === 'ios') {
      if (config.appAttest.enabled && appAttestAssertion && deviceRecord?.attested && deviceRecord.attestPublicKey) {
        try {
          const clientData = Buffer.from(attestationPayloadString, 'utf8');
          const result = verifyAssertion(
            appAttestAssertion,
            clientData,
            deviceRecord.attestPublicKey,
            config.appAttest.appId,
            deviceRecord.attestCounter,
          );
          attestAssertionValid = result.valid;
          attestationFailureDetail = result.detail;
          if (result.valid) {
            await prisma.device.update({
              where: { id: deviceRecord.id },
              data: { attestCounter: result.newCounter },
            });
          }
        } catch (error) {
          attestAssertionValid = false;
          attestationFailureDetail = error instanceof Error
            ? error.message
            : 'Unknown App Attest assertion verification error';
        }
      }

      checks.push({
        name: 'app_attest',
        passed: attestAssertionValid,
        detail: attestationFailureDetail,
      });
    } else if (nativeVerificationAttempted && devicePlatform === 'android') {
      const enrollmentValid = !!deviceRecord?.attested;
      checks.push({
        name: 'play_integrity_enrollment',
        passed: enrollmentValid,
        detail: enrollmentValid
          ? 'Play Integrity enrollment verified for device'
          : 'Device has not completed Play Integrity enrollment',
      });

      if (config.playIntegrity.enabled && playIntegrityToken && enrollmentValid) {
        const result = await verifyPlayIntegrityToken({
          integrityToken: playIntegrityToken,
          expectedRequestHash: buildAndroidUploadRequestHash(attestationPayloadString),
        });
        attestAssertionValid = result.valid;
        checks.push({
          name: 'play_integrity',
          passed: result.valid,
          detail: result.detail,
        });
      } else if (enrollmentValid && canBypassAndroidAttestationInDevelopment()) {
        attestAssertionValid = true;
        checks.push({
          name: 'play_integrity',
          passed: true,
          detail: 'Play Integrity bypassed in local development',
        });
      } else {
        checks.push({
          name: 'play_integrity',
          passed: false,
          detail: playIntegrityToken
            ? 'Play Integrity is not enabled on the server'
            : 'No Play Integrity token provided',
        });
      }
    }
    recordTiming(timings, 'attestation', stepStart);

    // Determine verification status:
    //  VERIFIED — final integrity checks passed, with trust determined separately
    //  FAILED   — hash mismatch or an attempted signature proof was invalid
    //  PENDING  — reserved for truly incomplete processing paths
    const signatureAttempted = !!(clientSignature && clientDeviceId && signedMetadataRaw);
    const signatureRequiredForNative = nativeVerificationAttempted;
    const signatureFailed = signatureRequiredForNative
      ? !signatureAttempted || !signatureValid
      : signatureAttempted && !signatureValid;
    const attestationFailed = nativeVerificationAttempted && !attestAssertionValid;
    const verificationStatus = !hashMatch
      ? 'FAILED'
      : (!deviceRegistrationValid || signatureFailed || attestationFailed ? 'FAILED' : 'VERIFIED');
    const verified = verificationStatus === 'VERIFIED';
    const failureReason = verificationStatus === 'FAILED'
      ? deriveFailureReasonFromChecks(checks)
      : null;
    const trustTier = deriveTrustTierFromSignals({
      verificationStatus,
      hasValidSignature: signatureValid,
      hasValidAttestation: attestAssertionValid,
      screenDetected: screenDetected ?? undefined,
      depthCapability,
      moireDetected: moireDetected ?? undefined,
    });
    const storedSignature = clientSignature || 'none';
    
    // Determine file extension from MIME type
    const fileExtension = getFileExtensionForMimeType(
      normalizedMimeType,
      isVideo ? 'mov' : 'jpg',
    );
    const assetPlatform = devicePlatform || 'web';

    // C2PA Content Credentials
    let c2paEnabled = false;
    let c2paManifestHash: string | null = null;
    let c2paClaimGenerator: string | null = null;
    let c2paTimestamp: Date | null = null;
    let c2paCertIssuer: string | null = null;
    let c2paIngredients: Prisma.InputJsonValue | undefined;
    let c2paWarning: string | null = null;
    let uploadBuffer = req.file.buffer;

    stepStart = Date.now();
    const c2paAvailable = isC2PAEnabled();
    if (c2paAvailable) {
      try {
        const result = await signAsset({
          assetBuffer: req.file.buffer,
          mimeType: req.file.mimetype,
          captureId,
          timestamp: capturedAt,
          fileHash: serverHash,
          location: latitude !== null && longitude !== null ? { latitude, longitude } : undefined,
          deviceInfo: {
            platform: assetPlatform,
            appVersion: config.appVersion,
          },
        });

        uploadBuffer = result.signedBuffer;
        c2paEnabled = true;
        c2paManifestHash = result.manifestHash;
        c2paClaimGenerator = result.claimGenerator;
        c2paTimestamp = result.signedAt;
        c2paCertIssuer = result.certIssuer;
        if (result.ingredients) {
          c2paIngredients = JSON.parse(JSON.stringify(result.ingredients)) as Prisma.InputJsonValue;
        }
      } catch (c2paError) {
        console.warn('C2PA signing failed, uploading without credentials:', c2paError);
        c2paWarning = 'Content Credentials embedding failed; capture is verified but lacks portable provenance';
      }
    }
    recordTiming(timings, 'c2pa', stepStart);

    // Upload to Supabase Storage (only after hash verification passes)
    const filePath = getCaptureFilePath(userId, captureId, fileExtension);
    stepStart = Date.now();
    await uploadFile(uploadBuffer, filePath, req.file.mimetype);
    recordTiming(timings, 'storage_upload', stepStart);
    uploadedFilePaths.push(filePath);

    // When C2PA signing modified the file, also store the original so that
    // journalists can download a file whose SHA-256 matches the published hash.
    if (c2paEnabled && uploadBuffer !== req.file.buffer) {
      const originalPath = getOriginalFilePath(filePath);
      stepStart = Date.now();
      await uploadFile(req.file.buffer, originalPath, req.file.mimetype);
      recordTiming(timings, 'storage_original_upload', stepStart);
      uploadedFilePaths.push(originalPath);
    }
    
    // Generate a collision-resistant three-word code
    stepStart = Date.now();
    const wordCode = await uniqueThreeWordCode(serverHash, async (code) => {
      const existing = await prisma.capture.findFirst({ where: { wordCode: code }, select: { id: true } });
      return existing != null;
    });
    recordTiming(timings, 'word_code', stepStart);

    // Create capture record in database
    stepStart = Date.now();
    const capture = await prisma.capture.create({
      data: {
        id: captureId,
        userId,
        filePath,
        fileHash: serverHash,
        fileSize: req.file.buffer.length,
        mimeType: req.file.mimetype,
        capturedAt,
        durationSeconds: actualDurationSeconds,
        ...(deviceRecord ? { deviceId: deviceRecord.id } : {}),
        verified,
        verificationStatus,
        signature: storedSignature,
        signatureAlgorithm: signatureValid ? signatureAlgorithm : 'none',
        showAttribution,
        latitude,
        longitude,
        depthCapability,
        depthVariance,
        flatSurfaceRatio,
        moireScore,
        moireDetected,
        screenDetected,
        wordCode: wordCode.code,
        wordCodeVersion: wordCode.version,
        perceptualHash,
        c2paEnabled,
        c2paManifestHash,
        c2paClaimGenerator,
        c2paTimestamp,
        c2paCertIssuer,
        ...(c2paIngredients !== undefined ? { c2paIngredients } : {}),
        blockchainEnabled: config.blockchain.enabled && verified,
        blockchainStatus: config.blockchain.enabled && verified
          ? 'PENDING'
          : 'DISABLED',
      },
    });
    recordTiming(timings, 'db_create', stepStart);

    if (verified && isHeifLikeMimeType(normalizedMimeType)) {
      scheduleHeifBrowserDisplayDerivative(filePath, normalizedMimeType, uploadBuffer);
    }

    // Blockchain on-chain registration always happens asynchronously so uploads
    // return promptly even when the chain or tunnel is slow.
    if (config.blockchain.enabled && verified && !config.blockchain.batchEnabled) {
      registerCaptureOnChainInBackground({
        captureId,
        contentHash: serverHash,
        c2paManifestHash,
        capturedAt,
        devicePlatform: assetPlatform,
      });
    }

    if (depthCapability) {
      const depthPassed = depthCapability !== 'none' && screenDetected !== true;
      checks.push({
        name: 'depth_analysis',
        passed: depthPassed,
        detail: screenDetected
          ? `Screen detected (${depthCapability}, variance=${depthVariance?.toFixed(4)}, flat=${flatSurfaceRatio?.toFixed(2)})`
          : depthCapability === 'none'
            ? 'No depth sensor available'
            : `Scene appears natural (${depthCapability}, variance=${depthVariance?.toFixed(4)})`,
      });
    }

    if (moireScore !== null) {
      checks.push({
        name: 'moire_analysis',
        passed: moireDetected !== true,
        detail: moireDetected
          ? `Moiré pattern detected (score=${moireScore.toFixed(3)})`
          : `No moiré pattern (score=${moireScore.toFixed(3)})`,
      });
    }

    if (c2paEnabled) {
      checks.push({ name: 'c2pa_signing', passed: true, detail: 'Content Credentials manifest embedded' });
    }

    // Write all attempted verification checks to the audit log in a single batch.
    const logEntries: Prisma.VerificationLogCreateManyInput[] =
      checks.map((check) => ({
        captureId,
        checkName: check.name,
        passed: check.passed,
        details: check.name === 'c2pa_signing'
          ? {
              claimGenerator: c2paClaimGenerator,
              certIssuer: c2paCertIssuer,
              manifestHash: c2paManifestHash,
              mediaType: normalizedMimeType,
            }
          : { detail: check.detail },
      }));

    stepStart = Date.now();
    await prisma.verificationLog.createMany({ data: logEntries });
    recordTiming(timings, 'verification_log', stepStart);

    if (config.nodeEnv === 'development') {
      console.log(`Capture saved: ${capture.id} (${Date.now() - startTime}ms)`);
    }
    stepStart = Date.now();
    const formattedCapture = await formatCapture(capture as CaptureRecord);
    recordTiming(timings, 'format_capture', stepStart);
    timings.total_ms = Date.now() - startTime;
    if (config.nodeEnv !== 'test') {
      console.info(JSON.stringify({
        event: 'capture_upload_timing',
        capture_id: capture.id,
        media_type: isVideo ? 'video' : 'photo',
        verification_status: verificationStatus.toLowerCase(),
        c2pa_attempted: c2paAvailable,
        c2pa_enabled: c2paEnabled,
        c2pa_trusted_timestamp: false,
        c2pa_result: c2paEnabled ? 'embedded' : (c2paWarning ? 'failed' : 'disabled'),
        ...timings,
      }));
    }
    res.status(201).json({
      capture: formattedCapture,
      verification_status: verificationStatus.toLowerCase(),
      failure_reason: failureReason,
      verification_checks: checks.map((c) => ({ name: c.name, passed: c.passed })),
      verification_result: {
        passed: verified,
        checks: checks.map((c) => ({ name: c.name, passed: c.passed })),
        failure_reason: failureReason,
        failure_reasons: failureReason ? [failureReason] : [],
      },
      trust: toPublicTrustTier(trustTier),
      c2pa: c2paEnabled ? {
        enabled: true,
        claim_generator: c2paClaimGenerator,
        cert_issuer: c2paCertIssuer,
        signed_at: c2paTimestamp?.toISOString(),
        trusted_timestamp: false,
      } : {
        enabled: false,
        ...(c2paWarning && { warning: c2paWarning }),
      },
      message: verified
        ? (c2paEnabled ? 'Upload, verification, and C2PA signing successful' : 'Upload and verification successful')
        : 'Upload completed, but verification failed',
    });
  } catch (error) {
    if (uploadedFilePaths.length > 0) {
      try {
        await deleteFiles(uploadedFilePaths);
      } catch (cleanupError) {
        console.warn('Could not clean up uploaded files after capture failure:', cleanupError);
      }
    }
    if (config.nodeEnv === 'development') {
      console.error('Upload error:', error);
    }
    next(error);
  }
});

/**
 * Get user's captures
 * GET /captures
 */
capturesRouter.get('/', validateRequest(captureListQuerySchema), async (req, res, next) => {
  try {
    const { page, limit } = req.query as unknown as { page: number; limit: number };
    const skip = (page - 1) * limit;
    
    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where: { userId: req.user!.id },
        include: {
          device: true,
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
        where: { userId: req.user!.id },
      }),
    ]);
    
    const displayUrls = await getDisplayUrls(captures.map((c) => c.filePath));
    const formatted = await Promise.all(
      captures.map((c, i) => formatCapture(c as CaptureRecord, displayUrls[i])),
    );

    res.json({
      captures: formatted,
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
 * Verify capture on blockchain
 * GET /captures/:id/verify-blockchain
 */
capturesRouter.get('/:id/verify-blockchain', async (req, res, next) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid capture ID' });
    return;
  }
  try {
    if (!config.blockchain.enabled) {
      res.json({
        blockchain_enabled: false,
        message: 'Blockchain verification is not enabled',
      });
      return;
    }

    const capture = await prisma.capture.findFirst({
      where: { id: req.params.id, userId: req.user!.id },
      select: { id: true, fileHash: true, blockchainStatus: true, blockchainTxHash: true },
    });

    if (!capture) {
      throw new ApiError(404, 'Capture not found');
    }

    const onChain = await blockchainService.verifyOnChain(capture.fileHash, capture.id);

    res.json({
      blockchain_enabled: true,
      capture_id: capture.id,
      db_status: capture.blockchainStatus.toLowerCase(),
      db_tx_hash: capture.blockchainTxHash,
      on_chain: {
        exists: onChain.exists,
        verified: onChain.verified,
        record: onChain.onChainRecord
          ? {
              content_hash: onChain.onChainRecord.contentHash,
              submitter: onChain.onChainRecord.submitter,
              captured_at: onChain.onChainRecord.capturedAt.toISOString(),
              registered_at: onChain.onChainRecord.registeredAt.toISOString(),
              device_platform: onChain.onChainRecord.devicePlatform,
            }
          : null,
        verification_passed: onChain.verificationPassed,
        verification_reason: onChain.verificationReason,
      },
      explorer_url: onChain.explorerUrl
        || (capture.blockchainTxHash
          ? blockchainService.getExplorerUrl('tx', capture.blockchainTxHash)
          : null),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * Get single capture
 * GET /captures/:id
 */
capturesRouter.get('/:id', async (req, res, next) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid capture ID' });
    return;
  }
  try {
    const capture = await prisma.capture.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.id,
      },
      include: {
        device: true,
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
      throw new ApiError(404, 'Capture not found');
    }
    
    res.json({ capture: await formatCapture(capture as CaptureRecord) });
  } catch (error) {
    next(error);
  }
});

/**
 * Delete capture
 * DELETE /captures/:id
 */
capturesRouter.delete('/:id', async (req, res, next) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid capture ID' });
    return;
  }
  try {
    const capture = await prisma.capture.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.id,
      },
    });
    
    if (!capture) {
      throw new ApiError(404, 'Capture not found');
    }
    
    if (capture.verificationStatus === 'VERIFIED') {
      throw new ApiError(403, 'Verified captures are immutable and cannot be deleted');
    }
    
    // Delete from storage
    try {
      await deleteFile(capture.filePath);
    } catch (e) {
      console.warn('Could not delete file from storage:', e);
    }
    
    // Delete from database
    await prisma.capture.delete({
      where: { id: capture.id },
    });
    
    res.status(204).send();
  } catch (error) {
    next(error);
  }
});
