import { Router } from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { authenticate } from '../middleware/auth';
import { validateRequest } from '../middleware/validation';
import { uploadFile, deleteFile, getDisplayUrl, getDisplayUrls, getCaptureFilePath, getOriginalFilePath } from '../lib/storage';
import { ApiError, isValidUuid } from '../lib/errors';
import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import { signImage, isC2PAEnabled } from '../services/c2pa';
import { verifyAssertion } from '../services/appAttest';
import { uniqueThreeWordCode } from '../lib/hashWordMapper';
import { blockchainService } from '../services/blockchain';
import { computePerceptualHash } from '../services/imageFingerprint';
import { deriveTrustTierFromSignals, toPublicTrustTier } from '../lib/trustTier';

export const capturesRouter = Router();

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
  media_type: z.string().max(32).optional(),
  duration: z.coerce.number().nonnegative().optional(),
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

const ISO_BMFF_IMAGE_BRANDS = new Set([
  'avif',
  'avis',
  'heic',
  'heix',
  'hevc',
  'hevx',
  'mif1',
  'msf1',
]);

const ISO_BMFF_VIDEO_BRANDS = new Set([
  '3g2a',
  '3g2b',
  '3g2c',
  '3g2d',
  '3g2e',
  '3g2f',
  '3g2m',
  '3gp4',
  '3gp5',
  '3gp6',
  '3gp7',
  'F4V ',
  'M4V ',
  'M4VH',
  'MSNV',
  'avc1',
  'dash',
  'hev1',
  'hvc1',
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'iso7',
  'iso8',
  'iso9',
  'mp41',
  'mp42',
  'mp71',
  'qt  ',
]);

function isPrintableAscii(value: string): boolean {
  return value.length === 4 && /^[\x20-\x7E]{4}$/.test(value);
}

function isLikelyIsoBmffVideoBrand(brand: string): boolean {
  if (!isPrintableAscii(brand) || ISO_BMFF_IMAGE_BRANDS.has(brand)) {
    return false;
  }
  if (ISO_BMFF_VIDEO_BRANDS.has(brand)) {
    return true;
  }
  return /^(iso[2-9]|mp4.|mp7.|3gp\d|3g2.|qt  )$/.test(brand);
}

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
    const scanLimit = Math.min(buffer.length, 4096);
    for (let offset = 0; offset + 8 <= scanLimit; ) {
      const boxSize = buffer.readUInt32BE(offset);
      const boxType = buffer.toString('ascii', offset + 4, offset + 8);

      if (boxType === 'ftyp') {
        if (offset + 16 > buffer.length) return false;
        const brands: string[] = [];
        const majorBrand = buffer.toString('ascii', offset + 8, offset + 12);
        brands.push(majorBrand);

        const computedBoxEnd = boxSize >= 16 ? Math.min(buffer.length, offset + boxSize) : Math.min(buffer.length, offset + 64);
        for (let cursor = offset + 16; cursor + 4 <= computedBoxEnd; cursor += 4) {
          brands.push(buffer.toString('ascii', cursor, cursor + 4));
        }

        if (brands.some((brand) => ISO_BMFF_IMAGE_BRANDS.has(brand))) {
          return false;
        }
        return brands.some((brand) => isLikelyIsoBmffVideoBrand(brand));
      }

      if (['moov', 'mdat'].includes(boxType)) return true;

      if (boxSize === 1) {
        if (offset + 16 > buffer.length) return false;
        const largeSize = Number(buffer.readBigUInt64BE(offset + 8));
        if (!Number.isFinite(largeSize) || largeSize < 16) {
          offset += 4;
          continue;
        }
        offset += largeSize;
        continue;
      }

      if (boxSize >= 8) {
        offset += boxSize;
        continue;
      }

      offset += 4;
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
  perceptualHash?: string | null;
  blockchainEnabled?: boolean;
  blockchainStatus?: string;
  blockchainTxHash?: string | null;
  blockchainNetwork?: string | null;
}

