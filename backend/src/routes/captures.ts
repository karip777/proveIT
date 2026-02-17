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

// Supported media types
const ALLOWED_MIME_PREFIXES = ['image/', 'video/'];

// Multer config for file uploads (photos and videos)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxUploadSizeMb * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME_PREFIXES.some((prefix) => file.mimetype.startsWith(prefix))) {
      cb(null, true);
    } else {
      cb(new Error('Only image and video files are allowed'));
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
    const fileSizeMB = req.file ? (req.file.buffer.length / 1024 / 1024).toFixed(2) : '0';
    console.log(`📸 Upload request received (${fileSizeMB}MB)`);
    
    if (!req.file) {
      throw new ApiError(400, 'No file provided');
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
        capturedAt = metadata.captured_at ? new Date(metadata.captured_at) : new Date();
        clientHash = metadata.client_hash || null;
      } catch (e) {
        console.log('⚠️ Could not parse metadata, using defaults');
      }
    }
    
    // Calculate SHA-256 hash of the file (works for both photos and videos)
    const hashStart = Date.now();
    const serverHash = crypto
      .createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');
    console.log(`⏱️ Hash calculation: ${Date.now() - hashStart}ms (${isVideo ? 'video' : 'photo'})`);
    
    // Server-side hash integrity check
    const hashMatch = !clientHash || clientHash === serverHash;
    const verified = hashMatch;
    const verificationStatus = hashMatch ? 'VERIFIED' : 'FAILED';
    
    if (clientHash) {
      console.log(`🔐 Hash check: client=${clientHash.substring(0, 16)}... server=${serverHash.substring(0, 16)}... match=${hashMatch}`);
    } else {
      console.log('⚠️ No client hash provided, skipping integrity check');
    }
    
    // Determine file extension from MIME type
    const fileExtension = isVideo ? 'mov' : 'jpg';

    // ── C2PA Content Credentials (images only) ────────────────────────
    let c2paEnabled = false;
    let c2paManifestHash: string | null = null;
    let c2paClaimGenerator: string | null = null;
    let c2paTimestamp: Date | null = null;
    let c2paCertIssuer: string | null = null;
    let uploadBuffer = req.file.buffer; // may be replaced with signed buffer

    if (!isVideo && hashMatch && isC2PAEnabled()) {
      try {
        const c2paStart = Date.now();
        console.log('🔏 Signing image with C2PA manifest...');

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

        console.log(`🔏 C2PA signing complete (${Date.now() - c2paStart}ms)`);
      } catch (c2paError) {
        // C2PA failure is non-fatal — the upload still succeeds without credentials
        console.warn('⚠️ C2PA signing failed, uploading without credentials:', c2paError);
      }
    }

    // Upload to Supabase Storage (uses signed buffer if C2PA succeeded)
    const filePath = getCaptureFilePath(userId, captureId, fileExtension);
    const uploadStart = Date.now();
    console.log(`📤 Uploading ${isVideo ? 'video' : 'photo'} to: ${filePath}${c2paEnabled ? ' (C2PA signed)' : ''}`);
    
    await uploadFile(uploadBuffer, filePath, req.file.mimetype);
    console.log(`✅ File uploaded to storage (${Date.now() - uploadStart}ms)`);
    
    // Create capture record in database
    const dbStart = Date.now();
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
    
    // Log the hash integrity check to the audit trail
    await prisma.verificationLog.create({
      data: {
        captureId,
        checkName: 'hash_integrity',
        passed: hashMatch,
        details: clientHash
          ? { clientHash, serverHash, match: hashMatch }
          : { serverHash, note: 'No client hash provided' },
      },
    });

    // Log C2PA signing result
    if (!isVideo) {
      await prisma.verificationLog.create({
        data: {
          captureId,
          checkName: 'c2pa_signing',
          passed: c2paEnabled,
          details: c2paEnabled
            ? { claimGenerator: c2paClaimGenerator, certIssuer: c2paCertIssuer, manifestHash: c2paManifestHash }
            : { note: isC2PAEnabled() ? 'C2PA signing failed' : 'C2PA not configured' },
        },
      });
    }
    
    console.log(`✅ Capture saved: ${capture.id} (DB: ${Date.now() - dbStart}ms)`);
    console.log(`📊 Total upload time: ${Date.now() - startTime}ms`);
    
    // If hash mismatch, return error after saving the record (for audit)
    if (!hashMatch) {
      console.error(`❌ Hash mismatch for capture ${captureId}`);
      throw new ApiError(422, 'Hash mismatch: file integrity check failed. The file may have been modified during upload.');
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
    console.error('❌ Upload error:', error);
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
