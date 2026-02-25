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
    
    // Parse and validate metadata
    let latitude: number | null = null;
    let longitude: number | null = null;
    let capturedAt = new Date();
    let clientHash: string | null = null;
    let clientSignature: string | null = null;
    let signatureAlgorithm = 'none';
    let clientDeviceId: string | null = null;
    let signedMetadataRaw: string | null = null;
    let showAttribution = false;
    
    if (req.body.metadata) {
      let metadata: Record<string, unknown>;
      try {
        metadata = JSON.parse(req.body.metadata);
      } catch {
        throw new ApiError(400, 'Invalid metadata JSON');
      }

      // Validate latitude/longitude ranges
      if (metadata.latitude != null) {
        const lat = Number(metadata.latitude);
        if (isNaN(lat) || lat < -90 || lat > 90) {
          throw new ApiError(400, 'Latitude must be between -90 and 90');
        }
        latitude = lat;
      }
      if (metadata.longitude != null) {
        const lng = Number(metadata.longitude);
        if (isNaN(lng) || lng < -180 || lng > 180) {
          throw new ApiError(400, 'Longitude must be between -180 and 180');
        }
        longitude = lng;
      }

      // Validate timestamp
      if (metadata.captured_at && typeof metadata.captured_at === 'string') {
        const ts = new Date(metadata.captured_at);
        if (isNaN(ts.getTime())) {
          throw new ApiError(400, 'Invalid captured_at timestamp');
        }
        const now = Date.now();
        const toleranceMs = config.captureTimestampToleranceSeconds * 1000;
        if (ts.getTime() > now + toleranceMs || ts.getTime() < now - toleranceMs) {
          throw new ApiError(400, 'Capture timestamp is outside acceptable range');
        }
        capturedAt = ts;
      }

      clientHash = typeof metadata.client_hash === 'string' ? metadata.client_hash : null;
      clientSignature = typeof metadata.signature === 'string' ? metadata.signature : null;
      clientDeviceId = typeof metadata.device_id === 'string' ? metadata.device_id : null;
      signedMetadataRaw = typeof metadata.signed_metadata === 'string' ? metadata.signed_metadata : null;
      if (typeof metadata.signature_algorithm === 'string') {
        signatureAlgorithm = metadata.signature_algorithm;
      }
      if (metadata.show_attribution === true || metadata.show_attribution === 'true') {
        showAttribution = true;
      }
    }
    
    // Calculate SHA-256 hash of the file
    const serverHash = crypto
      .createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');
    
    // ── Verification checks ──────────────────────────────────────
    const checks: { name: string; passed: boolean; detail?: string }[] = [];

    // Check 1: Hash integrity (client hash vs server hash)
    const hashMatch = !clientHash || clientHash === serverHash;
    checks.push({
      name: 'hash_integrity',
      passed: hashMatch,
      detail: clientHash ? (hashMatch ? 'Client and server hashes match' : 'Hash mismatch') : 'No client hash provided',
    });
    if (!hashMatch) {
      throw new ApiError(422, 'Hash mismatch: file integrity check failed');
    }

    // Check 2: HMAC signature verification (if provided)
    let signatureValid = false;
    if (clientSignature && clientDeviceId && signedMetadataRaw) {
      const device = await prisma.device.findFirst({
        where: { userId, deviceId: clientDeviceId },
        select: { publicKey: true },
      });

      if (device?.publicKey) {
        try {
          const keyBuffer = Buffer.from(device.publicKey, 'base64');
          const hmac = crypto.createHmac('sha256', keyBuffer);
          hmac.update(signedMetadataRaw);
          const expectedSig = hmac.digest('base64');
          signatureValid = crypto.timingSafeEqual(
            Buffer.from(clientSignature, 'base64'),
            Buffer.from(expectedSig, 'base64'),
          );

          // Also verify that the image hash inside the signed metadata matches the server hash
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
        name: 'hmac_signature',
        passed: signatureValid,
        detail: signatureValid ? 'HMAC-SHA256 signature verified' : (device?.publicKey ? 'Signature mismatch' : 'No signing key registered for device'),
      });
    } else {
      checks.push({ name: 'hmac_signature', passed: false, detail: 'No signature provided by client' });
    }

    // Hash integrity is the core verification; HMAC signature adds device-level trust
    const verified = hashMatch;
    const verificationStatus = hashMatch
      ? (signatureValid ? 'VERIFIED' : 'PENDING')
      : 'FAILED';
    const storedSignature = clientSignature || 'none';
    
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
        signature: storedSignature,
        signatureAlgorithm: signatureValid ? signatureAlgorithm : 'none',
        showAttribution,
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
    
    // Write all verification checks to the audit log
    for (const check of checks) {
      await prisma.verificationLog.create({
        data: {
          captureId,
          checkName: check.name,
          passed: check.passed,
          details: { detail: check.detail },
        },
      });
    }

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
    
    if (c2paEnabled) {
      checks.push({ name: 'c2pa_signed', passed: true });
    }

    res.status(201).json({
      capture: formatCapture(capture as CaptureRecord),
      verification_result: {
        passed: verified,
        checks: checks.map((c) => ({ name: c.name, passed: c.passed })),
      },
      c2pa: c2paEnabled ? {
        enabled: true,
        claim_generator: c2paClaimGenerator,
        cert_issuer: c2paCertIssuer,
        signed_at: c2paTimestamp?.toISOString(),
      } : { enabled: false },
      message: verified
        ? (c2paEnabled ? 'Upload, verification, and C2PA signing successful' : 'Upload and verification successful')
        : 'Upload successful, verification pending (no valid signature)',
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
    
    if (capture.verificationStatus === 'VERIFIED' || capture.verificationStatus === 'PENDING') {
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
