import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { getPublicUrl } from '../lib/storage';
import { threeWordCode } from '../lib/hashWordMapper';

// ==================== HTML Verification Page ====================
// Mounted at /verify/:id (app-level, serves HTML)

export const verifyPageRouter = Router();

verifyPageRouter.get('/:id', async (req, res) => {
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
        latitude: true,
        longitude: true,
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 5,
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

    const wordCode = threeWordCode(capture.fileHash);
    const fileUrl = getPublicUrl(capture.filePath);
    const isVideo = capture.mimeType.startsWith('video/');
    const isVerified = capture.verificationStatus === 'VERIFIED';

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
      checks: capture.verificationLog,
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
        latitude: true,
        longitude: true,
        verificationLog: {
          orderBy: { checkedAt: 'desc' },
          take: 10,
          select: {
            checkName: true,
            passed: true,
            checkedAt: true,
            details: true,
          },
        },
      },
    });

    if (!capture) {
      res.status(404).json({ error: 'Capture not found' });
      return;
    }

    const wordCode = threeWordCode(capture.fileHash);
    const fileUrl = getPublicUrl(capture.filePath);

    res.json({
      id: capture.id,
      word_code: wordCode,
      file_hash: capture.fileHash,
      file_url: fileUrl,
      file_size: capture.fileSize,
      mime_type: capture.mimeType,
      is_video: capture.mimeType.startsWith('video/'),
      verified: capture.verified,
      verification_status: capture.verificationStatus.toLowerCase(),
      captured_at: capture.capturedAt.toISOString(),
      uploaded_at: capture.uploadedAt.toISOString(),
      latitude: capture.latitude,
      longitude: capture.longitude,
      verification_checks: capture.verificationLog.map((log) => ({
        check: log.checkName,
        passed: log.passed,
        checked_at: log.checkedAt.toISOString(),
      })),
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
  checks: { checkName: string; passed: boolean; checkedAt: Date }[];
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function renderVerificationPage(data: VerificationPageData): string {
  const statusColor = data.isVerified ? '#22c55e' : '#ef4444';
  const statusText = data.isVerified ? 'Verified' : 'Not Verified';
  const statusIcon = data.isVerified ? '&#x2713;' : '&#x2717;';
  const mediaType = data.isVideo ? 'Video' : 'Photo';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(data.wordCode)} — ProveIT Verified</title>
  <meta property="og:title" content="${escapeHtml(data.wordCode)} — Verified by ProveIT" />
  <meta property="og:description" content="This ${mediaType.toLowerCase()} has been cryptographically verified as authentic by ProveIT." />
  <meta property="og:image" content="${escapeHtml(data.fileUrl)}" />
  <meta property="og:type" content="website" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(data.wordCode)} — Verified by ProveIT" />
  <meta name="twitter:description" content="Cryptographically verified ${mediaType.toLowerCase()}." />
  <meta name="twitter:image" content="${escapeHtml(data.fileUrl)}" />
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e5e5e5;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .container {
      max-width: 560px;
      width: 100%;
      padding: 24px 16px;
    }
    .header {
      text-align: center;
      padding: 16px 0 24px;
    }
    .logo {
      font-size: 24px;
      font-weight: 700;
      color: #fff;
      letter-spacing: -0.5px;
    }
    .logo span { color: #22c55e; }
    .card {
      background: #171717;
      border-radius: 16px;
      overflow: hidden;
      border: 1px solid #262626;
    }
    .media-container {
      position: relative;
      width: 100%;
      background: #000;
    }
    .media-container img, .media-container video {
      width: 100%;
      display: block;
      max-height: 400px;
      object-fit: contain;
    }
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 14px;
      font-weight: 600;
      background: ${statusColor}20;
      color: ${statusColor};
      border: 1px solid ${statusColor}40;
    }
    .status-icon {
      font-size: 16px;
      font-weight: 700;
    }
    .info {
      padding: 20px;
    }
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
    .detail-label {
      color: #737373;
    }
    .detail-value {
      color: #d4d4d4;
      font-weight: 500;
      text-align: right;
      max-width: 60%;
      overflow-wrap: break-word;
    }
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
    .checks {
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid #262626;
    }
    .checks h3 {
      font-size: 13px;
      font-weight: 600;
      color: #a3a3a3;
      margin-bottom: 8px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .check-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 0;
      font-size: 13px;
    }
    .check-pass { color: #22c55e; }
    .check-fail { color: #ef4444; }
    .footer {
      text-align: center;
      padding: 24px 0;
      font-size: 12px;
      color: #525252;
    }
    .footer a {
      color: #22c55e;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="logo">Prove<span>IT</span></div>
    </div>

    <div class="card">
      <div class="media-container">
        ${data.isVideo
          ? `<video controls poster="${escapeHtml(data.fileUrl)}"><source src="${escapeHtml(data.fileUrl)}" type="${escapeHtml(data.isVideo ? 'video/quicktime' : 'image/jpeg')}">Your browser does not support video.</video>`
          : `<img src="${escapeHtml(data.fileUrl)}" alt="Verified capture" />`
        }
      </div>

      <div class="info">
        <span class="status-badge">
          <span class="status-icon">${statusIcon}</span>
          ${statusText}
        </span>

        <div class="word-code">${escapeHtml(data.wordCode)}</div>
        <div class="subtitle">Cryptographically verified ${mediaType.toLowerCase()}</div>

        <div class="details">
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
            <span class="detail-value">${data.latitude.toFixed(4)}, ${data.longitude.toFixed(4)}</span>
          </div>` : ''}
        </div>

        <div class="hash-value">
          SHA-256: ${escapeHtml(data.fileHash)}
        </div>

        ${data.checks.length > 0 ? `
        <div class="checks">
          <h3>Verification Checks</h3>
          ${data.checks.map((check) => `
          <div class="check-item">
            <span class="${check.passed ? 'check-pass' : 'check-fail'}">${check.passed ? '&#x2713;' : '&#x2717;'}</span>
            <span>${escapeHtml(check.checkName.replace(/_/g, ' '))}</span>
          </div>`).join('')}
        </div>` : ''}
      </div>
    </div>

    <div class="footer">
      Verified by <a href="https://proveit-app.com">proveit-app.com</a>
    </div>
  </div>
</body>
</html>`;
}

function renderNotFoundPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Not Found — ProveIT</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e5e5e5;
      min-height: 100vh;
      display: flex;
      justify-content: center;
      align-items: center;
      text-align: center;
    }
    .container { padding: 24px; }
    .logo { font-size: 24px; font-weight: 700; color: #fff; margin-bottom: 24px; }
    .logo span { color: #22c55e; }
    h1 { font-size: 20px; color: #a3a3a3; margin-bottom: 8px; }
    p { font-size: 14px; color: #525252; }
  </style>
</head>
<body>
  <div class="container">
    <div class="logo">Prove<span>IT</span></div>
    <h1>Capture Not Found</h1>
    <p>This verification link is invalid or the capture has been removed.</p>
  </div>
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
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e5e5e5;
      min-height: 100vh;
      display: flex;
      justify-content: center;
      align-items: center;
      text-align: center;
    }
    .container { padding: 24px; }
    .logo { font-size: 24px; font-weight: 700; color: #fff; margin-bottom: 24px; }
    .logo span { color: #22c55e; }
    h1 { font-size: 20px; color: #a3a3a3; margin-bottom: 8px; }
    p { font-size: 14px; color: #525252; }
  </style>
</head>
<body>
  <div class="container">
    <div class="logo">Prove<span>IT</span></div>
    <h1>Something went wrong</h1>
    <p>Please try again later.</p>
  </div>
</body>
</html>`;
}
