import { Router } from 'express';
import type { Request, Response } from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { getDisplayUrl, getSignedUrl, getOriginalFilePath, fileExists } from '../lib/storage';
import { sharedStyles, renderNav, renderFooter, escapeHtml, formatFileSize, formatDate, reportStyles, renderReportWidget } from '../lib/htmlShared';
import { escapeMarkdown, sendMarkdown } from '../lib/markdownResponses';
import { isValidUuid } from '../lib/errors';
import { blockchainService } from '../services/blockchain';
import { deriveTrustTierFromChecks, toPublicTrustTier } from '../lib/trustTier';
import { getBrowserDisplayDerivativePath, getFileExtensionForMimeType, isHeifLikeMimeType } from '../lib/media';
import { deriveFailureReasonFromChecks } from '../lib/verificationFailure';
import { getOrCreateHeifBrowserDisplayDerivativePath } from '../services/browserDisplayDerivative';
import { renderPostHogAnalytics } from '../lib/analytics';

// ==================== HTML Verification Page ====================
// Mounted at /verify/:id (app-level, serves HTML)

export const verifyPageRouter = Router();

// ==================== Download Original File ====================
// Mounted at /download/:id (app-level, rate-limited, no auth required)
// Uses signed URL redirect to avoid loading files into server memory.

export const downloadRouter = Router();

const verifyMediaPlaceholderSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900" role="img" aria-labelledby="title desc">
  <title id="title">Media unavailable</title>
  <desc id="desc">Verification metadata is available, but the local development media asset could not be loaded.</desc>
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0a0a0a"/>
      <stop offset="100%" stop-color="#171717"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="900" fill="url(#bg)"/>
  <rect x="120" y="120" width="960" height="660" rx="32" fill="#111827" stroke="#374151" stroke-width="4"/>
  <circle cx="600" cy="345" r="68" fill="#1f2937" stroke="#4b5563" stroke-width="4"/>
  <path d="M600 300 L645 390 H555 Z" fill="#9ca3af"/>
  <text x="600" y="500" fill="#f9fafb" font-family="Arial, Helvetica, sans-serif" font-size="42" font-weight="700" text-anchor="middle">Media unavailable in local dev</text>
  <text x="600" y="552" fill="#9ca3af" font-family="Arial, Helvetica, sans-serif" font-size="24" text-anchor="middle">Verification metadata loaded, but the storage object was not found.</text>
