import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { getDisplayUrls } from '../lib/storage';
import { sharedStyles, renderNav, renderFooter, escapeHtml, formatDate, reportStyles, renderReportWidget } from '../lib/htmlShared';
import { renderPostHogAnalytics } from '../lib/analytics';

export const authorPageRouter = Router();

authorPageRouter.get('/:username', async (req, res) => {
  try {
    const profile = await prisma.profile.findFirst({
      where: {
        username: { equals: req.params.username, mode: 'insensitive' },
        isAnonymous: false,
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatarUrl: true,
        suspendedAt: true,
        createdAt: true,
      },
    });

    if (!profile || !profile.username) {
      res.status(404).send(renderNotFoundPage(res.locals.cspNonce));
      return;
    }

    if (profile.suspendedAt) {
      res.status(410).send(renderSuspendedPage(res.locals.cspNonce));
      return;
    }

    const captures = await prisma.capture.findMany({
      where: {
        userId: profile.id,
        showAttribution: true,
        verificationStatus: 'VERIFIED',
        hiddenAt: null,
      },
      select: {
        id: true,
        wordCode: true,
        filePath: true,
        mimeType: true,
        capturedAt: true,
      },
      orderBy: { capturedAt: 'desc' },
      take: 100,
    });

    const thumbUrls = await getDisplayUrls(captures.map((c) => c.filePath));
    const items = captures.map((c, i) => ({
      id: c.id,
      wordCode: c.wordCode,
      thumbUrl: thumbUrls[i],
      isVideo: c.mimeType.startsWith('video/'),
      capturedAt: c.capturedAt,
    }));

    res.send(renderAuthorPage({
      profileId: profile.id,
      username: profile.username,
      displayName: profile.displayName,
      memberSince: profile.createdAt,
      totalVerified: items.length,
      captures: items,
      cspNonce: res.locals.cspNonce,
    }));
  } catch (error) {
    console.error('Author page error:', error);
    res.status(500).send(renderErrorPage(res.locals.cspNonce));
  }
});

// ==================== HTML Renderers ====================

interface AuthorPageData {
  profileId: string;
  username: string;
  displayName: string | null;
  memberSince: Date;
  totalVerified: number;
  captures: {
    id: string;
    wordCode: string;
    thumbUrl: string;
    isVideo: boolean;
    capturedAt: Date;
  }[];
  cspNonce?: string;
}

