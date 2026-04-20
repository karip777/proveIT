import { Router } from 'express';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { downloadFile, getDisplayUrl, getSignedUrl, getOriginalFilePath, fileExists } from '../lib/storage';
import { threeWordCode } from '../lib/hashWordMapper';
import { sharedStyles, renderNav, renderFooter, escapeHtml, formatFileSize, formatDate, reportStyles, renderReportWidget } from '../lib/htmlShared';
import { isValidUuid } from '../lib/errors';
import { blockchainService } from '../services/blockchain';
import { deriveTrustTierFromChecks, toPublicTrustTier } from '../lib/trustTier';
import { getFileExtensionForMimeType } from '../lib/media';
import { deriveFailureReasonFromChecks } from '../lib/verificationFailure';

// ==================== HTML Verification Page ====================
// Mounted at /verify/:id (app-level, serves HTML)

export const verifyPageRouter = Router();

// ==================== Download Original File ====================
// Mounted at /download/:id (app-level, rate-limited, no auth required)
// Uses signed URL redirect to avoid loading files into server memory.

export const downloadRouter = Router();
const execFileAsync = promisify(execFile);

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

function isHeifLikeMimeType(mimeType: string): boolean {
  return mimeType === 'image/heic' || mimeType === 'image/heif';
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

    const wordCode = threeWordCode(capture.fileHash);
    const ext = getFileExtensionForMimeType(
      capture.mimeType,
      capture.mimeType.startsWith('video/') ? 'mov' : 'jpg',
    );
    const filename = `ProveIT-${wordCode.replace(/\u00B7/g, '-')}.${ext}`;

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
    const capture = await prisma.capture.findUnique({
      where: { id: req.params.id },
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

    if (!capture) {
      res.status(404).send('Not found');
      return;
    }

    if (capture.hiddenAt || capture.profile?.suspendedAt) {
      res.status(410).send('This content has been removed');
      return;
    }

    if (!isHeifLikeMimeType(capture.mimeType)) {
      res.redirect(302, await getDisplayUrl(capture.filePath));
      return;
    }

    const { buffer } = await downloadFile(capture.filePath);
    const workdir = await mkdtemp(path.join(os.tmpdir(), 'proveit-verify-media-'));
    const sourcePath = path.join(workdir, 'source.heic');
    const outputPath = path.join(workdir, 'render.png');

    try {
      await writeFile(sourcePath, buffer);
      await execFileAsync('sips', ['-s', 'format', 'png', sourcePath, '--out', outputPath]);
      const png = await readFile(outputPath);

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.send(png);
    } finally {
      await rm(workdir, { recursive: true, force: true });
    }
  } catch (error) {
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

verifyPageRouter.get('/:id', async (req, res) => {
  if (!isValidUuid(req.params.id)) {
    res.status(404).send(renderNotFoundPage());
    return;
  }

  try {
    const capture = await prisma.capture.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        fileHash: true,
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
      res.status(404).send(renderNotFoundPage());
      return;
    }

    if (capture.hiddenAt || capture.profile?.suspendedAt) {
      res.status(410).send(renderRemovedPage());
      return;
    }

    const wordCode = threeWordCode(capture.fileHash);
    const fileUrl = isHeifLikeMimeType(capture.mimeType)
      ? `/verify/${capture.id}/media`
      : await getDisplayUrl(capture.filePath);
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

    res.send(renderVerificationPage({
      id: capture.id,
      wordCode,
      fileHash: capture.fileHash,
      fileUrl,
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
    }));
  } catch (error) {
    console.error('Verify page error:', error);
    res.status(500).send(renderErrorPage());
  }
});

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

    const wordCode = threeWordCode(capture.fileHash);
    const fileUrl = await getDisplayUrl(capture.filePath);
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

    // Live on-chain verification (non-blocking — falls back to DB status on RPC error)
    let onChainVerified: boolean | null = null;
    if (capture.blockchainStatus === 'CONFIRMED' && blockchainService.isReadEnabled()) {
      try {
        const onChain = await blockchainService.verifyOnChain(capture.fileHash, capture.id);
        onChainVerified = onChain.exists && onChain.verified;
      } catch {
        // Non-fatal: RPC might be temporarily unreachable
      }
    }

    res.json({
      id: capture.id,
      word_code: wordCode,
      file_hash: capture.fileHash,
      file_url: fileUrl,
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

// ==================== HTML Renderers ====================

interface VerificationPageData {
  id: string;
  wordCode: string;
  fileHash: string;
  fileUrl: string;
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

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(pageTitle)}</title>
  <meta property="og:title" content="${escapeHtml(socialTitle)}" />
  <meta property="og:description" content="${escapeHtml(socialDescription)}" />
  <meta property="og:image" content="${escapeHtml(data.fileUrl)}" />
  <meta property="og:url" content="${config.appBaseUrl}/verify/${data.id}" />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(socialTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(twitterDescription)}" />
  <meta name="twitter:image" content="${escapeHtml(data.fileUrl)}" />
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
</head>
<body>
  ${renderNav()}

  <div class="verify-container">
    <div class="card">
      <div class="media-container">
        <div class="media-frame">
          ${data.isVideo
            ? `<video controls><source src="${escapeHtml(data.fileUrl)}" type="video/quicktime"><source src="${escapeHtml(data.fileUrl)}" type="video/mp4">Your browser does not support video.</video>`
            : `<img src="${escapeHtml(data.fileUrl)}" alt="${escapeHtml(mediaAltText)}" />`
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

function renderNotFoundPage(): string {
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

function renderErrorPage(): string {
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

function renderRemovedPage(): string {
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