</svg>`;

function loadProofWatermarkIconPath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), '../ios/ProveIT IOS/ProveIT IOS/Assets.xcassets/AppIconImage.imageset/AppIcon.png'),
    path.resolve(process.cwd(), 'ios/ProveIT IOS/ProveIT IOS/Assets.xcassets/AppIconImage.imageset/AppIcon.png'),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  return null;
}

const proofWatermarkIconPath = loadProofWatermarkIconPath();
const PUBLIC_ON_CHAIN_VERIFY_TIMEOUT_MS = 750;
const VERIFY_MEDIA_METADATA_CACHE_TTL_MS = 30 * 1000;
const VERIFY_DISPLAY_URL_CACHE_TTL_MS = 60 * 60 * 1000;

type VerifyMediaMetadata = {
  filePath: string;
  mimeType: string;
  hiddenAt: Date | null;
  suspendedAt: Date | null;
};

const verifyMediaMetadataCache = new Map<string, { expiresAt: number; metadata: VerifyMediaMetadata }>();
const verifyDisplayUrlCache = new Map<string, { expiresAt: number; url: string }>();
const verifyDisplayUrlInFlight = new Map<string, Promise<string>>();

async function getCachedVerifyDisplayUrl(filePath: string): Promise<string> {
  const now = Date.now();
  const cached = verifyDisplayUrlCache.get(filePath);
  if (cached && cached.expiresAt > now) return cached.url;

  const inFlight = verifyDisplayUrlInFlight.get(filePath);
  if (inFlight) return inFlight;

  const urlPromise = (async () => {
    const url = await getDisplayUrl(filePath);
    verifyDisplayUrlCache.set(filePath, {
      url,
      expiresAt: Date.now() + VERIFY_DISPLAY_URL_CACHE_TTL_MS,
    });
    return url;
  })();

  verifyDisplayUrlInFlight.set(filePath, urlPromise);
  try {
    return await urlPromise;
  } finally {
    verifyDisplayUrlInFlight.delete(filePath);
  }
}

function rememberVerifyMediaMetadata(captureId: string, metadata: VerifyMediaMetadata): void {
  verifyMediaMetadataCache.set(captureId, {
    metadata,
    expiresAt: Date.now() + VERIFY_MEDIA_METADATA_CACHE_TTL_MS,
  });
}

async function getVerifyMediaMetadata(captureId: string): Promise<VerifyMediaMetadata | null> {
  const cached = verifyMediaMetadataCache.get(captureId);
  if (cached && cached.expiresAt > Date.now()) return cached.metadata;
  verifyMediaMetadataCache.delete(captureId);

  const capture = await prisma.capture.findUnique({
    where: { id: captureId },
    select: {
      filePath: true,
      mimeType: true,
      hiddenAt: true,
      profile: {
        select: {
          suspendedAt: true,
        },
      },
    },
  });

  if (!capture) return null;

  const metadata = {
    filePath: capture.filePath,
    mimeType: capture.mimeType,
    hiddenAt: capture.hiddenAt,
    suspendedAt: capture.profile?.suspendedAt ?? null,
  };
  rememberVerifyMediaMetadata(captureId, metadata);
  return metadata;
}

export function clearVerifyPerformanceCachesForTest(): void {
  verifyMediaMetadataCache.clear();
  verifyDisplayUrlCache.clear();
  verifyDisplayUrlInFlight.clear();
}

function isMissingStorageObjectError(error: unknown): boolean {
  return error instanceof Error
    && error.message.includes('Failed to create display URL:')
    && error.message.includes('Object not found');
}

function buildMissingMediaUrl(req: Request): string {
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  return new URL('/verify/_/missing-media', baseUrl).toString();
}

function buildVerifyMediaPath(captureId: string): string {
  return `/verify/${captureId}/media`;
}

async function resolveVerifyMedia(
  req: Request,
  filePath: string,
): Promise<{ fileUrl: string; mediaAvailable: boolean }> {
  try {
    return {
      fileUrl: await getCachedVerifyDisplayUrl(filePath),
      mediaAvailable: true,
    };
  } catch (error) {
    if (config.nodeEnv === 'development' && isMissingStorageObjectError(error)) {
      return {
        fileUrl: buildMissingMediaUrl(req),
        mediaAvailable: false,
      };
    }

    throw error;
  }
}

async function resolveHeifBrowserDisplayMedia(
  req: Request,
  filePath: string,
  mimeType: string,
): Promise<{ fileUrl: string; mediaAvailable: boolean }> {
  const derivativePath = getBrowserDisplayDerivativePath(filePath);

  try {
    return {
      fileUrl: await getCachedVerifyDisplayUrl(derivativePath),
      mediaAvailable: true,
    };
  } catch (error) {
    if (!isMissingStorageObjectError(error)) throw error;
  }

  const createdDerivativePath = await getOrCreateHeifBrowserDisplayDerivativePath(filePath, mimeType);
  if (!createdDerivativePath) {
    throw new Error(`Unable to create browser display derivative for ${filePath}`);
  }

  return resolveVerifyMedia(req, createdDerivativePath);
}

downloadRouter.get('/:id', async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).send('Invalid capture ID');
    return;
  }

  try {
    const capture = await prisma.capture.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        filePath: true,
        mimeType: true,
        fileHash: true,
        wordCode: true,
        wordCodeVersion: true,
        verified: true,
        verificationStatus: true,
        hiddenAt: true,
      },
    });

    if (!capture) {
      res.status(404).send('Capture not found');
      return;
    }

    if (capture.hiddenAt) {
      res.status(410).send('This content has been removed');
      return;
    }

    if (capture.verificationStatus !== 'VERIFIED') {
      res.status(403).send('Only verified captures can be downloaded');
      return;
    }

    const ext = getFileExtensionForMimeType(
      capture.mimeType,
      capture.mimeType.startsWith('video/') ? 'mov' : 'jpg',
    );
    const filename = `ProveIT-${capture.wordCode.replace(/\u00B7/g, '-')}.${ext}`;

    // Prefer the original (pre-C2PA) file so the SHA-256 hash matches.
    // Falls back to the signed version for older captures or when C2PA wasn't applied.
    const originalPath = getOriginalFilePath(capture.filePath);
    const hasOriginal = await fileExists(originalPath);
    const downloadPath = hasOriginal ? originalPath : capture.filePath;

    const signedUrl = await getSignedUrl(downloadPath, 300, {
      download: filename,
    });

    res.redirect(302, signedUrl);
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).send('Failed to generate download link');
  }
});

verifyPageRouter.get('/:id/media', async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(404).send('Not found');
    return;
  }

  try {
    const capture = await getVerifyMediaMetadata(req.params.id);

    if (!capture) {
      res.status(404).send('Not found');
      return;
    }

    if (capture.hiddenAt || capture.suspendedAt) {
      res.status(410).send('This content has been removed');
      return;
    }

    const resolvedMedia = isHeifLikeMimeType(capture.mimeType)
      ? await resolveHeifBrowserDisplayMedia(req, capture.filePath, capture.mimeType)
      : await resolveVerifyMedia(req, capture.filePath);

    res.setHeader('Cache-Control', 'private, max-age=300');
    res.redirect(302, resolvedMedia.fileUrl);
  } catch (error) {
    if (config.nodeEnv === 'development' && error instanceof Error && error.message.includes('Object not found')) {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-store');
      res.send(verifyMediaPlaceholderSvg);
      return;
    }
    console.error('Verify media error:', error);
    res.status(500).send('Failed to load media');
  }
});

verifyPageRouter.get('/_/watermark-icon.png', (_req, res) => {
  if (!proofWatermarkIconPath) {
    res.status(404).send('Not found');
    return;
  }

  res.sendFile(proofWatermarkIconPath);
});

verifyPageRouter.get('/_/missing-media', (_req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store');
  res.send(verifyMediaPlaceholderSvg);
});

verifyPageRouter.get('/:id.md', async (req, res) => {
  await handleVerifyPageRequest(req, res, 'markdown');
});

verifyPageRouter.get('/:id', async (req, res) => {
  await handleVerifyPageRequest(req, res, 'html');
});

async function handleVerifyPageRequest(
  req: Request,
  res: Response,
  format: 'html' | 'markdown',
): Promise<void> {
  const captureId = req.params.id;

  if (!isValidUuid(captureId)) {
    res.status(404).send(renderNotFoundPage(res.locals.cspNonce));
    return;
  }

  try {
    const capture = await prisma.capture.findUnique({
      where: { id: captureId },
      select: {
        id: true,
        fileHash: true,
        wordCode: true,
        wordCodeVersion: true,
        filePath: true,
        fileSize: true,
        mimeType: true,
        capturedAt: true,
        uploadedAt: true,
        verified: true,
        verificationStatus: true,
        showAttribution: true,
        hiddenAt: true,
        latitude: true,
        longitude: true,
        depthCapability: true,
        screenDetected: true,
        moireScore: true,
        moireDetected: true,
        c2paEnabled: true,
        c2paManifestHash: true,
        c2paClaimGenerator: true,
        c2paCertIssuer: true,
        c2paTimestamp: true,
        c2paIngredients: true,
        blockchainStatus: true,
        blockchainTxHash: true,
        blockchainBlockNum: true,
        blockchainNetwork: true,
        blockchainTimestamp: true,
        profile: {
          select: {
            username: true,
            displayName: true,
            suspendedAt: true,
          },
        },
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 10,
          select: {
            checkName: true,
            passed: true,
            checkedAt: true,
          },
        },
      },
    });

    if (!capture) {
      res.status(404).send(renderNotFoundPage(res.locals.cspNonce));
      return;
    }

    if (capture.hiddenAt || capture.profile?.suspendedAt) {
      res.status(410).send(renderRemovedPage(res.locals.cspNonce));
      return;
    }

    rememberVerifyMediaMetadata(capture.id, {
      filePath: capture.filePath,
      mimeType: capture.mimeType,
      hiddenAt: capture.hiddenAt,
      suspendedAt: capture.profile?.suspendedAt ?? null,
    });

    const isVideo = capture.mimeType.startsWith('video/');
    const isVerified = capture.verificationStatus === 'VERIFIED';
    const capturedBy = capture.showAttribution && capture.profile
      ? (capture.profile.username || capture.profile.displayName || undefined)
      : undefined;
    const authorUsername = capture.showAttribution && capture.profile
      ? (capture.profile.username || undefined)
      : undefined;

    const blockchainNetwork = capture.blockchainNetwork || config.blockchain.network;
    const explorerBaseUrl = blockchainNetwork === 'base-mainnet'
      ? 'https://basescan.org'
      : 'https://sepolia.basescan.org';

    const pageData: VerificationPageData = {
      id: capture.id,
      wordCode: capture.wordCode,
      wordCodeVersion: capture.wordCodeVersion,
      fileHash: capture.fileHash,
      fileUrl: buildVerifyMediaPath(capture.id),
      mediaAvailable: true,
      fileSize: capture.fileSize,
      isVideo,
      isVerified,
      verificationStatus: capture.verificationStatus,
      capturedAt: capture.capturedAt,
      uploadedAt: capture.uploadedAt,
      latitude: capture.latitude,
      longitude: capture.longitude,
      capturedBy,
      authorUsername,
      depthCapability: capture.depthCapability || undefined,
      screenDetected: capture.screenDetected ?? undefined,
      moireScore: capture.moireScore ?? undefined,
      moireDetected: capture.moireDetected ?? undefined,
      checks: capture.verificationLog,
      c2pa: capture.c2paEnabled ? {
        enabled: true,
        claimGenerator: capture.c2paClaimGenerator || undefined,
        certIssuer: capture.c2paCertIssuer || undefined,
        timestamp: capture.c2paTimestamp || undefined,
      } : undefined,
      blockchain: capture.blockchainStatus === 'CONFIRMED' && capture.blockchainTxHash ? {
        txHash: capture.blockchainTxHash,
        blockNumber: capture.blockchainBlockNum || undefined,
        network: blockchainNetwork,
        explorerUrl: `${explorerBaseUrl}/tx/${capture.blockchainTxHash}`,
        timestamp: capture.blockchainTimestamp || undefined,
      } : capture.blockchainStatus === 'PENDING' || capture.blockchainStatus === 'SUBMITTED' ? {
        status: 'pending',
        network: blockchainNetwork,
      } : undefined,
      cspNonce: res.locals.cspNonce,
    };

    if (format === 'markdown') {
      sendMarkdown(res, renderVerificationMarkdown(pageData));
      return;
    }

    res.send(renderVerificationPage(pageData));
  } catch (error) {
    console.error('Verify page error:', error);
    res.status(500).send(renderErrorPage(res.locals.cspNonce));
  }
}

// ==================== JSON Verification API ====================
// Mounted at /api/v1/verify/:id

export const verifyApiRouter = Router();

verifyApiRouter.get('/:id', async (req, res, next) => {
  if (!isValidUuid(req.params.id)) {
    res.status(400).json({ error: 'Invalid capture ID' });
    return;
  }

  try {
    const capture = await prisma.capture.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        fileHash: true,
        wordCode: true,
        wordCodeVersion: true,
        filePath: true,
        fileSize: true,
        mimeType: true,
        capturedAt: true,
        uploadedAt: true,
        verified: true,
        verificationStatus: true,
        showAttribution: true,
        hiddenAt: true,
        latitude: true,
        longitude: true,
        depthCapability: true,
        screenDetected: true,
        moireScore: true,
        moireDetected: true,
        c2paEnabled: true,
        c2paManifestHash: true,
        c2paClaimGenerator: true,
        c2paCertIssuer: true,
        c2paTimestamp: true,
        c2paIngredients: true,
        blockchainStatus: true,
        blockchainTxHash: true,
        blockchainBlockNum: true,
        blockchainNetwork: true,
        blockchainTimestamp: true,
        profile: {
          select: {
            suspendedAt: true,
            username: true,
            displayName: true,
          },
        },
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 10,
          select: {
            checkName: true,
            passed: true,
            checkedAt: true,
          },
        },
      },
    });

    if (!capture) {
      res.status(404).json({ error: 'Capture not found' });
      return;
    }

    if (capture.hiddenAt || capture.profile?.suspendedAt) {
      res.status(410).json({ error: 'This content has been removed' });
      return;
    }

    const trustTier = deriveTrustTierFromChecks(capture.verificationStatus, capture.verificationLog);
    const failureReason = deriveFailureReasonFromChecks(capture.verificationLog);
    const capturedBy = capture.showAttribution && capture.profile
      ? (capture.profile.username || capture.profile.displayName || null)
      : null;
    const authorUsername = capture.showAttribution && capture.profile?.username
      ? capture.profile.username
      : null;

    // Reduce GPS precision on public endpoint (~1km, 2 decimal places)
    const lat = capture.latitude !== null ? Math.round(capture.latitude * 100) / 100 : null;
    const lng = capture.longitude !== null ? Math.round(capture.longitude * 100) / 100 : null;

    const bcNetwork = capture.blockchainNetwork || config.blockchain.network;
    const bcExplorerBase = bcNetwork === 'base-mainnet'
      ? 'https://basescan.org'
      : 'https://sepolia.basescan.org';

    const [{ fileUrl, mediaAvailable }, onChainVerified] = await Promise.all([
      resolveVerifyMedia(req, capture.filePath),
      resolvePublicOnChainVerification(capture.fileHash, capture.id, capture.blockchainStatus),
    ]);

    res.json({
      id: capture.id,
      word_code: capture.wordCode,
      word_code_version: capture.wordCodeVersion,
      file_hash: capture.fileHash,
      file_url: fileUrl,
      media_available: mediaAvailable,
      file_size: capture.fileSize,
      mime_type: capture.mimeType,
      is_video: capture.mimeType.startsWith('video/'),
      verified: capture.verificationStatus === 'VERIFIED',
      verification_status: capture.verificationStatus.toLowerCase(),
      failure_reason: failureReason,
      captured_at: capture.capturedAt.toISOString(),
      uploaded_at: capture.uploadedAt.toISOString(),
      captured_by: capturedBy,
      author_username: authorUsername,
      latitude: lat,
      longitude: lng,
      depth_capability: capture.depthCapability ?? null,
      screen_detected: capture.screenDetected ?? null,
      moire_score: capture.moireScore ?? null,
      moire_detected: capture.moireDetected ?? null,
      c2pa: capture.c2paEnabled ? {
        enabled: true,
        claim_generator: capture.c2paClaimGenerator,
        manifest_hash: capture.c2paManifestHash,
        cert_issuer: capture.c2paCertIssuer,
        signed_at: capture.c2paTimestamp?.toISOString() || null,
        ingredients: capture.c2paIngredients,
      } : { enabled: false },
      blockchain: {
        status: capture.blockchainStatus.toLowerCase(),
        tx_hash: capture.blockchainTxHash || null,
        block_number: capture.blockchainBlockNum || null,
        network: bcNetwork,
        explorer_url: capture.blockchainTxHash ? `${bcExplorerBase}/tx/${capture.blockchainTxHash}` : null,
        registered_at: capture.blockchainTimestamp?.toISOString() || null,
        on_chain_verified: onChainVerified,
      },
      verification_checks: capture.verificationLog.map((log) => ({
        check: log.checkName,
        passed: log.passed,
        checked_at: log.checkedAt.toISOString(),
      })),
      trust: toPublicTrustTier(trustTier),
    });
  } catch (error) {
    next(error);
  }
});

async function resolvePublicOnChainVerification(
  fileHash: string,
  captureId: string,
  blockchainStatus: string,
): Promise<boolean | null> {
  if (blockchainStatus !== 'CONFIRMED' || !blockchainService.isReadEnabled()) {
    return null;
  }

  try {
    const timedResult = await Promise.race([
      blockchainService.verifyOnChain(fileHash, captureId),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), PUBLIC_ON_CHAIN_VERIFY_TIMEOUT_MS);
      }),
    ]);

    if (!timedResult) return null;
    return timedResult.exists && timedResult.verified;
  } catch {
    return null;
  }
}

// ==================== HTML Renderers ====================

interface VerificationPageData {
  id: string;
  wordCode: string;
  wordCodeVersion: number;
  fileHash: string;
  fileUrl: string;
  mediaAvailable: boolean;
  fileSize: number;
  isVideo: boolean;
  isVerified: boolean;
  verificationStatus: string;
  capturedAt: Date;
  uploadedAt: Date;
  latitude: number | null;
  longitude: number | null;
  capturedBy?: string;
  authorUsername?: string;
  depthCapability?: string;
  screenDetected?: boolean;
  moireScore?: number;
  moireDetected?: boolean;
  checks: { checkName: string; passed: boolean; checkedAt: Date }[];
  c2pa?: {
    enabled: boolean;
    claimGenerator?: string;
    certIssuer?: string;
    timestamp?: Date;
  };
  blockchain?: {
    txHash?: string;
    blockNumber?: number;
    network: string;
    explorerUrl?: string;
    timestamp?: Date;
    status?: string;
  };
  cspNonce?: string;
}

function renderVerificationMarkdown(data: VerificationPageData): string {
  const mediaType = data.isVideo ? 'Video' : 'Photo';
  const statusText = data.isVerified ? 'Verified' : 'Not verified';
  const subtitleText = data.isVerified
    ? `Cryptographically verified ${mediaType.toLowerCase()}`
    : `${mediaType} failed verification checks`;
  const canonicalUrl = `${config.appBaseUrl}/verify/${data.id}`;
  const jsonUrl = `${config.appBaseUrl}/api/v1/verify/${data.id}`;
  const downloadUrl = `${config.appBaseUrl}/download/${data.id}`;
  const lines = [
    `# ProveIT Verification: ${escapeMarkdown(data.wordCode)}`,
    '',
    `Status: ${statusText}`,
    '',
    subtitleText,
    '',
    '## Canonical URLs',
    '',
    `- Public page: ${canonicalUrl}`,
    `- Markdown page: ${canonicalUrl}.md`,
    `- Verification JSON: ${jsonUrl}`,
    ...(data.isVerified ? [`- Original-file download: ${downloadUrl}`] : []),
    '',
    '## Capture',
    '',
    `- ID: ${data.id}`,
    `- Three-word code: ${escapeMarkdown(data.wordCode)}`,
    `- SHA-256: ${data.fileHash}`,
    `- Type: ${mediaType}`,
    `- Size: ${formatFileSize(data.fileSize)}`,
    `- Captured: ${formatDate(data.capturedAt)}`,
    `- Verified: ${formatDate(data.uploadedAt)}`,
    ...(data.capturedBy ? [`- Captured by: ${escapeMarkdown(data.capturedBy)}`] : []),
    ...(data.latitude !== null && data.longitude !== null ? [`- Approximate location: ${data.latitude.toFixed(2)}, ${data.longitude.toFixed(2)}`] : []),
    '',
  ];

  if (data.screenDetected || data.moireDetected) {
    lines.push('## Media Warning', '');
    if (data.screenDetected) {
      lines.push(`- Screen detected: this may be a ${data.isVideo ? 'recording' : 'photo'} of a display.`);
    } else if (data.moireDetected) {
      lines.push(`- Moire pattern detected: this may be a ${data.isVideo ? 'recording' : 'photo'} of a screen.`);
    }
    lines.push('');
  }

  if (data.depthCapability && !data.screenDetected) {
    lines.push('## Scene Analysis', '', `- Natural scene depth: ${escapeMarkdown(data.depthCapability)}`, '');
  }

  if (data.c2pa?.enabled) {
    lines.push(
      '## Content Credentials (C2PA)',
      '',
      `- Signed by: ${escapeMarkdown(data.c2pa.claimGenerator || 'ProveIT')}`,
      `- Certificate: ${escapeMarkdown(data.c2pa.certIssuer || 'Self-signed (dev)')}`,
      ...(data.c2pa.timestamp ? [`- Signed at: ${formatDate(data.c2pa.timestamp)}`] : []),
      '- This media contains an embedded C2PA manifest verifiable by compatible Content Authenticity tools.',
      '',
    );
  }

  if (data.blockchain?.txHash) {
    lines.push(
      '## On-Chain Proof',
      '',
      `- Transaction: ${data.blockchain.txHash}`,
      ...(data.blockchain.explorerUrl ? [`- Explorer: ${data.blockchain.explorerUrl}`] : []),
      ...(data.blockchain.blockNumber ? [`- Block: ${data.blockchain.blockNumber}`] : []),
      `- Network: ${data.blockchain.network === 'base-mainnet' ? 'Base (Mainnet)' : 'Base Sepolia (Testnet)'}`,
      ...(data.blockchain.timestamp ? [`- Registered: ${formatDate(data.blockchain.timestamp)}`] : []),
      '',
    );
  } else if (data.blockchain?.status === 'pending') {
    lines.push('## On-Chain Proof', '', '- Blockchain registration is pending.', `- Network: ${data.blockchain.network}`, '');
  }

  if (data.checks.length > 0) {
    lines.push('## Verification Checks', '');
    data.checks.forEach((check) => {
      lines.push(`- ${escapeMarkdown(check.checkName)}: ${check.passed ? 'passed' : 'failed'} (${formatDate(check.checkedAt)})`);
    });
    lines.push('');
  }

  lines.push(
    '## Interpretation',
    '',
    'ProveIT verification indicates whether the media matches a verified capture record and related integrity checks. It does not prove the truthfulness, accuracy, or broader context of the scene depicted.',
    '',
  );

  return `${lines.join('\n')}\n`;
}