function renderAuthorPage(data: AuthorPageData): string {
  const displayLabel = escapeHtml(data.username);

  const captureCards = data.captures.map((c) => `
    <a href="/verify/${c.id}" class="capture-card">
      <div class="thumb-wrapper">
        ${c.isVideo
          ? `<video src="${escapeHtml(c.thumbUrl)}" muted preload="metadata"></video>`
          : `<img src="${escapeHtml(c.thumbUrl)}" alt="${escapeHtml(c.wordCode)}" loading="lazy" />`
        }
        ${c.isVideo ? '<span class="video-badge">&#x25B6;</span>' : ''}
      </div>
      <div class="capture-meta">
        <span class="word-code">${escapeHtml(c.wordCode)}</span>
      </div>
    </a>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${displayLabel} — ProveIT Author</title>
  <meta property="og:title" content="${displayLabel} on ProveIT" />
  <meta property="og:description" content="${data.totalVerified} verified captures by ${displayLabel}" />
  <style>
    ${sharedStyles()}
    .author-container {
      max-width: 640px;
      width: 100%;
      margin: 0 auto;
      padding: 32px 16px;
    }
    .author-header {
      text-align: center;
      margin-bottom: 32px;
    }
    .author-avatar {
      width: 80px;
      height: 80px;
      border-radius: 50%;
      background: var(--brand-soft);
      color: var(--brand);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      font-weight: 700;
      margin: 0 auto 16px;
      border: 2px solid var(--brand-border);
    }
    .author-name {
      font-size: 24px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 4px;
    }
    .author-stats {
      font-size: 13px;
      color: #737373;
    }
    .author-stats span { color: #a3a3a3; font-weight: 600; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 12px;
    }
    .capture-card {
      display: block;
      background: #171717;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #262626;
      text-decoration: none;
      transition: border-color 0.2s, transform 0.15s;
    }
    .capture-card:hover {
      border-color: var(--brand);
      transform: translateY(-2px);
      text-decoration: none;
    }
    .thumb-wrapper {
      position: relative;
      width: 100%;
      aspect-ratio: 1;
      background: #000;
      overflow: hidden;
    }
    .thumb-wrapper img, .thumb-wrapper video {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .video-badge {
      position: absolute;
      top: 8px;
      right: 8px;
      background: rgba(0,0,0,0.65);
      color: #fff;
      font-size: 10px;
      padding: 3px 6px;
      border-radius: 4px;
    }
    .capture-meta {
      padding: 10px 12px;
    }
    .word-code {
      font-size: 12px;
      font-weight: 600;
      color: #d4d4d4;
      letter-spacing: 0.3px;
    }
    .empty-state {
      text-align: center;
      padding: 60px 20px;
      color: #525252;
    }
    .empty-state p { font-size: 14px; }
    ${reportStyles()}
  </style>
  ${renderPostHogAnalytics(data.cspNonce)}
</head>
<body>
  ${renderNav()}

  <div class="author-container">
    <div class="author-header">
      <div class="author-avatar">${escapeHtml(data.username.substring(0, 2).toUpperCase())}</div>
      <div class="author-name">${displayLabel}</div>
      <div class="author-stats">
        <span>${data.totalVerified}</span> verified capture${data.totalVerified !== 1 ? 's' : ''}
        &middot; Member since ${formatDate(data.memberSince).split(' at ')[0]}
      </div>
    </div>

    ${data.captures.length > 0
      ? `<div class="grid">${captureCards}</div>`
      : `<div class="empty-state"><p>No public captures yet.</p></div>`
    }

    ${renderReportWidget('PROFILE', data.profileId, 'Report this user', data.cspNonce)}
  </div>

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
  <title>Author Not Found — ProveIT</title>
  <style>
    ${sharedStyles()}
    .not-found { text-align: center; padding: 80px 0; }
    .not-found h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .not-found p { font-size: 14px; color: #737373; margin-bottom: 24px; }
    .back-link {
      display: inline-block; padding: 10px 24px; background: var(--brand);
      color: var(--on-brand); border-radius: 10px; font-weight: 600; font-size: 14px; text-decoration: none;
    }
    .back-link:hover { background: var(--brand-hover); text-decoration: none; }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="not-found">
      <h1>Author Not Found</h1>
      <p>This user doesn't exist or hasn't made any captures public.</p>
      <a href="/" class="back-link">Go to Verification Lookup</a>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderSuspendedPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Account Suspended — ProveIT</title>
  <style>
    ${sharedStyles()}
    .suspended { text-align: center; padding: 80px 0; }
    .suspended-icon { font-size: 48px; margin-bottom: 16px; }
    .suspended h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .suspended p { font-size: 14px; color: #737373; margin-bottom: 24px; }
    .back-link {
      display: inline-block; padding: 10px 24px; background: var(--brand);
      color: var(--on-brand); border-radius: 10px; font-weight: 600; font-size: 14px; text-decoration: none;
    }
    .back-link:hover { background: var(--brand-hover); text-decoration: none; }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="suspended">
      <div class="suspended-icon">&#x1F6AB;</div>
      <h1>Account Suspended</h1>
      <p>This account has been suspended for violating our community guidelines.</p>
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
    .error-page { text-align: center; padding: 80px 0; }
    .error-page h1 { font-size: 22px; font-weight: 700; color: #fff; margin-bottom: 8px; }
    .error-page p { font-size: 14px; color: #737373; margin-bottom: 24px; }
    .back-link {
      display: inline-block; padding: 10px 24px; background: var(--brand);
      color: var(--on-brand); border-radius: 10px; font-weight: 600; font-size: 14px; text-decoration: none;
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
