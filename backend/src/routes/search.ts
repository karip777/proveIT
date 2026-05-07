import { Router } from 'express';
import multer from 'multer';
import { prisma } from '../lib/prisma';
import { getDisplayUrl } from '../lib/storage';
import {
  computePerceptualHash,
  hammingDistance,
  PHASH_MATCH_THRESHOLD,
} from '../services/imageFingerprint';
import { config } from '../config';
import { authenticate } from '../middleware/auth';
import { deriveTrustTierFromChecks, toPublicTrustTier } from '../lib/trustTier';

export const searchRouter = Router();

function validateImageMagicBytes(buffer: Buffer, mime: string): boolean {
  if (buffer.length < 12) return false;
  if (mime === 'image/jpeg') return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
  if (mime === 'image/png') return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
  if (mime === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'image/heic' || mime === 'image/heif') {
    if (buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
    const brand = buffer.toString('ascii', 8, 12);
    return ['heic', 'heix', 'mif1', 'hevc', 'hevx'].includes(brand);
  }
  return false;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    cb(null, ALLOWED_IMAGE_TYPES.has(file.mimetype));
  },
});

/**
 * POST /api/v1/search/by-image
 *
 * Upload an image to find visually similar verified captures.
 * Uses perceptual hashing — survives compression, screenshots, and resizing.
 * Requires authentication.
 *
 * Returns up to 10 matches sorted by visual similarity.
 */
searchRouter.post('/by-image', authenticate, upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No image file provided' });
      return;
    }

    if (!validateImageMagicBytes(req.file.buffer, req.file.mimetype)) {
      res.status(400).json({ error: 'File content does not match declared type' });
      return;
    }

    const queryHash = await computePerceptualHash(req.file.buffer, req.file.mimetype);
    if (!queryHash) {
      res.status(400).json({ error: 'Could not process this image' });
      return;
    }

    const candidates = await prisma.capture.findMany({
      where: {
        perceptualHash: { not: null },
        hiddenAt: null,
        verificationStatus: 'VERIFIED',
      },
      select: {
        id: true,
        perceptualHash: true,
        fileHash: true,
        wordCode: true,
        wordCodeVersion: true,
        filePath: true,
        mimeType: true,
        capturedAt: true,
        verified: true,
        verificationStatus: true,
        latitude: true,
        longitude: true,
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 10,
          select: {
            checkName: true,
            passed: true,
          },
        },
        profile: {
          select: { suspendedAt: true },
        },
      },
      take: 10000,
    });

    const matches: Array<{
      id: string;
      distance: number;
      word_code: string;
      word_code_version: number;
      file_url: string;
      file_hash: string;
      captured_at: string;
      verified: boolean;
      verification_status: string;
      trust: ReturnType<typeof toPublicTrustTier>;
      verification_url: string;
    }> = [];

    for (const c of candidates) {
      if (c.profile?.suspendedAt) continue;
      const distance = hammingDistance(queryHash, c.perceptualHash!);
      if (distance <= PHASH_MATCH_THRESHOLD) {
        const verified = c.verificationStatus === 'VERIFIED';
        matches.push({
          id: c.id,
          distance,
          word_code: c.wordCode,
          word_code_version: c.wordCodeVersion,
          file_url: await getDisplayUrl(c.filePath),
          file_hash: c.fileHash,
          captured_at: c.capturedAt.toISOString(),
          verified,
          verification_status: c.verificationStatus.toLowerCase(),
          trust: toPublicTrustTier(deriveTrustTierFromChecks(c.verificationStatus, c.verificationLog ?? [])),
          verification_url: `${config.appBaseUrl}/verify/${c.id}`,
        });
      }
    }

    matches.sort((a, b) => a.distance - b.distance);
    const topMatches = matches.slice(0, 10);

    res.json({
      query_hash: queryHash,
      match_count: topMatches.length,
      threshold: PHASH_MATCH_THRESHOLD,
      matches: topMatches,
    });
  } catch (error) {
    next(error);
  }
});