function renderVerificationPage(data: VerificationPageData): string {
  const statusColor = data.isVerified ? 'var(--brand)' : '#ef4444';
  const statusBackground = data.isVerified ? 'var(--brand-soft)' : '#ef444420';
  const statusBorder = data.isVerified ? 'var(--brand-border)' : '#ef444440';
  const statusText = data.isVerified ? 'Verified' : 'Not Verified';
  const statusIcon = data.isVerified ? '&#x2713;' : '&#x2717;';
  const mediaType = data.isVideo ? 'Video' : 'Photo';
  const pageTitle = data.isVerified
    ? `${data.wordCode} — ProveIT Verified`
    : `${data.wordCode} — ProveIT Not Verified`;
  const socialTitle = data.isVerified
    ? `${data.wordCode} — Verified by ProveIT`
    : `${data.wordCode} — Not Verified by ProveIT`;
  const socialDescription = data.isVerified
    ? `This ${mediaType.toLowerCase()} has been cryptographically verified as authentic by ProveIT.`
    : `This ${mediaType.toLowerCase()} did not pass ProveIT verification.`;
  const twitterDescription = data.isVerified
    ? `Cryptographically verified ${mediaType.toLowerCase()}.`
    : `${mediaType} did not pass ProveIT verification.`;
  const subtitleText = data.isVerified
    ? `Cryptographically verified ${mediaType.toLowerCase()}`
    : `${mediaType} failed verification checks`;
  const mediaAltText = data.isVerified ? 'Verified capture' : 'Capture that did not pass verification';
  const proofWatermarkCode = data.wordCode.replace(/·/g, '.');
  const cspNonceAttr = data.cspNonce ? ` nonce="${escapeHtml(data.cspNonce)}"` : '';
  const canonicalUrl = `${config.appBaseUrl}/verify/${data.id}`;
  const verifyAnalyticsProperties = {
    proof_id: data.id,
    path: `/verify/${data.id}`,
    verification_status: data.verificationStatus.toLowerCase(),
    media_type: data.isVideo ? 'video' : 'image',
    source: 'web',
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
  <meta property="og:title" content="${escapeHtml(socialTitle)}" />
  <meta property="og:description" content="${escapeHtml(socialDescription)}" />
  <meta property="og:image" content="${escapeHtml(data.fileUrl)}" />
  <meta property="og:url" content="${canonicalUrl}" />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(socialTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(twitterDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(data.fileUrl)}" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="alternate" type="text/markdown" href="${canonicalUrl}.md" />
  <style>
    ${sharedStyles()}
    .verify-container {
      max-width: 560px;
      width: 100%;
      margin: 0 auto;
      padding: 24px 16px;
    }
    .card {
      background: #171717;
      border-radius: 16px;
      overflow: hidden;
      border: 1px solid #262626;
    }
    .media-container {
      width: 100%;
      background: #000;
      display: flex;
      justify-content: center;
      align-items: center;
    }
    .media-frame {
      position: relative;
      display: inline-block;
      max-width: 100%;
      line-height: 0;
    }
    .media-frame img, .media-frame video {
      display: block;
      max-width: 100%;
      max-height: 400px;
      width: auto;
      height: auto;
      object-fit: contain;
      margin: 0 auto;
    }
    .proof-watermark {
      position: absolute;
      right: var(--wm-offset, 8px);
      bottom: var(--wm-offset, 8px);
      display: inline-flex;
      align-items: center;
      gap: var(--wm-gap, 4px);
      max-width: calc(100% - (var(--wm-offset, 8px) * 2));
      padding: var(--wm-pad-v, 4px) var(--wm-pad-h, 6px);
      border-radius: var(--wm-radius, 8px);
      background: rgba(0, 0, 0, 0.55);
      pointer-events: none;
      z-index: 1;
    }
    .proof-watermark-icon {
      width: var(--wm-icon-size, 18px);
      height: var(--wm-icon-size, 18px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .proof-watermark-icon img,
    .proof-watermark-icon svg {
      width: 100%;
      height: 100%;
      display: block;
      border-radius: calc(var(--wm-icon-size, 18px) * 0.22);
    }
    .proof-watermark-copy {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: var(--wm-line-gap, 1px);
    }
    .proof-watermark-code {
      color: #fff;
      font-size: var(--wm-base-size, 9px);
      font-weight: 700;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      line-height: 1;
      white-space: nowrap;
      word-break: break-word;
    }
    .proof-watermark-url {
      color: #fff;
      font-size: var(--wm-url-size, 7px);
      font-weight: 600;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      line-height: 1;
      white-space: nowrap;
    }
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 14px;
      font-weight: 600;
      background: ${statusBackground};
      color: ${statusColor};
      border: 1px solid ${statusBorder};
    }
    .status-icon { font-size: 16px; font-weight: 700; }
    .info { padding: 20px; }
    .word-code {
      font-size: 22px;
      font-weight: 700;
      color: #fff;
      margin: 12px 0 4px;
      letter-spacing: 0.5px;
    }
    .subtitle {
      font-size: 13px;
      color: #737373;
      margin-bottom: 16px;
    }
    .details {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid #262626;
    }
    .detail-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 13px;
    }
    .detail-label { color: #737373; }
    .detail-value {
      color: #d4d4d4;
      font-weight: 500;
      text-align: right;
      max-width: 60%;
      overflow-wrap: break-word;
    }
    .author-link {
      color: var(--brand);
      font-weight: 600;
      text-decoration: none;
      transition: color 0.15s;
    }
    .author-link:hover { color: var(--brand-hover); text-decoration: underline; }
    .hash-value {
      font-family: 'SF Mono', 'Fira Code', monospace;
      font-size: 11px;
      color: #a3a3a3;
      word-break: break-all;
      background: #0a0a0a;
      padding: 8px 12px;
      border-radius: 8px;
      margin-top: 12px;
      border: 1px solid #262626;
    }
    .blockchain-badge {
      margin-top: 16px;
      padding: 14px;
      background: #0c0f1a;
      border: 1px solid #3b82f630;
      border-radius: 10px;
    }
    .blockchain-header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
    }
    .blockchain-icon { font-size: 16px; }
    .blockchain-title {
      font-size: 13px;
      font-weight: 600;
      color: #3b82f6;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .blockchain-details {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .blockchain-note {
      margin-top: 10px;
      font-size: 11px;
      color: #525252;
      line-height: 1.4;
    }
    .blockchain-link {
      color: #3b82f6;
      text-decoration: none;
      font-weight: 500;
    }
    .blockchain-link:hover { text-decoration: underline; }
    .tx-hash {
      font-family: 'SF Mono', 'Fira Code', monospace;
      font-size: 11px;
      word-break: break-all;
    }
    .blockchain-pending {
      margin-top: 16px;
      padding: 14px;
      background: #1a1708;
      border: 1px solid #eab30830;
      border-radius: 10px;
    }
    .blockchain-pending .blockchain-title { color: #eab308; }
    .c2pa-badge {
      margin-top: 16px;
      padding: 14px;
      background: rgba(247, 186, 36, 0.08);
      border: 1px solid var(--brand-border);
      border-radius: 10px;
    }
    .c2pa-header {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 10px;
    }
    .c2pa-icon { font-size: 16px; }
    .c2pa-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--brand);
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .c2pa-details {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .c2pa-note {
      margin-top: 10px;
      font-size: 11px;
      color: #525252;
      line-height: 1.4;
    }
    .download-section {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid #262626;
    }
    .download-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      padding: 12px 20px;
      background: #171717;
      color: #e5e5e5;
      border: 1px solid #333;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      transition: all 0.2s;
    }
    .download-btn:hover {
      background: #1f1f1f;
      border-color: var(--brand);
      color: var(--brand);
      text-decoration: none;
    }
    .download-icon { font-size: 16px; }
    .download-note {
      margin-top: 8px;
      font-size: 11px;
      color: #525252;
      text-align: center;
      line-height: 1.4;
    }
    .verify-actions {
      margin-top: 16px;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
    .verify-action-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      width: 100%;
      min-height: 42px;
      padding: 10px 12px;
      border: 1px solid #333;
      border-radius: 10px;
      background: #111;
      color: #d4d4d4;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      transition: border-color 0.2s, color 0.2s, background 0.2s;
    }
    .verify-action-btn:hover {
      background: #1f1f1f;
      border-color: var(--brand);
      color: var(--brand);
    }
    .screen-warning {
      margin-top: 16px;
      padding: 14px;
      background: #1a1708;
      border: 1px solid #eab30850;
      border-radius: 10px;
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .screen-warning-icon { font-size: 18px; flex-shrink: 0; margin-top: 1px; }
    .screen-warning-text { font-size: 13px; color: #eab308; line-height: 1.5; }
    .screen-warning-note { font-size: 11px; color: #a3a3a3; margin-top: 4px; }
    .media-unavailable {
      width: min(100%, 720px);
      min-height: 320px;
      padding: 32px 24px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      gap: 12px;
      text-align: center;
      color: #d4d4d4;
      background: linear-gradient(135deg, #0a0a0a, #171717);
    }
    .media-unavailable-title { font-size: 18px; font-weight: 700; color: #fafafa; }
    .media-unavailable-note { font-size: 13px; color: #a3a3a3; line-height: 1.6; max-width: 420px; }
    .depth-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 500;
      background: #262626;
      color: #a3a3a3;
      margin-left: 8px;
    }
    ${reportStyles()}
  </style>
  ${renderPostHogAnalytics(data.cspNonce)}
</head>
<body>
  ${renderNav()}

  <div class="verify-container">
    <div class="card">
      <div class="media-container">
        <div class="media-frame">
          ${data.mediaAvailable
            ? (data.isVideo
              ? `<video controls preload="metadata" playsinline><source src="${escapeHtml(data.fileUrl)}" type="video/quicktime"><source src="${escapeHtml(data.fileUrl)}" type="video/mp4">Your browser does not support video.</video>`
              : `<img src="${escapeHtml(data.fileUrl)}" alt="${escapeHtml(mediaAltText)}" decoding="async" />`)
            : `<div class="media-unavailable">
                <div class="media-unavailable-title">Media unavailable in local development</div>
                <div class="media-unavailable-note">Verification metadata loaded successfully, but the backing storage object could not be found for this local environment.</div>
              </div>`
          }
          ${data.isVerified ? `
          <div class="proof-watermark">
            <span class="proof-watermark-icon" aria-hidden="true">
              ${proofWatermarkIconPath
                ? `<img src="/verify/_/watermark-icon.png" alt="" />`
                : `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <rect width="32" height="32" rx="7" fill="#F7BA24"/>
                    <path d="M11 7.5H23.5" stroke="#050505" stroke-width="2.8" stroke-linecap="round"/>
                    <path d="M9.5 11.3H22.7" stroke="#050505" stroke-width="2.8" stroke-linecap="round"/>
                    <rect x="7.2" y="11.8" width="17.2" height="13.4" rx="2.8" stroke="#050505" stroke-width="2.8"/>
                    <path d="M12.2 18.1L15.1 21L20.6 15.2" stroke="#050505" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>`
              }
            </span>
            <span class="proof-watermark-copy">
              <span class="proof-watermark-code">${escapeHtml(proofWatermarkCode)}</span>
              <span class="proof-watermark-url">proveit-app.com</span>
            </span>
          </div>` : ''}
        </div>
      </div>

      <div class="info">
        <span class="status-badge">
          <span class="status-icon">${statusIcon}</span>
          ${statusText}
        </span>

        <div class="word-code">${escapeHtml(data.wordCode)}</div>
        <div class="subtitle">${escapeHtml(subtitleText)}</div>

        <div class="details">
          ${data.capturedBy ? `
          <div class="detail-row">
            <span class="detail-label">Captured by</span>
            <span class="detail-value">${
              data.authorUsername
                ? `<a href="/author/${escapeHtml(data.authorUsername)}" class="author-link">${escapeHtml(data.capturedBy)}</a>`
                : escapeHtml(data.capturedBy)
            }</span>
          </div>` : ''}
          <div class="detail-row">
            <span class="detail-label">Captured</span>
            <span class="detail-value">${escapeHtml(formatDate(data.capturedAt))}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Verified</span>
            <span class="detail-value">${escapeHtml(formatDate(data.uploadedAt))}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Type</span>
            <span class="detail-value">${mediaType}</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Size</span>
            <span class="detail-value">${formatFileSize(data.fileSize)}</span>
          </div>
          ${data.latitude && data.longitude ? `
          <div class="detail-row">
            <span class="detail-label">Location</span>
            <span class="detail-value">${data.latitude.toFixed(2)}, ${data.longitude.toFixed(2)}</span>
          </div>` : ''}
        </div>

        ${data.screenDetected ? `
        <div class="screen-warning">
          <span class="screen-warning-icon">&#x26A0;</span>
          <div>
            <div class="screen-warning-text">Screen detected &mdash; this may be a ${data.isVideo ? 'recording' : 'photo'} of a display</div>
            <div class="screen-warning-note">${
              data.depthCapability && data.depthCapability !== 'none'
                ? 'Depth analysis indicates a flat surface at uniform distance, consistent with a screen or monitor.'
                : data.moireDetected
                  ? 'Frequency analysis found repeating interference patterns consistent with capturing a display.'
                  : 'Analysis indicates this may have been captured from a screen or monitor.'
            }</div>
          </div>
        </div>` : ''}

        ${data.moireDetected && !data.screenDetected ? `
        <div class="screen-warning">
          <span class="screen-warning-icon">&#x26A0;</span>
          <div>
            <div class="screen-warning-text">Moir&eacute; pattern detected &mdash; this may be a ${data.isVideo ? 'recording' : 'photo'} of a screen</div>
            <div class="screen-warning-note">Frequency analysis found repeating interference patterns consistent with capturing a display.</div>
          </div>
        </div>` : ''}

        ${data.depthCapability && !data.screenDetected ? `
        <div class="detail-row" style="margin-top:8px;">
          <span class="detail-label">Scene depth</span>
          <span class="detail-value"><span class="depth-badge">&#x2705; Natural scene (${escapeHtml(data.depthCapability)})</span></span>
        </div>` : ''}

        <div class="hash-value">
          SHA-256: ${escapeHtml(data.fileHash)}
        </div>

        <div class="verify-actions">
          <button type="button" class="verify-action-btn" id="verifyShareButton">
            <span aria-hidden="true">&#x1F517;</span>
            Share
          </button>
          <button type="button" class="verify-action-btn" id="verifyCopyLinkButton">
            <span aria-hidden="true">&#x2398;</span>
            Copy Link
          </button>
        </div>

        ${data.c2pa?.enabled ? `
        <div class="c2pa-badge">
          <div class="c2pa-header">
            <span class="c2pa-icon">&#x1F6E1;</span>
            <span class="c2pa-title">Content Credentials (C2PA)</span>
          </div>
          <div class="c2pa-details">
            <div class="detail-row">
              <span class="detail-label">Signed by</span>
              <span class="detail-value">${escapeHtml(data.c2pa.claimGenerator || 'ProveIT')}</span>
            </div>
            <div class="detail-row">
              <span class="detail-label">Certificate</span>
              <span class="detail-value">${escapeHtml(data.c2pa.certIssuer || 'Self-signed (dev)')}</span>
            </div>
            ${data.c2pa.timestamp ? `
            <div class="detail-row">
              <span class="detail-label">Signed at</span>
              <span class="detail-value">${escapeHtml(formatDate(data.c2pa.timestamp))}</span>
            </div>` : ''}
          </div>
          <div class="c2pa-note">This ${data.isVideo ? 'video' : 'image'} contains an embedded C2PA manifest verifiable by Adobe Content Authenticity tools.</div>
        </div>` : ''}

        ${data.blockchain?.txHash ? `
        <div class="blockchain-badge">
          <div class="blockchain-header">
            <span class="blockchain-icon">&#x26D3;</span>
            <span class="blockchain-title">On-Chain Proof (Base L2)</span>
          </div>
          <div class="blockchain-details">
            <div class="detail-row">
              <span class="detail-label">Transaction</span>
              <span class="detail-value"><a href="${escapeHtml(data.blockchain.explorerUrl || '')}" target="_blank" rel="noopener" class="blockchain-link tx-hash">${escapeHtml(data.blockchain.txHash.slice(0, 10))}...${escapeHtml(data.blockchain.txHash.slice(-8))}</a></span>
            </div>
            ${data.blockchain.blockNumber ? `
            <div class="detail-row">
              <span class="detail-label">Block</span>
              <span class="detail-value"><a href="${escapeHtml((data.blockchain.explorerUrl || '').replace('/tx/', '/block/')?.replace(data.blockchain.txHash, String(data.blockchain.blockNumber)))}" target="_blank" rel="noopener" class="blockchain-link">#${data.blockchain.blockNumber.toLocaleString()}</a></span>
            </div>` : ''}
            <div class="detail-row">
              <span class="detail-label">Network</span>
              <span class="detail-value">${escapeHtml(data.blockchain.network === 'base-mainnet' ? 'Base (Mainnet)' : 'Base Sepolia (Testnet)')}</span>
            </div>
            ${data.blockchain.timestamp ? `
            <div class="detail-row">
              <span class="detail-label">Registered</span>
              <span class="detail-value">${escapeHtml(formatDate(data.blockchain.timestamp))}</span>
            </div>` : ''}
          </div>
          <div class="blockchain-note">This capture's SHA-256 hash is permanently recorded on the Base blockchain, providing tamper-proof proof of existence.</div>
        </div>` : data.blockchain?.status === 'pending' ? `
        <div class="blockchain-pending">
          <div class="blockchain-header">
            <span class="blockchain-icon">&#x23F3;</span>
            <span class="blockchain-title">Blockchain Registration Pending</span>
          </div>
          <div class="blockchain-note">This capture is queued for on-chain registration. It will be recorded on the Base blockchain shortly.</div>
        </div>` : ''}

        ${data.isVerified ? `
        <div class="download-section">
          <a href="/download/${data.id}" class="download-btn">
            <span class="download-icon">&#x2B07;</span>
            Download Original ${data.isVideo ? 'Video' : 'Photo'}
          </a>
          <div class="download-note">
            Download the original, uncompressed file to independently verify its SHA-256 hash.
          </div>
        </div>` : ''}

      ${renderReportWidget('CAPTURE', data.id, 'Report this content', data.cspNonce)}
      </div>
    </div>
  </div>
  <script${cspNonceAttr}>
    (function () {
      var analyticsProperties = ${JSON.stringify(verifyAnalyticsProperties).replace(/</g, '\\u003c')};
      var canonicalUrl = ${JSON.stringify(canonicalUrl).replace(/</g, '\\u003c')};
      var shareButton = document.getElementById('verifyShareButton');
      var copyLinkButton = document.getElementById('verifyCopyLinkButton');

      function captureVerifyEvent(eventName, extraProperties) {
        if (!window.proveItAnalytics || typeof window.proveItAnalytics.capture !== 'function') return;
        var properties = {};
        Object.keys(analyticsProperties).forEach(function(key) {
          properties[key] = analyticsProperties[key];
        });
        if (extraProperties) {
          Object.keys(extraProperties).forEach(function(key) {
            properties[key] = extraProperties[key];
          });
        }
        window.proveItAnalytics.capture(eventName, properties);
      }

      function bindAnalyticsClick(selector, eventName) {
        Array.prototype.slice.call(document.querySelectorAll(selector)).forEach(function(element) {
          element.addEventListener('click', function() {
            captureVerifyEvent(eventName);
          });
        });
      }

      captureVerifyEvent('verify_page_viewed');
      captureVerifyEvent('verify_result_loaded');

      if (shareButton) {
        shareButton.addEventListener('click', function() {
          captureVerifyEvent('verify_share_clicked');
          if (navigator.share) {
            navigator.share({
              title: ${JSON.stringify(socialTitle).replace(/</g, '\\u003c')},
              text: ${JSON.stringify(twitterDescription).replace(/</g, '\\u003c')},
              url: canonicalUrl
            }).catch(function(error) {
              if (!error || error.name !== 'AbortError') {
                copyCanonicalLink();
              }
            });
            return;
          }
          copyCanonicalLink();
        });
      }

      function copyCanonicalLink() {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
          window.prompt('Copy verification link', canonicalUrl);
          return;
        }
        navigator.clipboard.writeText(canonicalUrl).then(function() {
          if (copyLinkButton) copyLinkButton.textContent = 'Copied';
          window.setTimeout(function() {
            if (copyLinkButton) copyLinkButton.innerHTML = '<span aria-hidden="true">&#x2398;</span> Copy Link';
          }, 1600);
        }).catch(function() {
          window.prompt('Copy verification link', canonicalUrl);
        });
      }

      if (copyLinkButton) {
        copyLinkButton.addEventListener('click', function() {
          captureVerifyEvent('verify_copy_link_clicked');
          copyCanonicalLink();
        });
      }

      bindAnalyticsClick('[data-verify-app-store]', 'verify_app_store_clicked');
      bindAnalyticsClick('[data-verify-open-source]', 'verify_open_source_clicked');

      const frame = document.querySelector('.media-frame');
      const watermark = document.querySelector('.proof-watermark');
      const media = frame && frame.querySelector('img, video');
      if (!frame || !watermark || !media) return;

      const applyWatermarkSizing = function () {
        const mediaWidth = media.clientWidth || frame.clientWidth || 320;
        const base = mediaWidth * 0.028;
        const offset = mediaWidth * 0.02;
        const radius = 8 * (mediaWidth / 400);

        watermark.style.setProperty('--wm-base-size', base + 'px');
        watermark.style.setProperty('--wm-url-size', (base * 0.75) + 'px');
        watermark.style.setProperty('--wm-pad-h', (base * 0.6) + 'px');
        watermark.style.setProperty('--wm-pad-v', (base * 0.45) + 'px');
        watermark.style.setProperty('--wm-line-gap', (base * 0.15) + 'px');
        watermark.style.setProperty('--wm-icon-size', (base * 2.0) + 'px');
        watermark.style.setProperty('--wm-gap', Math.max(base * 0.4, base * 0.35) + 'px');
        watermark.style.setProperty('--wm-radius', radius + 'px');
        watermark.style.setProperty('--wm-offset', offset + 'px');
      };

      if (media.tagName === 'IMG' && !media.complete) {
        media.addEventListener('load', applyWatermarkSizing, { once: true });
      } else {
        applyWatermarkSizing();
      }

      window.addEventListener('resize', applyWatermarkSizing);
    })();
  </script>
  ${renderFooter()}
</body>
</html>`;
}

function renderNotFoundPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Capture Not Found — ProveIT</title>
  <style>
    ${sharedStyles()}
    .not-found {
      text-align: center;
      padding: 80px 0;
    }
    .not-found-icon { font-size: 48px; margin-bottom: 16px; }
    .not-found h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .not-found p { font-size: 14px; color: #737373; margin-bottom: 24px; }
    .back-link {
      display: inline-block;
      padding: 10px 24px;
      background: var(--brand);
      color: var(--on-brand);
      border-radius: 10px;
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
    }
    .back-link:hover { background: var(--brand-hover); text-decoration: none; }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="not-found">
      <div class="not-found-icon">&#x1F50D;</div>
      <h1>Capture Not Found</h1>
      <p>This verification link is invalid or the capture has been removed.</p>
      <a href="/" class="back-link">Go to Verification Lookup</a>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderErrorPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Error — ProveIT</title>
  <style>
    ${sharedStyles()}
    .error-page {
      text-align: center;
      padding: 80px 0;
    }
    .error-page h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .error-page p { font-size: 14px; color: #737373; margin-bottom: 24px; }
    .back-link {
      display: inline-block;
      padding: 10px 24px;
      background: var(--brand);
      color: var(--on-brand);
      border-radius: 10px;
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
    }
    .back-link:hover { background: var(--brand-hover); text-decoration: none; }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="error-page">
      <h1>Something went wrong</h1>
      <p>Please try again later.</p>
      <a href="/" class="back-link">Go Home</a>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderRemovedPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Content Removed — ProveIT</title>
  <style>
    ${sharedStyles()}
    .removed {
      text-align: center;
      padding: 80px 0;
    }
    .removed-icon { font-size: 48px; margin-bottom: 16px; }
    .removed h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .removed p { font-size: 14px; color: #737373; margin-bottom: 24px; max-width: 400px; margin-left: auto; margin-right: auto; line-height: 1.6; }
    .back-link {
      display: inline-block;
      padding: 10px 24px;
      background: var(--brand);
      color: var(--on-brand);
      border-radius: 10px;
      font-weight: 600;
      font-size: 14px;
      text-decoration: none;
    }
    .back-link:hover { background: var(--brand-hover); text-decoration: none; }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="removed">
      <div class="removed-icon">&#x1F6AB;</div>
      <h1>Content Removed</h1>
      <p>This capture has been removed for violating our community guidelines. If you believe this is an error, please contact support.</p>
      <a href="/" class="back-link">Go to Verification Lookup</a>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}