async function formatCapture(capture: CaptureRecord, displayUrl?: string) {
  const formatted: Record<string, unknown> = {
    id: capture.id,
    user_id: capture.userId,
    file_url: displayUrl ?? await getDisplayUrl(capture.filePath),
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
    perceptual_hash: capture.perceptualHash || null,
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
    }
    
    // Calculate SHA-256 hash of the file
    const serverHash = crypto
      .createHash('sha256')
      .update(req.file.buffer)
      .digest('hex');

    // Compute perceptual hash (visual fingerprint for reverse image lookup).
    // Skipped for private captures in future — pHash is partially reversible.
    const perceptualHash = !isVideo
      ? await computePerceptualHash(req.file.buffer, req.file.mimetype)
      : null;
    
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

    // Look up device once for both signature verification and App Attest
    const deviceRecord = (clientDeviceId)
      ? await prisma.device.findFirst({
          where: { userId, deviceId: clientDeviceId },
          select: { id: true, publicKey: true, attested: true, attestPublicKey: true, attestCounter: true },
        })
      : null;

    // Check 2: Signature verification (ECDSA P-256 preferred, HMAC-SHA256 legacy fallback)
    let signatureValid = false;
    if (clientSignature && clientDeviceId && signedMetadataRaw) {
      if (deviceRecord?.publicKey) {
        try {
          const isEcdsa = signatureAlgorithm === 'ECDSA-P256';
          const keyBuffer = Buffer.from(deviceRecord.publicKey, 'base64');
          const sigBuffer = Buffer.from(clientSignature, 'base64');
          const metadataBuffer = Buffer.from(signedMetadataRaw, 'utf8');

          if (isEcdsa) {
            // ECDSA P-256 verification using the device's DER-encoded public key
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
          } else {
            // Legacy HMAC-SHA256 fallback for existing devices
            const hmac = crypto.createHmac('sha256', keyBuffer);
            hmac.update(signedMetadataRaw);
            const expectedSig = hmac.digest();
            if (expectedSig.length === sigBuffer.length) {
              signatureValid = crypto.timingSafeEqual(sigBuffer, expectedSig);
            }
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

      const checkName = signatureAlgorithm === 'ECDSA-P256' ? 'ecdsa_signature' : 'hmac_signature';
      checks.push({
        name: checkName,
        passed: signatureValid,
        detail: signatureValid
          ? `${signatureAlgorithm} signature verified`
          : (deviceRecord?.publicKey ? 'Signature mismatch' : 'No signing key registered for device'),
      });
    } else {
      checks.push({ name: 'device_signature', passed: false, detail: 'No signature provided by client' });
    }

    // Check 3: App Attest assertion (proves request came from genuine app on real device)
    let attestAssertionValid = false;
    if (config.appAttest.enabled && appAttestAssertion && clientDeviceId) {
      if (deviceRecord?.attested && deviceRecord.attestPublicKey) {
        try {
          const clientData = Buffer.from(req.body.metadata || '', 'utf8');
          const result = verifyAssertion(
            appAttestAssertion,
            clientData,
            deviceRecord.attestPublicKey,
            config.appAttest.appId,
            deviceRecord.attestCounter,
          );
          attestAssertionValid = result.valid;
          if (result.valid) {
            await prisma.device.update({
              where: { id: deviceRecord.id },
              data: { attestCounter: result.newCounter },
            });
          }
        } catch {
          attestAssertionValid = false;
        }
      }

      checks.push({
        name: 'app_attest',
        passed: attestAssertionValid,
        detail: attestAssertionValid
          ? 'App Attest assertion verified — request from genuine device'
          : 'App Attest assertion failed or device not attested',
      });
    } else if (config.appAttest.enabled) {
      checks.push({
        name: 'app_attest',
        passed: false,
        detail: 'No App Attest assertion provided',
      });
    }

    // Determine verification status:
    //  VERIFIED — file hash matches AND device signature is cryptographically valid
    //             (the ECDSA-signed imageHash binds the device to this exact file)
    //  PENDING  — file hash matches but no valid device signature (device not registered,
    //             or signature missing); awaits further trust signals (e.g. C2PA)
    //  FAILED   — file was tampered with in transit (client_hash mismatch), OR a signature
    //             was provided but the signed imageHash doesn't match the received file
    const signatureAttempted = !!(clientSignature && clientDeviceId && signedMetadataRaw);
    const hashBindingFailed = signatureAttempted && !signatureValid
      && checks.some((c) => c.name === 'signature_hash_bind' && !c.passed);

    const verified = hashMatch && !hashBindingFailed;
    const verificationStatus = !hashMatch || hashBindingFailed
      ? 'FAILED'
      : (signatureValid ? 'VERIFIED' : 'PENDING');
    const trustTier = deriveTrustTierFromSignals({
      verificationStatus,
      hasValidSignature: signatureValid,
      hasValidAttestation: attestAssertionValid,
    });
    const storedSignature = clientSignature || 'none';
    
    // Determine file extension from MIME type
    const fileExtension = isVideo ? 'mov' : 'jpg';

    // C2PA Content Credentials (images only)
    let c2paEnabled = false;
    let c2paManifestHash: string | null = null;
    let c2paClaimGenerator: string | null = null;
    let c2paTimestamp: Date | null = null;
    let c2paCertIssuer: string | null = null;
    let c2paWarning: string | null = null;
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
        c2paWarning = 'C2PA credential embedding failed; capture is verified but lacks portable provenance';
      }
    }

    // Upload to Supabase Storage (only after hash verification passes)
    const filePath = getCaptureFilePath(userId, captureId, fileExtension);
    await uploadFile(uploadBuffer, filePath, req.file.mimetype);

    // When C2PA signing modified the file, also store the original so that
    // journalists can download a file whose SHA-256 matches the published hash.
    if (c2paEnabled && uploadBuffer !== req.file.buffer) {
      const originalPath = getOriginalFilePath(filePath);
      await uploadFile(req.file.buffer, originalPath, req.file.mimetype);
    }
    
    // Generate a collision-resistant three-word code
    const wordCode = await uniqueThreeWordCode(serverHash, async (code) => {
      const existing = await prisma.capture.findFirst({ where: { wordCode: code }, select: { id: true } });
      return existing !== null;
    });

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
        wordCode,
        perceptualHash,
        c2paEnabled,
        c2paManifestHash,
        c2paClaimGenerator,
        c2paTimestamp,
        c2paCertIssuer,
        blockchainEnabled: config.blockchain.enabled && verified,
        blockchainStatus: config.blockchain.enabled && verified
          ? (config.blockchain.batchEnabled ? 'PENDING' : 'SUBMITTED')
          : 'DISABLED',
      },
    });

    // Blockchain on-chain registration (immediate mode, non-blocking for batch mode)
    if (config.blockchain.enabled && verified && !config.blockchain.batchEnabled) {
      try {
        const bcResult = await blockchainService.registerCapture({
          contentHash: serverHash,
          c2paManifestHash: c2paManifestHash || undefined,
          capturedAt,
          verified: true,
          captureId,
          devicePlatform: 'ios',
        });

        await prisma.capture.update({
          where: { id: captureId },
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

        Object.assign(capture, bcResult.success
          ? {
              blockchainStatus: 'CONFIRMED',
              blockchainTxHash: bcResult.transactionHash,
              blockchainNetwork: config.blockchain.network,
            }
          : { blockchainStatus: 'FAILED' });
      } catch (bcError) {
        console.warn('Blockchain registration failed:', bcError);
        await prisma.capture.update({
          where: { id: captureId },
          data: { blockchainStatus: 'FAILED' },
        });
        Object.assign(capture, { blockchainStatus: 'FAILED' });
      }
    }

    // Write all verification checks to the audit log in a single batch
    const logEntries: Prisma.VerificationLogCreateManyInput[] =
      checks.map((check) => ({
        captureId,
        checkName: check.name,
        passed: check.passed,
        details: { detail: check.detail },
      }));

    if (!isVideo) {
      logEntries.push({
        captureId,
        checkName: 'c2pa_signing',
        passed: c2paEnabled,
        details: c2paEnabled
          ? { claimGenerator: c2paClaimGenerator, certIssuer: c2paCertIssuer }
          : { note: isC2PAEnabled() ? 'C2PA signing failed' : 'C2PA not configured' },
      });
    }

    await prisma.verificationLog.createMany({ data: logEntries });
    
    if (config.nodeEnv === 'development') {
      console.log(`Capture saved: ${capture.id} (${Date.now() - startTime}ms)`);
    }
    
    if (c2paEnabled) {
      checks.push({ name: 'c2pa_signed', passed: true });
    }

    res.status(201).json({
      capture: await formatCapture(capture as CaptureRecord),
      verification_result: {
        passed: verified,
        checks: checks.map((c) => ({ name: c.name, passed: c.passed })),
      },
      trust: toPublicTrustTier(trustTier),
      c2pa: c2paEnabled ? {
        enabled: true,
        claim_generator: c2paClaimGenerator,
        cert_issuer: c2paCertIssuer,
        signed_at: c2paTimestamp?.toISOString(),
      } : {
        enabled: false,
        ...(c2paWarning && { warning: c2paWarning }),
      },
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
capturesRouter.get('/', validateRequest(captureListQuerySchema), async (req, res, next) => {
  try {
    const { page, limit } = req.query as unknown as { page: number; limit: number };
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
      include: { device: true },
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
