import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { authenticate } from '../middleware/auth';
import { uploadFile, deleteFile, getPublicUrl, getCaptureFilePath } from '../lib/storage';
import { ApiError } from '../lib/errors';
import crypto from 'crypto';
import { signImage, isC2PAEnabled } from '../services/c2pa';

export const capturesRouter = Router();

// All routes require authentication
capturesRouter.use(authenticate);

// Explicit MIME type allowlist — SVG and other dangerous types are excluded
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'video/mp4',
  'video/quicktime',
  'video/mov',
]);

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

  // MP4 / MOV / QuickTime: ftyp box at offset 4
  if (['video/mp4', 'video/quicktime', 'video/mov'].includes(claimedMime)) {
    if (buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
    const brand = buffer.toString('ascii', 8, 12).trim();
    const validBrands = ['isom', 'mp41', 'mp42', 'M4V ', 'MSNV', 'avc1', 'qt  ', 'mp71'];
    return validBrands.includes(brand) || brand.startsWith('mp4');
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
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPEG, PNG, HEIC, WebP images and MP4/MOV videos are allowed'));
    }
  },
});

// ==================== Helpers ====================

interface CaptureRecord {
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
}

function formatCapture(capture: CaptureRecord) {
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
  };
}

// ==================== Routes ====================

/**
 * Upload capture - SIMPLIFIED VERSION
 * POST /captures
 */
capturesRouter.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const startTime = Date.now();
    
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
    
    // Parse metadata if provided (optional now)
    let latitude: number | null = null;
    let longitude: number | null = null;
    let capturedAt = new Date();
    let clientHash: string | null = null;
    
    if (req.body.metadata) {
      try {
        const metadata = JSON.parse(req.body.metadata);
        latitude = metadata.latitude || null;
        longitude = metadata.longitude || null;
        if (metadata.captured_at) {
          const ts = new Date(metadata.captured_at);
          const now = Date.now();
          const toleranceMs = config.captureTimestampToleranceSeconds * 1000;
          // Reject timestamps too far in the past or future
          if (ts.getTime() > now + toleranceMs || ts.getTime() < now - toleranceMs) {
            throw new ApiError(400, 'Capture timestamp is outside acceptable range');
          }
          capturedAt = ts;
        }
        clientHash = metadata.client_hash || null;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        console.warn('Could not parse metadata, using defaults');
      }
    }
    
    // Calculate SHA-256 hash of the file
    const serverHash = crypto
      .createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');
    
    // Server-side hash integrity check — BEFORE uploading to storage
    const hashMatch = !clientHash || clientHash === serverHash;
    if (!hashMatch) {
      throw new ApiError(422, 'Hash mismatch: file integrity check failed. The file may have been modified during upload.');
    }

    const verified = true;
    const verificationStatus = 'VERIFIED';
    
    // Determine file extension from MIME type
    const fileExtension = isVideo ? 'mov' : 'jpg';

    // C2PA Content Credentials (images only)
    let c2paEnabled = false;
    let c2paManifestHash: string | null = null;
    let c2paClaimGenerator: string | null = null;
    let c2paTimestamp: Date | null = null;
    let c2paCertIssuer: string | null = null;
    let uploadBuffer = req.file.buffer;

    if (!isVideo && isC2PAEnabled()) {
      try {
        const result = await signImage({
          imageBuffer: req.file.buffer,
          mimeType: req.file.mimetype,
          captureId,
          timestamp: capturedAt,
          fileHash: serverHash,
          location: latitude && longitude ? { latitude, longitude } : undefined,
          deviceInfo: {
            platform: 'ios',
            appVersion: config.appVersion,
          },
        });

        uploadBuffer = result.signedBuffer;
        c2paEnabled = true;
        c2paManifestHash = result.manifestHash;
        c2paClaimGenerator = result.claimGenerator;
        c2paTimestamp = result.signedAt;
        c2paCertIssuer = result.certIssuer;
      } catch (c2paError) {
        console.warn('C2PA signing failed, uploading without credentials:', c2paError);
      }
    }

    // Upload to Supabase Storage (only after hash verification passes)
    const filePath = getCaptureFilePath(userId, captureId, fileExtension);
    await uploadFile(uploadBuffer, filePath, req.file.mimetype);
    
    // Create capture record in database
    const capture = await prisma.capture.create({
      data: {
        id: captureId,
        userId,
        filePath,
        fileHash: serverHash,
        fileSize: req.file.buffer.length,
        mimeType: req.file.mimetype,
        capturedAt,
        verified,
        verificationStatus,
        signature: 'none',
        signatureAlgorithm: 'none',
        latitude,
        longitude,
        c2paEnabled,
        c2paManifestHash,
        c2paClaimGenerator,
        c2paTimestamp,
        c2paCertIssuer,
        blockchainEnabled: false,
        blockchainStatus: 'DISABLED',
      },
    });
    
    // Audit trail
    await prisma.verificationLog.create({
      data: {
        captureId,
        checkName: 'hash_integrity',
        passed: true,
        details: clientHash
          ? { match: true }
          : { note: 'No client hash provided' },
      },
    });

    if (!isVideo) {
      await prisma.verificationLog.create({
        data: {
          captureId,
          checkName: 'c2pa_signing',
          passed: c2paEnabled,
          details: c2paEnabled
            ? { claimGenerator: c2paClaimGenerator, certIssuer: c2paCertIssuer }
            : { note: isC2PAEnabled() ? 'C2PA signing failed' : 'C2PA not configured' },
        },
      });
    }
    
    if (config.nodeEnv === 'development') {
      console.log(`Capture saved: ${capture.id} (${Date.now() - startTime}ms)`);
    }
    
    const checks = [
      { name: 'hash_integrity', passed: true },
      ...(c2paEnabled ? [{ name: 'c2pa_signed', passed: true }] : []),
    ];

    res.status(201).json({
      capture: formatCapture(capture as CaptureRecord),
      verification_result: {
        passed: true,
        checks,
      },
      c2pa: c2paEnabled ? {
        enabled: true,
        claim_generator: c2paClaimGenerator,
        cert_issuer: c2paCertIssuer,
        signed_at: c2paTimestamp?.toISOString(),
      } : { enabled: false },
      message: c2paEnabled
        ? 'Upload, verification, and C2PA signing successful'
        : 'Upload and verification successful',
    });
  } catch (error) {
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
capturesRouter.get('/', async (req, res, next) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 30, 100);
    const skip = (page - 1) * limit;
    
    const [captures, total] = await Promise.all([
      prisma.capture.findMany({
        where: { userId: req.user!.id },
        include: { device: true },
        orderBy: { capturedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.capture.count({
        where: { userId: req.user!.id },
      }),
    ]);
    
    res.json({
      captures: captures.map((c) => formatCapture(c as CaptureRecord)),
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
 * Get single capture
 * GET /captures/:id
 */
capturesRouter.get('/:id', async (req, res, next) => {
  try {
    const capture = await prisma.capture.findFirst({
      where: {
        id: req.params.id,
        userId: req.user!.id,
      },
      include: { device: true },
    });
    
    if (!capture) {
      throw new ApiError(404, 'Capture not found');
    }
    
    res.json({ capture: formatCapture(capture as CaptureRecord) });
  } catch (error) {
    next(error);
  }
});

/**
 * Delete capture
 * DELETE /captures/:id
 */
capturesRouter.delete('/:id', async (req, res, next) => {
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
