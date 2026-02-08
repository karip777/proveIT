import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { authenticate } from '../middleware/auth';
import { uploadFile, deleteFile, getPublicUrl, getCaptureFilePath } from '../lib/storage';
import { ApiError } from '../lib/errors';
import crypto from 'crypto';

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
    
    // Upload to Supabase Storage
    const filePath = getCaptureFilePath(userId, captureId, fileExtension);
    const uploadStart = Date.now();
    console.log(`📤 Uploading ${isVideo ? 'video' : 'photo'} to: ${filePath}`);
    
    await uploadFile(req.file.buffer, filePath, req.file.mimetype);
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
        c2paEnabled: false,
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
    
    console.log(`✅ Capture saved: ${capture.id} (DB: ${Date.now() - dbStart}ms)`);
    console.log(`📊 Total upload time: ${Date.now() - startTime}ms`);
    
    // If hash mismatch, return error after saving the record (for audit)
    if (!hashMatch) {
      console.error(`❌ Hash mismatch for capture ${captureId}`);
      throw new ApiError(422, 'Hash mismatch: file integrity check failed. The file may have been modified during upload.');
    }
    
    res.status(201).json({
      capture: formatCapture(capture as CaptureRecord),
      verification_result: {
        passed: true,
        checks: [{ name: 'hash_integrity', passed: true }],
      },
      message: 'Upload and verification successful',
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
