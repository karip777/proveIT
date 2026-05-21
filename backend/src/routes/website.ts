import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { sharedStyles, authPageStyles, renderNav, renderFooter, escapeHtml } from '../lib/htmlShared';
import { sendMarkdown } from '../lib/markdownResponses';
import { renderPostHogAnalytics } from '../lib/analytics';

export const websiteRouter = Router();
export const lookupApiRouter = Router();

const SUPPORT_EMAIL = 'support@proveit-app.com';
const BUSINESS_EMAIL = 'contact@proveit-app.com';
const PUBLIC_CANONICAL_ORIGIN = 'https://proveit-app.com';

const lookupSchema = z.object({
  q: z.string().max(256).default(''),
});

// ==================== Landing Page ====================

websiteRouter.get('/robots.txt', (_req, res) => {
  res.type('text/plain; charset=utf-8').send(renderRobotsTxt());
});

websiteRouter.get('/sitemap.xml', (_req, res) => {
  res.type('application/xml; charset=utf-8').send(renderSitemapXml());
});

websiteRouter.get('/llms.txt', (_req, res) => {
  res.type('text/plain; charset=utf-8').send(renderLlmsTxt());
});

websiteRouter.get('/llms-full.txt', (_req, res) => {
  res.type('text/plain; charset=utf-8').send(renderLlmsFullTxt());
});

websiteRouter.get('/index.md', (_req, res) => {
  sendMarkdown(res, renderLandingPageMarkdown());
});

websiteRouter.get('/', (_req, res) => {
  res.send(renderLandingPage(res.locals.cspNonce));
});

// ==================== Auth Confirmed Page ====================
// Email templates link here with token_hash & type. If present, redirect
// through Supabase's /auth/v1/verify so the token is actually processed,
// then Supabase redirects back here (without token_hash) to show the page.

websiteRouter.get('/auth/confirmed', (req, res) => {
  const tokenHash = req.query.token_hash as string | undefined;
  const type = req.query.type as string | undefined;

  if (tokenHash) {
    const supabaseUrl = config.supabase.url.replace(/\/$/, '');
    const redirectTo = `${config.appBaseUrl}/auth/confirmed`;
    const verifyUrl = `${supabaseUrl}/auth/v1/verify?token=${encodeURIComponent(tokenHash)}&type=${encodeURIComponent(type || 'signup')}&redirect_to=${encodeURIComponent(redirectTo)}`;
    res.redirect(verifyUrl);
    return;
  }

  res.send(renderAuthConfirmedPage(res.locals.cspNonce));
});

// ==================== Password Reset Page ====================
// Verifies the recovery token server-side via Supabase's POST /auth/v1/verify,
// then embeds the session tokens in the page so the user can set a new password.

websiteRouter.get('/auth/password-reset', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  const tokenHash = req.query.token_hash as string | undefined;
  const nonce = res.locals.cspNonce;

  if (!tokenHash) {
    res.send(renderPasswordResetPage(nonce, null));
    return;
  }

  try {
    const supabaseUrl = config.supabase.url.replace(/\/$/, '');
    const verifyRes = await fetch(`${supabaseUrl}/auth/v1/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.supabase.anonKey,
      },
      body: JSON.stringify({ type: 'recovery', token_hash: tokenHash }),
    });

    if (!verifyRes.ok) {
      res.send(renderPasswordResetPage(nonce, null));
      return;
    }

    const session = await verifyRes.json() as Record<string, string>;
    if (!session.access_token) {
      res.send(renderPasswordResetPage(nonce, null));
      return;
    }

    res.send(renderPasswordResetPage(nonce, {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
    }));
  } catch {
    res.send(renderPasswordResetPage(nonce, null));
  }
});

// ==================== Legal Pages ====================

websiteRouter.get('/privacy.md', (_req, res) => {
  sendMarkdown(res, renderPrivacyPolicyMarkdown());
});

websiteRouter.get('/terms.md', (_req, res) => {
  sendMarkdown(res, renderTermsOfServiceMarkdown());
});

websiteRouter.get('/support.md', (_req, res) => {
  sendMarkdown(res, renderSupportPageMarkdown());
});

websiteRouter.get('/privacy', (_req, res) => {
  res.send(renderPrivacyPolicy(res.locals.cspNonce));
});

websiteRouter.get('/terms', (_req, res) => {
  res.send(renderTermsOfService(res.locals.cspNonce));
});

websiteRouter.get('/support', (_req, res) => {
  res.send(renderSupportPage(res.locals.cspNonce));
});

// ==================== Verification Lookup ====================
// Accepts both POST (form) and GET (query string) so links work too.

websiteRouter.post('/lookup', handleLookup);
websiteRouter.get('/lookup', handleLookup);
lookupApiRouter.get('/', handleLookupApi);

async function resolveLookupQuery(rawQuery: string): Promise<string | null> {
  const visibleFilter = {
    hiddenAt: null,
    OR: [
      { profile: { is: null } },
      { profile: { suspendedAt: null } },
    ],
  };

  // ------------------------------------------------------------------
  // Strategy 1: UUID – direct capture ID
  // ------------------------------------------------------------------
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(rawQuery)) {
    const exists = await prisma.capture.findFirst({
      where: { id: rawQuery, verificationStatus: 'VERIFIED', ...visibleFilter },
      select: { id: true },
    });
    if (exists) return exists.id;
  }

  // ------------------------------------------------------------------
  // Strategy 2: Full verification URL – extract UUID from it
  // ------------------------------------------------------------------
  const urlMatch = rawQuery.match(
    /verify\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
  );
  if (urlMatch) {
    const exists = await prisma.capture.findFirst({
      where: { id: urlMatch[1], verificationStatus: 'VERIFIED', ...visibleFilter },
      select: { id: true },
    });
    if (exists) return exists.id;
  }

  // ------------------------------------------------------------------
  // Strategy 3: Three-word code
  // ------------------------------------------------------------------
  const normalised = rawQuery.replace(/[\u00B7·.,\-\s]+/g, '\u00B7').toLowerCase();
  const words = normalised.split('\u00B7');

  const hasWordCodeShape = words.length === 3;

  if (hasWordCodeShape && words.slice(0, 3).every((w: string) => w.length >= 2)) {
    const match = await prisma.capture.findFirst({
      where: {
        wordCode: normalised,
        verificationStatus: 'VERIFIED',
        ...visibleFilter,
      },
      select: { id: true },
      orderBy: { capturedAt: 'desc' },
    });

    if (match) return match.id;
  }

  // ------------------------------------------------------------------
  // Strategy 4: Full or partial SHA-256 hash (min 12 hex chars)
  // ------------------------------------------------------------------
  const hexRegex = /^[0-9a-f]{12,64}$/i;
  if (hexRegex.test(rawQuery)) {
    const capture = await prisma.capture.findFirst({
      where: {
        fileHash: { startsWith: rawQuery.toLowerCase() },
        verificationStatus: 'VERIFIED',
        ...visibleFilter,
      },
      select: { id: true },
    });
    if (capture) return capture.id;
  }

  return null;
}

async function handleLookup(req: Request, res: Response): Promise<void> {
  const parsed = lookupSchema.safeParse(req.body?.q ? req.body : req.query);
  const rawQuery = (parsed.success ? parsed.data.q : '').trim();

  if (!rawQuery) {
    res.redirect('/');
    return;
  }

  try {
    const matchId = await resolveLookupQuery(rawQuery);
    if (matchId) {
      res.redirect(303, `/verify/${matchId}`);
      return;
    }

    res.send(renderSearchResultsPage(rawQuery, false, res.locals.cspNonce));
  } catch (error) {
    if (config.nodeEnv === 'development') console.error('Lookup error:', error);
    res.status(500).send(renderSearchResultsPage(rawQuery, true, res.locals.cspNonce));
  }
}

async function handleLookupApi(req: Request, res: Response): Promise<void> {
  const parsed = lookupSchema.safeParse(req.query);
  const rawQuery = (parsed.success ? parsed.data.q : '').trim();

  if (!rawQuery) {
    res.status(400).json({ error: 'Query is required' });
    return;
  }

  try {
    const matchId = await resolveLookupQuery(rawQuery);

    if (!matchId) {
      res.status(404).json({
        error: 'No match found',
        query: rawQuery,
      });
      return;
    }

    res.json({
      query: rawQuery,
      match: {
        id: matchId,
        verification_url: `${config.appBaseUrl}/verify/${matchId}`,
      },
    });
  } catch (error) {
    if (config.nodeEnv === 'development') console.error('Lookup API error:', error);
    res.status(500).json({ error: 'Lookup failed' });
  }
}

// ==================== Agent And Crawler Renderers ====================

function publicAbsoluteUrl(path: string): string {
  return `${PUBLIC_CANONICAL_ORIGIN}${path}`;
}

function renderRobotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /verify/',
    'Allow: /author/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Allow: /*.md$',
    'Disallow: /api/',
    'Disallow: /download/',
    'Disallow: /admin/',
    'Disallow: /report-content',
    'Disallow: /lookup',
    'Disallow: /auth/',
    'Disallow: /app/auth/',
    'Disallow: /app/upload',
    '',
    `Sitemap: ${publicAbsoluteUrl('/sitemap.xml')}`,
    '',
  ].join('\n');
}

function renderSitemapXml(): string {
  const urls = [
    '/',
    '/index.md',
    '/privacy',
    '/privacy.md',
    '/terms',
    '/terms.md',
    '/support',
    '/support.md',
    '/llms.txt',
    '/llms-full.txt',
  ];

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((path) => `  <url>
    <loc>${escapeHtml(publicAbsoluteUrl(path))}</loc>
  </url>`).join('\n')}
</urlset>
`;
}

function renderLlmsTxt(): string {
  return `# ProveIT

ProveIT is a media authentication service for creating and sharing verifiable proof that a photo or video has not been altered after capture.

## Primary URLs

- Website: ${publicAbsoluteUrl('/')}
- Verify a capture: ${publicAbsoluteUrl('/verify/{id}')}
- Verification JSON: ${publicAbsoluteUrl('/api/v1/verify/{id}')}
- Original-file download: ${publicAbsoluteUrl('/download/{id}')}
- Support: ${publicAbsoluteUrl('/support')}
- Privacy policy: ${publicAbsoluteUrl('/privacy')}
- Terms of service: ${publicAbsoluteUrl('/terms')}

## Agent Guidance

- Use the public verification page when a human-readable proof page is needed.
- Use the verification JSON endpoint when structured proof state is needed for a specific user-provided capture ID.
- Do not crawl download URLs or API collections. Fetch them only for a specific user task.
- Use explicit .md URLs when Markdown is needed, for example ${publicAbsoluteUrl('/verify/{id}.md')}.

## More

- Full agent reference: ${publicAbsoluteUrl('/llms-full.txt')}
`;
}

function renderLlmsFullTxt(): string {
  return `# ProveIT Full Agent Reference

## Overview

ProveIT lets people capture photos and videos with cryptographic integrity metadata, publish a public verification page, and share a permanent proof URL. The service focuses on media authenticity: it can show that a file matches a verified capture record, but it does not prove the truth, context, or meaning of the scene depicted.

## Public Surfaces

- Landing page: ${publicAbsoluteUrl('/')}
- Landing page Markdown: ${publicAbsoluteUrl('/index.md')}
- Privacy policy: ${publicAbsoluteUrl('/privacy')} or ${publicAbsoluteUrl('/privacy.md')}
- Terms of service: ${publicAbsoluteUrl('/terms')} or ${publicAbsoluteUrl('/terms.md')}
- Support: ${publicAbsoluteUrl('/support')} or ${publicAbsoluteUrl('/support.md')}
- Robots policy: ${publicAbsoluteUrl('/robots.txt')}
- Sitemap: ${publicAbsoluteUrl('/sitemap.xml')}

## Verification Surfaces

- Human-readable page: ${publicAbsoluteUrl('/verify/{id}')}
- Markdown page: ${publicAbsoluteUrl('/verify/{id}.md')}
- Structured JSON: ${publicAbsoluteUrl('/api/v1/verify/{id}')}
- Original-file download: ${publicAbsoluteUrl('/download/{id}')}

Verification pages may include:

- Three-word code
- SHA-256 hash
- Capture and verification timestamps
- Media type and file size
- Optional public attribution
- Approximate public location, when shared
- C2PA Content Credentials status
- Blockchain registration status and explorer links
- Verification check logs
- Screen or moire warnings when detected

## Recommended Agent Behavior

1. If a user provides a ProveIT verification URL, fetch the public page or the JSON endpoint for that exact ID.
2. If a user asks for independent verification, compare the SHA-256 hash from the page or JSON against the downloaded original file from /download/{id}.
3. Summarize verification status carefully. Say whether the file passed ProveIT checks; do not claim the scene itself is true.
4. Respect robots.txt. Avoid crawling /api/, /download/, /lookup, /admin, /auth, /app, and reporting endpoints.
5. Use Markdown variants for compact reading and JSON for structured proof fields.

## Contact

- Support: ${SUPPORT_EMAIL}
- Business: ${BUSINESS_EMAIL}
`;
}

function renderLandingPageMarkdown(): string {
  return `# ProveIT

ProveIT verifies photos and videos with cryptographic proof that the media has not been tampered with after capture.

## How It Works

1. Snap a photo or video in the ProveIT app.
2. The capture is signed on device, verified by ProveIT servers, and can be sealed with C2PA and blockchain records.
3. Share a public verification link or a three-word code that anyone can check.

## What ProveIT Is For

- Journalists documenting original footage
- Legal and insurance teams preserving visual evidence
- Creators proving media origin
- Businesses maintaining audit, compliance, and dispute records
- Anyone who needs a verifiable proof link for a photo or video

## Verification

- Lookup page: ${publicAbsoluteUrl('/')}
- Verification page pattern: ${publicAbsoluteUrl('/verify/{id}')}
- Verification JSON pattern: ${publicAbsoluteUrl('/api/v1/verify/{id}')}
- Original-file download pattern: ${publicAbsoluteUrl('/download/{id}')}

## More

- Support: ${publicAbsoluteUrl('/support')}
- Privacy: ${publicAbsoluteUrl('/privacy')}
- Terms: ${publicAbsoluteUrl('/terms')}
- Agent reference: ${publicAbsoluteUrl('/llms.txt')}
`;
}

function renderPrivacyPolicyMarkdown(): string {
  return `# ProveIT Privacy Policy

Last updated: March 2026

ProveIT processes account information, captured or uploaded media, authenticity and provenance data, device-security signals, and technical information needed to operate the service.

## Public Verification

Some ProveIT features intentionally create public verification records. Public records can include verification pages, proof metadata, hashes, timestamps, content credentials, blockchain-related records, and downloadable proof assets when a user chooses to publish or share them.

## Data Use

ProveIT uses information to:

- Operate capture, upload, verification, sharing, reporting, and support features.
- Generate authenticity and provenance metadata.
- Maintain security, device integrity, abuse prevention, and service reliability.
- Communicate with users about accounts, service changes, security, and support.

## Retention

Verification records may remain available where needed for proof integrity, support, abuse prevention, public verification, embedded provenance, backups, or immutable systems such as blockchain records.

## Choices And Rights

Users may control optional permissions and attribution settings in the app, and may request privacy help by contacting ${SUPPORT_EMAIL}.

Canonical HTML: ${publicAbsoluteUrl('/privacy')}
`;
}

function renderTermsOfServiceMarkdown(): string {
  return `# ProveIT Terms of Service

Last updated: March 2026

ProveIT is a media authentication platform for capturing photos and videos, cryptographically verifying their authenticity, and sharing public proof that media has not been altered after capture.

## Public Verification

Verified captures have public verification pages accessible to anyone with the link, three-word code, or hash. Verified captures constitute a voluntary publication by the user.

## Acceptable Use

Users must not abuse, scrape, disrupt, reverse engineer, or use automated systems to access the service without permission. Users must not upload or share illegal, harmful, infringing, deceptive, or otherwise objectionable content.

## Verification Limits

ProveIT verifies that a photo or video has not been altered since capture within the app. It does not verify the truthfulness, accuracy, or broader context of the content depicted.

## Account Deletion

Users may delete accounts from app settings. Personal identifiers can be removed, while verified public proof records, three-word codes, public verification pages, and immutable blockchain records may remain.

Canonical HTML: ${publicAbsoluteUrl('/terms')}
`;
}

function renderSupportPageMarkdown(): string {
  return `# ProveIT Support

For help with ProveIT, email ${SUPPORT_EMAIL}.

## Common Requests

- Help verifying a photo or video
- Report a verification page or author profile
- Account, password, or deletion support
- Privacy or data requests
- Business or partnership inquiries

## Useful Links

- Lookup and verify: ${publicAbsoluteUrl('/')}
- Privacy policy: ${publicAbsoluteUrl('/privacy')}
- Terms of service: ${publicAbsoluteUrl('/terms')}
- Agent reference: ${publicAbsoluteUrl('/llms.txt')}

When requesting help about a public proof, include the verification URL if available.
`;
}


// ==================== HTML Renderers ====================

function renderLandingPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ProveIT — Verify Any Photo or Video is Real</title>
  <meta name="description" content="ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly." />
  <meta property="og:title" content="ProveIT — Verify Any Photo or Video is Real" />
  <meta property="og:description" content="Cryptographic proof of authenticity for photos and videos." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${config.appBaseUrl}" />
  <link rel="canonical" href="${config.appBaseUrl}" />
  <link rel="alternate" type="text/markdown" href="${config.appBaseUrl}/index.md" />
  <style>
    ${sharedStyles()}

    /* Hero */
    .hero {
      text-align: center;
      padding: 96px 0 24px;
      position: relative;
    }
    .hero::before {
      content: '';
      position: absolute;
      top: -80px;
      left: 50%;
      transform: translateX(-50%);
      width: 800px;
      height: 500px;
      background: radial-gradient(ellipse at center, rgba(247,186,36,0.07) 0%, transparent 70%);
      pointer-events: none;
    }
    .hero h1 {
      font-size: 48px;
      font-weight: 800;
      color: #fff;
      letter-spacing: -2px;
      line-height: 1.08;
      margin-bottom: 16px;
    }
    .hero .hero-sub {
      font-size: 16px;
      color: #737373;
      max-width: 600px;
      margin: 0 auto 32px;
      line-height: 1.7;
    }
    .hero-ctas {
      display: flex;
      gap: 12px;
      justify-content: center;
      flex-wrap: wrap;
    }
    .cta-primary {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 10px 20px;
      background: var(--brand);
      color: var(--on-brand);
      font-size: 13px;
      font-weight: 700;
      border-radius: 10px;
      text-decoration: none;
      transition: background 0.2s, transform 0.15s;
    }
    .cta-primary:hover {
      background: var(--brand-hover);
      text-decoration: none;
      transform: translateY(-1px);
    }
    .cta-secondary {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 10px 20px;
      background: transparent;
      color: #e5e5e5;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid #333;
      border-radius: 10px;
      text-decoration: none;
      transition: border-color 0.2s, color 0.2s, transform 0.15s;
    }
    .cta-secondary:hover {
      border-color: #555;
      color: #fff;
      text-decoration: none;
      transform: translateY(-1px);
    }

    /* Gallery */
    .gallery-section {
      position: relative;
      padding: 0 0 24px;
      overflow: hidden;
      perspective: 2400px;
      perspective-origin: 50% 50%;
    }
    .gallery-viewport {
      overflow-x: auto;
      overflow-y: hidden;
      scrollbar-width: none;
      cursor: grab;
      -webkit-user-select: none;
      user-select: none;
      padding: 14px 0 20px;
    }
    .gallery-viewport::-webkit-scrollbar { display: none; }
    .gallery-viewport.dragging { cursor: grabbing; }
    .gallery-section::before,
    .gallery-section::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      width: 200px;
      z-index: 2;
      pointer-events: none;
    }
    .gallery-section::before {
      left: 0;
      background: linear-gradient(90deg, #0a0a0a 15%, transparent);
    }
    .gallery-section::after {
      right: 0;
      background: linear-gradient(270deg, #0a0a0a 15%, transparent);
    }
    .gallery-track {
      display: flex;
      gap: 30px;
      padding: 0 200px;
      width: max-content;
      transform-style: preserve-3d;
      transform: rotateX(6deg);
    }
    .gallery-photo {
      flex: 0 0 180px;
      height: 260px;
      position: relative;
      transform-style: preserve-3d;
      transform: rotateY(34deg);
      transform-origin: center center;
      transition: transform 0.5s cubic-bezier(0.16, 1, 0.3, 1);
    }
    .gallery-photo:hover {
      transform: rotateY(18deg) translateZ(50px);
      z-index: 10;
    }
    .photo-cover {
      position: absolute;
      inset: 0;
      border-radius: 3px;
      overflow: hidden;
      backface-visibility: hidden;
      box-shadow:
        0 18px 40px rgba(0,0,0,0.7),
        0 6px 14px rgba(0,0,0,0.5),
        inset 0 0 0 1px rgba(255,255,255,0.04);
    }
    .photo-spine {
      position: absolute;
      top: 0;
      right: 0;
      width: 26px;
      height: 100%;
      background:
        linear-gradient(90deg,
          rgba(10,10,12,0.98) 0%,
          rgba(30,30,33,0.95) 30%,
          rgba(45,45,50,0.95) 70%,
          rgba(20,20,22,0.98) 100%);
      transform: translateX(26px) rotateY(-90deg);
      transform-origin: left center;
      border-radius: 0 2px 2px 0;
      box-shadow: inset 0 0 14px rgba(0,0,0,0.5);
    }
    .photo-spine::before {
      content: '';
      position: absolute;
      top: 8%;
      bottom: 8%;
      left: 5px;
      right: 5px;
      border-left: 1px solid rgba(0,0,0,0.4);
      border-right: 1px solid rgba(255,255,255,0.05);
    }
    .photo-edge {
      position: absolute;
      top: 0;
      left: 0;
      width: 14px;
      height: 100%;
      background:
        repeating-linear-gradient(90deg,
          rgba(200,192,175,0.9) 0px,
          rgba(225,218,200,0.95) 1px,
          rgba(245,240,225,0.95) 2px);
      transform: translateX(-14px) rotateY(-90deg);
      transform-origin: right center;
      box-shadow: inset 0 0 6px rgba(0,0,0,0.25);
    }
    .photo-bg {
      position: absolute;
      inset: 0;
    }
    .photo-label {
      position: absolute;
      bottom: 0;
      left: 0;
      right: 0;
      padding: 28px 14px 14px;
      background: linear-gradient(transparent, rgba(0,0,0,0.85));
      font-size: 11px;
      font-weight: 600;
      color: rgba(255,255,255,0.9);
      letter-spacing: 0.8px;
      text-transform: uppercase;
    }
    .photo-verified {
      position: absolute;
      top: 10px;
      right: 10px;
      width: 20px;
      height: 20px;
      background: var(--brand);
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      color: var(--on-brand);
      font-weight: 900;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    }

    /* Verify */
    .verify-section {
      text-align: center;
      padding: 48px 0 16px;
    }
    .trust-bar {
      display: flex;
      justify-content: center;
      gap: 20px;
      flex-wrap: wrap;
      margin-top: 20px;
    }
    .trust-bar span {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 1px;
      color: #525252;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .trust-bar .dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--brand);
      display: inline-block;
    }

    /* Search */
    .search-box {
      max-width: 520px;
      margin: 0 auto;
      position: relative;
    }
    .search-box form { display: flex; gap: 0; }
    .search-box input {
      flex: 1;
      padding: 14px 18px;
      font-size: 15px;
      background: #171717;
      border: 1px solid #333;
      border-right: none;
      border-radius: 12px 0 0 12px;
      color: #fff;
      outline: none;
      transition: border-color 0.2s;
    }
    .search-box input::placeholder { color: #525252; }
    .search-box input:focus { border-color: var(--brand); }
    .search-box button {
      padding: 14px 24px;
      font-size: 15px;
      font-weight: 600;
      background: var(--brand);
      color: var(--on-brand);
      border: none;
      border-radius: 0 12px 12px 0;
      cursor: pointer;
      transition: background 0.2s;
      white-space: nowrap;
    }
    .search-box button:hover { background: var(--brand-hover); }
    .search-hint {
      font-size: 12px;
      color: #525252;
      margin-top: 10px;
      text-align: center;
    }

    /* Sections */
    .section { padding: 56px 0; }
    .section-title {
      text-align: center;
      font-size: 13px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: var(--brand);
      margin-bottom: 12px;
    }
    .section h2 {
      text-align: center;
      font-size: 28px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 16px;
      letter-spacing: -0.5px;
    }
    .section .section-desc {
      text-align: center;
      font-size: 15px;
      color: #737373;
      max-width: 480px;
      margin: 0 auto 40px;
      line-height: 1.6;
    }

    /* Use cases */
    .use-cases {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 14px;
    }
    .use-case {
      padding: 20px;
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
    }
    .use-case-icon {
      font-size: 22px;
      margin-bottom: 10px;
    }
    .use-case h3 {
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      margin-bottom: 5px;
    }
    .use-case p {
      font-size: 12px;
      color: #737373;
      line-height: 1.55;
    }

    /* How it works */
    .steps {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 20px;
    }
    .step {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
      padding: 28px 24px;
      text-align: center;
    }
    .step-num {
      width: 36px;
      height: 36px;
      margin: 0 auto 14px;
      background: var(--brand-soft);
      border: 1px solid var(--brand-border);
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      font-weight: 700;
      color: var(--brand);
    }
    .step h3 {
      font-size: 15px;
      font-weight: 600;
      color: #fff;
      margin-bottom: 8px;
    }
    .step p {
      font-size: 13px;
      color: #737373;
      line-height: 1.55;
    }

    /* Trust pillars */
    .pillars {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 16px;
    }
    .pillar {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      padding: 22px;
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
    }
    .pillar-icon {
      flex-shrink: 0;
      width: 44px;
      height: 44px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
    }
    .pillar h3 {
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      margin-bottom: 4px;
    }
    .pillar p {
      font-size: 13px;
      color: #737373;
      line-height: 1.5;
    }
    /* CTA */
    .cta {
      text-align: center;
      padding: 56px 0 32px;
      border-top: 1px solid #1a1a1a;
    }
    .cta h2 {
      font-size: 26px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 8px;
      letter-spacing: -0.5px;
    }
    .cta p {
      font-size: 14px;
      color: #737373;
      margin-bottom: 24px;
    }
    .cta-badges {
      display: flex;
      gap: 12px;
      justify-content: center;
      flex-wrap: wrap;
    }
    .badge-placeholder {
      padding: 10px 20px;
      background: #171717;
      border: 1px solid #333;
      border-radius: 10px;
      font-size: 13px;
      color: #a3a3a3;
      font-weight: 500;
    }
    .badge-link {
      display: inline-block;
      padding: 10px 20px;
      background: var(--brand);
      border: 1px solid var(--brand);
      border-radius: 10px;
      font-size: 13px;
      color: var(--on-brand);
      font-weight: 700;
      text-decoration: none;
    }
    .badge-link:hover {
      background: var(--brand-hover);
      border-color: var(--brand-hover);
      color: var(--on-brand);
      text-decoration: none;
    }

    @media (max-width: 768px) {
      .hero { padding: 80px 0 40px; }
      .hero h1 { font-size: 34px; letter-spacing: -1.5px; }
      .hero .hero-sub { font-size: 14px; }
      .gallery-section { perspective: 1800px; }
      .gallery-track { padding: 0 100px; gap: 24px; transform: rotateX(5deg); }
      .gallery-photo { flex: 0 0 140px; height: 200px; transform: rotateY(32deg); }
      .photo-spine { width: 20px; transform: translateX(20px) rotateY(-90deg); }
      .photo-edge { width: 10px; transform: translateX(-10px) rotateY(-90deg); }
      .gallery-section::before,
      .gallery-section::after { width: 120px; }
    }
    @media (max-width: 480px) {
      .hero { padding: 56px 0 28px; }
      .hero h1 { font-size: 26px; letter-spacing: -0.8px; }
      .hero .hero-sub { font-size: 13px; margin-bottom: 24px; }
      .hero-ctas { flex-direction: column; align-items: center; }
      .cta-primary, .cta-secondary { width: 100%; max-width: 240px; justify-content: center; }
      .search-box input { padding: 12px 14px; font-size: 14px; }
      .search-box button { padding: 12px 16px; font-size: 14px; }
      .trust-bar { gap: 12px; }
      .trust-bar span { font-size: 10px; }
      .gallery-section { perspective: 1400px; }
      .gallery-track { padding: 0 60px; gap: 18px; transform: rotateX(4deg); }
      .gallery-photo { flex: 0 0 110px; height: 160px; transform: rotateY(30deg); }
      .photo-spine { width: 16px; transform: translateX(16px) rotateY(-90deg); }
      .photo-edge { width: 8px; transform: translateX(-8px) rotateY(-90deg); }
      .gallery-section::before,
      .gallery-section::after { width: 70px; }
      .pillars { grid-template-columns: 1fr; }
    }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}

  <div class="container">
    <div class="hero">
      <h1>Cryptographic proof for every photo and video</h1>
      <p class="hero-sub">ProveIT uses hardware-level signing, server verification, and blockchain sealing to prove your media hasn't been tampered with.</p>
      <div class="hero-ctas">
        <a class="cta-primary" href="https://apps.apple.com/us/app/proveit-camera/id6761657598" target="_blank" rel="noopener">Download for iOS</a>
        <a class="cta-secondary" href="#verify">Verify a capture</a>
      </div>
    </div>
  </div>

  <section class="gallery-section">
    <div class="gallery-viewport">
      <div class="gallery-track" id="galleryTrack">
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#1a1a2e 0%,#16213e 40%,#e94560 80%,#f7ba24 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Breaking News</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#0d1117 0%,#0d3b66 40%,#1d8eaf 70%,#86c5d8 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Maritime</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#0b2710 0%,#1b4332 40%,#40916c 75%,#95d5b2 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Environmental</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#0a0a1a 0%,#1a1a3e 35%,#2d3a6d 65%,#ffd166 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Street Photography</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#1a1a2e 0%,#3d405b 30%,#a8a8c0 60%,#e8e8f0 85%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Real Estate</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#1a0f05 0%,#5c3a1e 30%,#d4a373 65%,#f4e1c1 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Site Inspection</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#020024 0%,#090979 30%,#00d4ff 70%,#a8ff78 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Science</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#0f0f1a 0%,#1c1c3a 30%,#3a3a5c 55%,#8b8bab 80%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Weather Event</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#0a0000 0%,#3d0000 25%,#950101 55%,#ff4500 80%,#ffba08 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Incident Report</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#004e64 0%,#009688 35%,#26c6da 65%,#e0f7fa 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Fieldwork</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#000428 0%,#004e92 50%,#0088cc 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Investigative</div></div></div>
        <div class="gallery-photo"><div class="photo-spine"></div><div class="photo-edge"></div><div class="photo-cover"><div class="photo-bg" style="background:linear-gradient(180deg,#1a1005 0%,#5c2e00 25%,#b85c1f 50%,#e8a838 75%,#fce38a 100%)"></div><div class="photo-verified">&#x2713;</div><div class="photo-label">Seasonal Record</div></div></div>
      </div>
    </div>
  </section>

  <div class="container">
    <div class="verify-section" id="verify">
      <div class="search-box">
        <form action="/lookup" method="POST">
          <input type="text" name="q" placeholder="Enter word code, hash, or verification link..." autocomplete="off" />
          <button type="submit">Verify</button>
        </form>
        <div class="search-hint">Try: room-tooled-macro &nbsp;|&nbsp; room tooled macro &nbsp;|&nbsp; room,tooled,macro &nbsp;|&nbsp; a SHA-256 hash</div>
      </div>
      <div class="trust-bar">
        <span><span class="dot"></span> Hardware-signed</span>
        <span><span class="dot"></span> Server-verified</span>
        <span><span class="dot"></span> Blockchain-sealed</span>
      </div>
    </div>

    <!-- How it works -->
    <div class="section" id="how-it-works">
      <div class="section-title">How it works</div>
      <h2>Three steps to proof</h2>
      <div class="steps">
        <div class="step">
          <div class="step-num">1</div>
          <h3>Snap</h3>
          <p>Take a photo or video with the ProveIT app. Your phone's security chip instantly signs it with a key that can never be copied or extracted.</p>
        </div>
        <div class="step">
          <div class="step-num">2</div>
          <h3>Seal</h3>
          <p>The signed capture is verified by our servers, stamped with industry-standard credentials, and registered on the blockchain &mdash; permanently.</p>
        </div>
        <div class="step">
          <div class="step-num">3</div>
          <h3>Share</h3>
          <p>Get a unique three-word code like <em>room&middot;tooled&middot;macro</em>. Anyone can verify your capture right here &mdash; no app needed.</p>
        </div>
      </div>
    </div>

    <!-- Who needs proof? -->
    <div class="section" id="use-cases">
      <div class="section-title">Who needs proof?</div>
      <h2>When seeing isn't believing</h2>
      <p class="section-desc">In an era of deepfakes and AI-generated media, anyone who needs to prove a photo is real needs ProveIT.</p>
      <div class="use-cases">
        <div class="use-case">
          <div class="use-case-icon">&#x1F4F0;</div>
          <h3>Journalists</h3>
          <p>Prove your footage is unedited and was taken where and when you say it was.</p>
        </div>
        <div class="use-case">
          <div class="use-case-icon">&#x2696;</div>
          <h3>Legal teams</h3>
          <p>Submit photo evidence with cryptographic proof of integrity that stands up to scrutiny.</p>
        </div>
        <div class="use-case">
          <div class="use-case-icon">&#x1F3E0;</div>
          <h3>Insurance</h3>
          <p>Document damage with photos that can't be disputed, backdated, or manipulated.</p>
        </div>
        <div class="use-case">
          <div class="use-case-icon">&#x1F3A8;</div>
          <h3>Creators</h3>
          <p>Prove your content is original and human-made, not generated by AI.</p>
        </div>
        <div class="use-case">
          <div class="use-case-icon">&#x1F4BC;</div>
          <h3>SMEs</h3>
          <p>Protect your business with verified visual records for audits, compliance, and disputes.</p>
        </div>
        <div class="use-case">
          <div class="use-case-icon">&#x1F464;</div>
          <h3>Anyone</h3>
          <p>Settle any dispute about whether a photo is real with a link anyone can check.</p>
        </div>
      </div>
    </div>

    <!-- Built on layers of proof -->
    <div class="section">
      <div class="section-title">Under the hood</div>
      <h2>Built on layers of proof</h2>
      <p class="section-desc">Every ProveIT capture passes through multiple independent layers of verification. No single point of trust.</p>
      <div class="pillars">
        <div class="pillar">
          <div class="pillar-icon" style="background:var(--brand-soft);color:var(--brand);">&#x1F510;</div>
          <div>
            <h3>Hardware-Secured</h3>
            <p>Every capture is cryptographically bound to the device that took it, originating from tamper-resistant hardware.</p>
          </div>
        </div>
        <div class="pillar">
          <div class="pillar-icon" style="background:#3b82f620;color:#3b82f6;">&#x2705;</div>
          <div>
            <h3>Independently Verified</h3>
            <p>Multiple layers of automated verification confirm each capture's authenticity before it is certified.</p>
          </div>
        </div>
        <div class="pillar">
          <div class="pillar-icon" style="background:#a855f720;color:#a855f7;">&#x26D3;</div>
          <div>
            <h3>Blockchain-Recorded</h3>
            <p>A permanent, public record that no one &mdash; not even us &mdash; can alter or erase.</p>
          </div>
        </div>
        <div class="pillar">
          <div class="pillar-icon" style="background:#f59e0b20;color:#f59e0b;">&#x1F4DC;</div>
          <div>
            <h3>Industry-Standard Credentials</h3>
            <p>Every capture carries C2PA content credentials &mdash; the same standard used by Adobe, Microsoft, and the BBC.</p>
          </div>
        </div>
      </div>
    </div>

    <!-- CTA -->
    <div class="cta">
      <h2>Start proving what's real</h2>
      <p>Download ProveIT and make every photo and video you take verifiable.</p>
      <div class="cta-badges">
        <a class="badge-link" href="https://apps.apple.com/us/app/proveit-camera/id6761657598" target="_blank" rel="noopener">Download for iOS</a>
        <span class="badge-placeholder">Android &mdash; Coming Soon</span>
      </div>
    </div>
  </div>

  ${renderFooter()}

  <script${nonce ? ' nonce="' + nonce + '"' : ''}>
  (function() {
    var track = document.getElementById('galleryTrack');
    if (!track) return;
    var vp = track.parentElement;
    if (!vp) return;

    var isDrag = false, startX = 0, scrollStart = 0, moved = false;
    vp.addEventListener('mousedown', function(e) {
      isDrag = true; moved = false;
      startX = e.pageX; scrollStart = vp.scrollLeft;
      vp.classList.add('dragging');
    });
    document.addEventListener('mouseup', function() {
      isDrag = false; vp.classList.remove('dragging');
    });
    document.addEventListener('mousemove', function(e) {
      if (!isDrag) return;
      e.preventDefault();
      moved = true;
      vp.scrollLeft = scrollStart - (e.pageX - startX);
    });
    vp.addEventListener('click', function(e) {
      if (moved) e.preventDefault();
    }, true);

    var paused = false;
    vp.addEventListener('mouseenter', function() { paused = true; });
    vp.addEventListener('mouseleave', function() { paused = false; });

    var pos = 0;
    var speed = 0.6;
    var lastTs = 0;
    function autoScroll(ts) {
      var dt = lastTs ? (ts - lastTs) : 16;
      lastTs = ts;
      if (!paused && !isDrag) {
        var max = vp.scrollWidth - vp.clientWidth;
        if (max > 0) {
          pos += speed * (dt / 16);
          if (pos >= max) pos = 0;
          vp.scrollLeft = pos;
        }
      } else {
        pos = vp.scrollLeft;
      }
      requestAnimationFrame(autoScroll);
    }

    vp.scrollLeft = 0;
    requestAnimationFrame(autoScroll);
  })();
  </script>
</body>
</html>`;
}


function legalPageStyles(): string {
  return `
    .legal { padding: 40px 0 64px; }
    .legal-hero {
      margin-bottom: 24px;
      padding: 24px;
      background: linear-gradient(180deg, rgba(247, 186, 36, 0.08), rgba(247, 186, 36, 0.02));
      border: 1px solid var(--brand-border);
      border-radius: 18px;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.18);
    }
    .legal-eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 14px;
      padding: 7px 12px;
      border-radius: 999px;
      background: var(--brand-soft);
      border: 1px solid var(--brand-border);
      color: var(--brand);
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .legal h1 {
      font-size: 32px;
      font-weight: 800;
      color: #fff;
      margin-bottom: 8px;
      letter-spacing: -0.7px;
      line-height: 1.08;
    }
    .legal .updated {
      font-size: 13px;
      color: #737373;
      margin-bottom: 0;
    }
    .legal-lead {
      max-width: 62ch;
      font-size: 15px;
      color: #cfcfcf;
      line-height: 1.75;
      margin: 0 0 18px;
    }
    .legal-summary {
      display: grid;
      gap: 12px;
      margin: 18px 0 0;
    }
    .legal-summary-card {
      padding: 16px 18px;
      background: #121212;
      border: 1px solid #242424;
      border-radius: 14px;
    }
    .legal-summary-card strong {
      display: block;
      margin-bottom: 6px;
      font-size: 13px;
      letter-spacing: -0.2px;
    }
    .legal-summary-card p {
      margin: 0;
      font-size: 13px;
      color: #9a9a9a;
      line-height: 1.65;
    }
    .legal-section {
      margin-top: 18px;
      padding: 24px;
      background: #111111;
      border: 1px solid #1f1f1f;
      border-radius: 18px;
    }
    .legal-section h2,
    .legal h2 {
      font-size: 18px;
      font-weight: 700;
      color: #fff;
      margin: 0 0 12px;
      letter-spacing: -0.3px;
    }
    .legal h3 {
      font-size: 15px;
      font-weight: 600;
      color: #e5e5e5;
      margin: 18px 0 8px;
    }
    .legal p, .legal li {
      font-size: 14px;
      color: #a3a3a3;
      line-height: 1.7;
      margin-bottom: 10px;
    }
    .legal ul {
      padding-left: 20px;
      margin-bottom: 12px;
    }
    .legal ol {
      padding-left: 20px;
      margin-bottom: 12px;
    }
    .legal li { margin-bottom: 6px; }
    .legal a { color: var(--brand); }
    .legal strong { color: #e5e5e5; }
    .legal-note {
      margin-top: 14px;
      padding: 14px 16px;
      border-left: 3px solid var(--brand);
      background: rgba(247, 186, 36, 0.07);
      border-radius: 12px;
    }
    .legal-contact {
      margin-top: 16px;
      padding: 18px;
      background: #151515;
      border: 1px solid #262626;
      border-radius: 16px;
    }
    .legal-contact p:last-child,
    .legal-section p:last-child,
    .legal-section ul:last-child,
    .legal-section ol:last-child {
      margin-bottom: 0;
    }
    @media (max-width: 640px) {
      .legal {
        padding: 24px 0 48px;
      }
      .legal-hero,
      .legal-section,
      .legal-contact {
        padding: 18px;
        border-radius: 16px;
      }
      .legal h1 {
        font-size: 28px;
      }
      .legal p,
      .legal li {
        font-size: 13px;
      }
    }
  `;
}

function renderPrivacyPolicy(nonce?: string): string {
  const canonicalUrl = `${config.appBaseUrl}/privacy`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Privacy Policy — ProveIT</title>
  <meta name="description" content="Privacy Policy for ProveIT and ProveIT Camera, including how account data, captures, verification metadata, and diagnostic information may be used." />
  <meta property="og:title" content="Privacy Policy — ProveIT" />
  <meta property="og:description" content="How ProveIT may collect, use, share, retain, and protect information related to accounts, captures, and verification data." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${canonicalUrl}" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="alternate" type="text/markdown" href="${config.appBaseUrl}/privacy.md" />
  <style>
    ${sharedStyles()}
    ${legalPageStyles()}
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="legal">
      <section class="legal-hero">
        <div class="legal-eyebrow">ProveIT Camera</div>
        <h1>Privacy Policy</h1>
        <p class="updated">Last updated: April 15, 2026</p>
        <p class="legal-lead">This Privacy Policy explains how ProveIT and ProveIT Camera may collect, use, disclose, and protect information when you use the ProveIT mobile applications, the proveit-app.com website, and related services (together, the "Services").</p>
        <div class="legal-summary">
          <div class="legal-summary-card">
            <strong>What this covers</strong>
            <p>Account information, captured or uploaded media, authenticity and provenance data, device-security signals, and technical information that may be processed to operate the Services.</p>
          </div>
          <div class="legal-summary-card">
            <strong>What this does not promise</strong>
            <p>This policy uses careful, product-level language. Features, integrations, and data uses may evolve, and some verification records may be public or technically difficult to remove once published or anchored to immutable systems.</p>
          </div>
        </div>
      </section>

      <section class="legal-section">
        <h2>1. Information We May Collect</h2>
        <p>The information we process depends on how you use ProveIT. It may include the following categories:</p>

        <h3>Account and profile information</h3>
        <ul>
          <li>Information you provide to create or manage an account, such as your email address, display name, username, and similar profile details.</li>
          <li>Information related to authentication, account recovery, account settings, and support requests.</li>
        </ul>

        <h3>Captured, uploaded, and shared media</h3>
        <ul>
          <li>Photos, videos, and related files you capture in-app or otherwise submit to the Services.</li>
          <li>Information associated with that media, such as filenames, media type, file size, timestamps, and similar media attributes.</li>
          <li>Content you choose to share through verification links, public pages, reporting flows, or support communications.</li>
        </ul>

        <h3>Authenticity, provenance, and verification data</h3>
        <ul>
          <li>Hashes, signatures, verification results, three-word codes, timestamps, content credential data, blockchain-related records, and other metadata generated to help establish authenticity, provenance, or verification status.</li>
          <li>Associated metadata supplied by the app or derived during verification, which may include capture time, app version, device-linked verification information, and similar fields.</li>
          <li>If you enable optional features that include location or attribution, related metadata may also be processed and may appear in verification records.</li>
        </ul>

        <h3>Device, security, and integrity information</h3>
        <ul>
          <li>Device identifiers, device model, operating system version, app version, and similar technical device information.</li>
          <li>Information used to support security and anti-abuse features, such as device registration data, cryptographic key material or public-key references, and device attestation or integrity signals made available by platform providers.</li>
          <li>Information about failed or suspicious requests when needed to protect the Services, detect fraud, investigate abuse, or enforce our terms.</li>
        </ul>

        <h3>Technical, diagnostic, and usage information</h3>
        <ul>
          <li>Server logs, IP address, approximate location derived from IP, browser type, request metadata, crash data, performance metrics, and similar diagnostic information.</li>
          <li>Website session information, cookie or local-storage data, and usage events that help keep the site working, understand product usage, and debug issues.</li>
        </ul>

        <h3>Communications</h3>
        <ul>
          <li>Messages you send to us, including support inquiries, reports, feedback, survey responses, or other communications.</li>
        </ul>
      </section>

      <section class="legal-section">
        <h2>2. How We May Use Information</h2>
        <p>We may use the categories of information above to:</p>
        <ul>
          <li>Provide, maintain, and improve the Services.</li>
          <li>Create and manage accounts, authenticate users, and help users recover access.</li>
          <li>Capture, process, store, verify, display, and share media and related verification records.</li>
          <li>Generate authenticity, provenance, and verification-related metadata and connect that information to public verification pages or downloadable proof assets.</li>
          <li>Operate device security features and evaluate device integrity or attestation signals where supported.</li>
          <li>Monitor reliability, troubleshoot failures, investigate abuse, and protect users, the Services, and our systems.</li>
          <li>Respond to user communications and send transactional messages such as confirmation, security, password reset, or service-related notices.</li>
          <li>Analyze usage trends, performance, and diagnostics to improve the product experience.</li>
          <li>Comply with applicable law, enforce our terms, and protect legal rights.</li>
        </ul>
      </section>

      <section class="legal-section">
        <h2>3. When Information May Be Public</h2>
        <p>Some ProveIT features are designed to create publicly verifiable proof. As a result, certain information may become public when you choose to verify, publish, or share content through the Services.</p>
        <ul>
          <li>Public verification pages may display media, verification status, timestamps, verification identifiers, three-word codes, content credential details, blockchain references, or other verification-related metadata.</li>
          <li>If you enable attribution or otherwise choose to associate your identity with a capture, your username or similar account label may appear with that verification record.</li>
          <li>Where verification data is written to public or immutable systems, such as blockchain-based records or embedded provenance metadata, that information may remain accessible even if other parts of the related content are later removed or changed.</li>
        </ul>
        <div class="legal-note">
          <p>Before sharing a verification link, assume anyone with the link may be able to view the associated public verification details.</p>
        </div>
      </section>

      <section class="legal-section">
        <h2>4. How We May Share Information</h2>
        <p>We may share information in the following circumstances:</p>
        <ul>
          <li><strong>With service providers:</strong> We may use vendors and infrastructure providers that help us operate the Services, such as providers for hosting, storage, authentication, delivery, email, security, analytics, diagnostics, and customer support.</li>
          <li><strong>With the public:</strong> Information may be disclosed through public verification pages, downloadable proof artifacts, or other user-directed sharing features.</li>
          <li><strong>For legal or safety reasons:</strong> We may disclose information where we believe doing so is appropriate to comply with law, respond to lawful requests, enforce terms, investigate abuse, or protect rights, safety, and security.</li>
          <li><strong>During business changes:</strong> Information may be transferred as part of a merger, acquisition, financing, reorganization, or sale of assets.</li>
        </ul>
        <p>We do not describe this policy as a guarantee that information will never be disclosed outside these examples, but we do not currently use personal information as part of third-party advertising networks through the ordinary operation of the Services.</p>
      </section>

      <section class="legal-section">
        <h2>5. Cookies and Similar Technologies</h2>
        <p>Our website may use cookies, local storage, and similar technologies to keep pages functioning, maintain sessions, remember preferences, support login and security flows, measure basic usage, and diagnose issues. You can often control cookies through your browser settings, but some features may not work properly if essential technologies are blocked.</p>
      </section>

      <section class="legal-section">
        <h2>6. Retention</h2>
        <p>We may retain information for as long as reasonably necessary to provide the Services, maintain security, resolve disputes, enforce our terms, comply with legal obligations, and preserve verification integrity.</p>
        <ul>
          <li>Account and profile data may be retained while your account is active and for a reasonable period afterward.</li>
          <li>Media and verification records may be retained for service operation, integrity review, support, abuse prevention, and user access.</li>
          <li>Logs, diagnostics, and technical records may be retained for shorter or longer periods depending on operational need.</li>
          <li>Some information may remain in backups, embedded provenance records, public verification pages, or immutable systems where deletion or full reversal is not technically feasible.</li>
        </ul>
      </section>

      <section class="legal-section">
        <h2>7. Security</h2>
        <p>We use administrative, technical, and organizational measures designed to protect information processed through the Services. These measures may include access controls, encryption in transit, system monitoring, and device or service-level security features appropriate to the product.</p>
        <p>No method of storage, transmission, or processing is completely secure, and we cannot guarantee absolute security.</p>
      </section>

      <section class="legal-section">
        <h2>8. Your Choices and Rights</h2>
        <p>Depending on where you live and how you use the Services, you may have choices or legal rights regarding your information, such as the ability to:</p>
        <ul>
          <li>Access, review, or update certain account information.</li>
          <li>Request deletion of your account or certain personal information, subject to technical, legal, security, and verification-integrity limitations.</li>
          <li>Disable optional permissions or features, such as certain device permissions or attribution settings, through device or app controls.</li>
          <li>Object to, restrict, or request a copy of certain processing where applicable law provides those rights.</li>
        </ul>
        <p>We may need to verify your identity before acting on a request. To make a privacy-related request, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
      </section>

      <section class="legal-section">
        <h2>9. Children's Privacy</h2>
        <p>ProveIT is not directed to children under 13, or the minimum age required by applicable law in the relevant jurisdiction. If we learn that we have collected personal information from a child in a manner that requires parental consent and that consent was not obtained, we may delete the information or take other appropriate steps.</p>
      </section>

      <section class="legal-section">
        <h2>10. Changes to This Policy</h2>
        <p>We may update this Privacy Policy from time to time. If we do, we will post the updated version here and revise the "Last updated" date above. Your continued use of the Services after an update means the revised policy will apply to your ongoing use, to the extent permitted by law.</p>
      </section>

      <div class="legal-contact">
        <h2>Contact Us</h2>
        <p>If you have questions about this Privacy Policy or want to submit a privacy-related request, contact us at <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>
      </div>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderTermsOfService(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Terms of Service — ProveIT</title>
  <meta name="description" content="ProveIT Terms of Service — rules and conditions for using the ProveIT app and website." />
  <link rel="canonical" href="${config.appBaseUrl}/terms" />
  <link rel="alternate" type="text/markdown" href="${config.appBaseUrl}/terms.md" />
  <style>
    ${sharedStyles()}
    ${legalPageStyles()}
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="legal">
      <h1>Terms of Service</h1>
      <p class="updated">Last updated: March 2026</p>

      <p>Welcome to ProveIT. By using the ProveIT mobile application and the proveit-app.com website (the "Service"), you agree to be bound by these Terms of Service ("Terms"). If you do not agree to these Terms, do not use the Service.</p>

      <h2>1. Overview</h2>
      <p>ProveIT is a media authentication platform that allows users to capture photos and videos, cryptographically verify their authenticity, and share verifiable proof that media has not been altered. The Service includes a mobile camera application, a verification website, blockchain-based proof of authenticity, and related features and services we may introduce from time to time.</p>

      <h2>2. Eligibility</h2>
      <p>You must be at least 13 years of age (or the minimum age required in your jurisdiction) to use the Service. By using the Service, you represent and warrant that you meet this requirement. If you are under 18, you must have the consent of a parent or legal guardian.</p>

      <h2>3. Accounts</h2>
      <ul>
        <li>You may use the Service anonymously with limited features, or create an account with an email address for full access.</li>
        <li>You are responsible for maintaining the confidentiality of your account credentials.</li>
        <li>You must provide accurate information and keep it up to date.</li>
        <li>You may not impersonate another person or use a misleading username.</li>
        <li>Account usernames, display names, and email addresses may only be changed once every 30 days.</li>
        <li>We reserve the right to suspend or terminate accounts that violate these Terms, with or without prior notice.</li>
      </ul>

      <h2>4. Acceptable Use</h2>
      <p>ProveIT maintains a zero-tolerance policy for objectionable content or abusive behaviour. Any account found to be in violation may be suspended or terminated immediately, and offending content will be removed without prior notice. You agree not to use the Service to:</p>
      <ul>
        <li>Upload, verify, or share content that is illegal, harmful, threatening, abusive, harassing, defamatory, obscene, or otherwise objectionable.</li>
        <li>Distribute child sexual abuse material (CSAM) or content that exploits minors.</li>
        <li>Impersonate any person or entity, or falsely state or misrepresent your affiliation.</li>
        <li>Attempt to circumvent, reverse-engineer, or manipulate the verification process or any security measures.</li>
        <li>Interfere with or disrupt the Service, servers, or networks.</li>
        <li>Use automated systems (bots, scrapers) to access the Service without prior written permission.</li>
        <li>Attempt to gain unauthorized access to other users' accounts, data, or systems.</li>
        <li>Use the Service in any manner that could damage, disable, overburden, or impair it.</li>
        <li>Violate any applicable local, national, or international law or regulation.</li>
      </ul>

      <h2>5. Content Ownership &amp; Licensing</h2>
      <ul>
        <li><strong>Your Content:</strong> You retain full ownership of the photos and videos you capture. ProveIT does not claim any intellectual property rights over your content.</li>
        <li><strong>License to ProveIT:</strong> By verifying and uploading content, you grant ProveIT a non-exclusive, worldwide, royalty-free license to store, process, reproduce, and display the content as necessary to operate, maintain, and improve the Service (e.g., showing it on the verification page, storing the hash on the blockchain, generating thumbnails, and performing image analysis for verification purposes).</li>
        <li><strong>Public Verification:</strong> Verified captures have a public verification page accessible to anyone with the three-word code, verification link, or hash. This is by design and integral to the Service. You acknowledge and agree that verified captures constitute a voluntary publication.</li>
        <li><strong>Attribution:</strong> If you opt in to public attribution, your username will be displayed on the verification page. You can control this on a per-capture basis.</li>
        <li><strong>Feedback:</strong> Any feedback, suggestions, or ideas you submit about the Service may be used by us without obligation or compensation to you.</li>
      </ul>

      <h2>6. Subscriptions &amp; Payments</h2>
      <ul>
        <li>Certain features of the Service may require a paid subscription. Subscription plans, pricing, and features are described within the app and may change from time to time. Free tier features and usage limits are subject to change at our discretion with reasonable notice.</li>
        <li>Payments are processed through third-party payment providers (e.g., Apple In-App Purchase). You agree to abide by the terms and conditions of the applicable payment provider.</li>
        <li>Subscriptions automatically renew at the end of each billing period unless cancelled before the renewal date. You can manage or cancel subscriptions through your device's app store settings.</li>
        <li>Refunds are handled in accordance with the policies of the applicable app store or payment provider.</li>
        <li>We reserve the right to modify subscription pricing with reasonable notice. Price changes will not affect the current billing period.</li>
      </ul>

      <h2>7. Verification &amp; Blockchain</h2>
      <ul>
        <li>ProveIT verifies that a photo or video has not been altered since the moment of capture within the app. It does <strong>not</strong> verify the truthfulness, accuracy, or context of the content depicted.</li>
        <li>Cryptographic hashes of verified captures may be recorded on a public blockchain. Blockchain records are <strong>permanent and cannot be deleted or modified</strong>.</li>
        <li>The three-word code and verification page provide a convenient lookup, but the blockchain record serves as the ultimate proof of authenticity.</li>
        <li>We may change the blockchain network, verification methods, or cryptographic standards used by the Service at our discretion, provided such changes maintain the integrity of existing verifications.</li>
      </ul>

      <h2>8. Content Moderation</h2>
      <ul>
        <li>We reserve the right to review, hide, or remove any content that violates these Terms, at our sole discretion.</li>
        <li>Users may report content or profiles they believe violate these Terms. We aim to review and respond to all content reports within 24 hours.</li>
        <li>Accounts that repeatedly violate these Terms may be suspended or permanently banned.</li>
        <li>Moderation actions on our servers (hiding content, suspending accounts) do not affect blockchain records, which remain immutable.</li>
        <li>We may use automated tools and human review to detect and address policy violations.</li>
      </ul>

      <h2>9. Privacy</h2>
      <p>Your use of the Service is also governed by our <a href="/privacy">Privacy Policy</a>, which describes how we collect, use, and protect your data. By using the Service, you consent to the practices described in the Privacy Policy.</p>

      <h2>10. Third-Party Services</h2>
      <p>The Service may contain links to or integrations with third-party websites, services, or content that are not owned or controlled by ProveIT. We are not responsible for the content, privacy policies, or practices of any third-party services. Your use of third-party services is at your own risk and subject to the terms and conditions of those services.</p>

      <h2>11. Intellectual Property</h2>
      <p>The Service, including its design, branding, logos, software, and documentation, is owned by ProveIT and protected by intellectual property laws. You may not copy, modify, distribute, sell, or lease any part of the Service or its underlying technology without our prior written consent. These Terms do not grant you any rights to use ProveIT's trademarks, logos, or branding.</p>

      <h2>12. Disclaimer of Warranties</h2>
      <p>The Service is provided "as is" and "as available" without warranties of any kind, either express or implied, including but not limited to implied warranties of merchantability, fitness for a particular purpose, and non-infringement. We do not warrant that:</p>
      <ul>
        <li>The Service will be uninterrupted, timely, secure, or error-free.</li>
        <li>Verification results are infallible — while we use robust cryptographic methods, no system is immune to all forms of manipulation.</li>
        <li>Blockchain networks will remain operational or accessible indefinitely.</li>
        <li>The Service will meet your specific requirements or expectations.</li>
      </ul>

      <h2>13. Limitation of Liability</h2>
      <p>To the maximum extent permitted by law, ProveIT and its officers, directors, employees, and agents shall not be liable for any indirect, incidental, special, consequential, or punitive damages, including but not limited to loss of profits, data, goodwill, or use, arising out of or related to your use of or inability to use the Service, even if we have been advised of the possibility of such damages. Our total aggregate liability for all claims related to the Service shall not exceed the amount you paid us, if any, in the twelve (12) months preceding the claim.</p>

      <h2>14. Indemnification</h2>
      <p>You agree to indemnify, defend, and hold harmless ProveIT and its officers, directors, employees, agents, and affiliates from any claims, damages, losses, liabilities, or expenses (including reasonable legal fees) arising from your use of the Service, your content, your violation of these Terms, or your violation of any rights of a third party.</p>

      <h2>15. Account Deletion</h2>
      <ul>
        <li>You may delete your account at any time from the app's Profile settings. This requires password verification.</li>
        <li>Upon deletion, your personal data (profile, email, display name, avatar, device registrations) is permanently removed from our servers.</li>
        <li>Unverified captures and their associated files are permanently deleted.</li>
        <li>Verified captures are anonymised — your personal identifiers are removed, but the verification record, three-word code, and public verification page are retained. You chose to verify and publish each capture, and these records exist independently of your account.</li>
        <li>Blockchain records are immutable and cannot be deleted.</li>
        <li>Active subscriptions should be cancelled through your app store settings before deleting your account. Account deletion does not automatically cancel external subscriptions.</li>
      </ul>

      <h2>16. Termination</h2>
      <p>We may suspend or terminate your access to the Service at any time, with or without cause, and with or without notice. Upon termination, your right to use the Service ceases immediately. Provisions of these Terms that by their nature should survive termination (including ownership, disclaimers, indemnification, and limitations of liability) shall survive.</p>

      <h2>17. Changes to These Terms</h2>
      <p>We may update these Terms from time to time. We will notify you of material changes by posting the new Terms on this page, updating the "Last updated" date, and where appropriate, notifying you via email or in-app notification. Your continued use of the Service after changes take effect constitutes acceptance of the revised Terms. If you do not agree to the revised Terms, you must stop using the Service.</p>

      <h2>18. Governing Law &amp; Disputes</h2>
      <p>These Terms shall be governed by and construed in accordance with the laws of the jurisdiction in which ProveIT operates, without regard to conflict of law principles. Any disputes arising from these Terms or the Service shall first be attempted to be resolved through good-faith negotiation. If negotiation fails, disputes shall be resolved in the competent courts of the jurisdiction in which ProveIT operates.</p>

      <h2>19. Severability</h2>
      <p>If any provision of these Terms is found to be unenforceable or invalid, that provision shall be limited or eliminated to the minimum extent necessary, and the remaining provisions shall remain in full force and effect.</p>

      <h2>20. Entire Agreement</h2>
      <p>These Terms, together with the Privacy Policy, constitute the entire agreement between you and ProveIT regarding the Service and supersede any prior agreements or understandings.</p>

      <h2>21. Contact Us</h2>
      <p>If you have questions about these Terms, please contact us at <a href="mailto:${BUSINESS_EMAIL}">${BUSINESS_EMAIL}</a>.</p>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderSupportPage(nonce?: string): string {
  const canonicalUrl = `${config.appBaseUrl}/support`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Support — ProveIT</title>
  <meta name="description" content="Get help with ProveIT account deletion, privacy requests, reporting content, subscriptions, and product support." />
  <meta property="og:title" content="Support — ProveIT" />
  <meta property="og:description" content="Contact ProveIT support and find concise help for common account, privacy, content, and billing questions." />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${canonicalUrl}" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="alternate" type="text/markdown" href="${config.appBaseUrl}/support.md" />
  <style>
    ${sharedStyles()}
    ${legalPageStyles()}
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="legal">
      <section class="legal-hero">
        <div class="legal-eyebrow">ProveIT Support</div>
        <h1>Support</h1>
        <p class="updated">Last updated: April 30, 2026</p>
        <p class="legal-lead">Need help with ProveIT? Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. We usually respond within 2 business days. Urgent abuse or safety reports are reviewed as quickly as possible.</p>
      </section>

      <section class="legal-section">
        <h2>Contact</h2>
        <ul>
          <li><strong>Product support:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a></li>
          <li><strong>Privacy requests:</strong> <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a></li>
          <li><strong>Business, press, or partnerships:</strong> <a href="mailto:${BUSINESS_EMAIL}">${BUSINESS_EMAIL}</a></li>
        </ul>
      </section>

      <section class="legal-section">
        <h2>FAQ</h2>
        <h3>How do I delete my account?</h3>
        <p>Open the ProveIT app, go to Profile, then choose Delete Account. You will be asked to confirm with your password.</p>

        <h3>How do I report objectionable content?</h3>
        <p>Open the public verification page or author profile and use Report this content or Report this user. You can also email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> with the verification link.</p>

        <h3>How do I get help with subscriptions or billing?</h3>
        <p>Manage or cancel subscriptions through your App Store account settings. For ProveIT billing questions, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>.</p>

        <h3>How do I make a privacy request?</h3>
        <p>Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>. We may need to verify your identity before acting on the request.</p>
      </section>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderAuthConfirmedPage(nonce?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Email Confirmed — ProveIT</title>
  <style>
    ${sharedStyles()}
    ${authPageStyles()}
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="auth-page">
      <div class="auth-icon">&#x2713;</div>
      <h1 id="title">Email Confirmed</h1>
      <p id="message">Your email has been verified successfully. You can now open the ProveIT app and sign in.</p>
      <p class="subtitle">You may close this page.</p>
      <a href="/" class="home-link">Go to Homepage</a>
    </div>
  </div>
  ${renderFooter()}
  <script${nonce ? ` nonce="${nonce}"` : ''}>
    (function() {
      var hashParams = new URLSearchParams(window.location.hash.substring(1));
      var queryParams = new URLSearchParams(window.location.search);
      var type = hashParams.get('type') || queryParams.get('type');
      var title = document.getElementById('title');
      var message = document.getElementById('message');
      if (type === 'email_change') {
        document.title = 'Email Updated — ProveIT';
        title.textContent = 'Email Updated';
        message.textContent = 'Your email address has been confirmed and updated. You can now continue using ProveIT.';
      }
    })();
  </script>
</body>
</html>`;
}

function renderPasswordResetPage(
  nonce: string | undefined,
  session: { accessToken: string; refreshToken: string } | null,
): string {
  const supabaseUrl = config.supabase.url.replace(/\/$/, '');
  const supabaseAnonKey = config.supabase.anonKey;
  const nonceAttr = nonce ? ` nonce="${nonce}"` : '';
  const hasSession = session !== null;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Password — ProveIT</title>
  <style>
    ${sharedStyles()}
    ${authPageStyles()}
    .pw-form {
      width: 100%;
      max-width: 380px;
      margin: 0 auto;
    }
    .pw-form label {
      display: block;
      font-size: 13px;
      font-weight: 500;
      color: #a3a3a3;
      margin-bottom: 6px;
      text-align: left;
    }
    .pw-form input {
      width: 100%;
      padding: 14px 16px;
      font-size: 15px;
      background: #171717;
      border: 1px solid #333;
      border-radius: 10px;
      color: #fff;
      outline: none;
      transition: border-color 0.2s;
      box-sizing: border-box;
      margin-bottom: 16px;
    }
    .pw-form input:focus { border-color: var(--brand); }
    .pw-form input::placeholder { color: #525252; }
    .pw-form .pw-btn {
      width: 100%;
      padding: 14px;
      font-size: 15px;
      font-weight: 600;
      background: var(--brand);
      color: var(--on-brand);
      border: none;
      border-radius: 10px;
      cursor: pointer;
      transition: background 0.2s, opacity 0.2s;
    }
    .pw-form .pw-btn:hover { background: var(--brand-hover); }
    .pw-form .pw-btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .pw-msg { font-size: 14px; margin-top: 12px; }
    .pw-msg.error { color: #ef4444; }
    .pw-hint {
      font-size: 12px;
      color: #525252;
      margin-top: -10px;
      margin-bottom: 16px;
      text-align: left;
    }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}
  <div class="container">
    ${hasSession ? `
    <!-- Form: set new password -->
    <div class="auth-page" id="stateForm">
      <div class="auth-icon">&#x1F512;</div>
      <h1>Set New Password</h1>
      <p style="margin-bottom:32px;">Choose a strong password for your ProveIT account.</p>
      <form class="pw-form" id="resetForm" autocomplete="off">
        <label for="pw">New Password</label>
        <input type="password" id="pw" placeholder="At least 8 characters" minlength="8" required autocomplete="new-password" />
        <div class="pw-hint">Must be at least 8 characters</div>
        <label for="pwConfirm">Confirm Password</label>
        <input type="password" id="pwConfirm" placeholder="Re-enter your password" minlength="8" required autocomplete="new-password" />
        <button type="submit" class="pw-btn" id="submitBtn">Update Password</button>
        <div class="pw-msg" id="formMsg"></div>
      </form>
    </div>

    <!-- Success (hidden until form submits) -->
    <div class="auth-page" id="stateSuccess" style="display:none;">
      <div class="auth-icon">&#x2713;</div>
      <h1>Password Updated</h1>
      <p>Your password has been changed successfully. Open the ProveIT app to sign in with your new password.</p>
      <p class="subtitle">You may close this page.</p>
      <a href="/" class="home-link">Go to Homepage</a>
    </div>
    ` : `
    <!-- Expired / invalid link -->
    <div class="auth-page">
      <div class="auth-icon" style="background:linear-gradient(135deg,#ef4444,#dc2626);">&#x2717;</div>
      <h1>Link Expired</h1>
      <p>This password reset link is invalid or has expired. Please request a new one from the app.</p>
      <a href="/" class="home-link">Go to Homepage</a>
    </div>
    `}
  </div>
  ${renderFooter()}
  ${hasSession ? `
  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js"${nonceAttr}></script>
  <script${nonceAttr}>
    (function() {
      var sb = window.supabase.createClient(
        ${JSON.stringify(supabaseUrl)},
        ${JSON.stringify(supabaseAnonKey)}
      );

      sb.auth.setSession({
        access_token: ${JSON.stringify(session!.accessToken)},
        refresh_token: ${JSON.stringify(session!.refreshToken)}
      });

      var form = document.getElementById('resetForm');
      var pw = document.getElementById('pw');
      var pwConfirm = document.getElementById('pwConfirm');
      var submitBtn = document.getElementById('submitBtn');
      var formMsg = document.getElementById('formMsg');
      var stateForm = document.getElementById('stateForm');
      var stateSuccess = document.getElementById('stateSuccess');

      form.addEventListener('submit', function(e) {
        e.preventDefault();
        formMsg.textContent = '';
        formMsg.className = 'pw-msg';

        if (pw.value.length < 8) {
          formMsg.textContent = 'Password must be at least 8 characters.';
          formMsg.className = 'pw-msg error';
          return;
        }
        if (pw.value !== pwConfirm.value) {
          formMsg.textContent = 'Passwords do not match.';
          formMsg.className = 'pw-msg error';
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = 'Updating\\u2026';

        sb.auth.updateUser({ password: pw.value })
          .then(function(result) {
            if (result.error) throw result.error;
            stateForm.style.display = 'none';
            stateSuccess.style.display = 'flex';
          })
          .catch(function(err) {
            formMsg.textContent = err.message || 'Failed to update password. Please try again.';
            formMsg.className = 'pw-msg error';
            submitBtn.disabled = false;
            submitBtn.textContent = 'Update Password';
          });
      });
    })();
  </script>
  ` : ''}
</body>
</html>`;
}

function renderSearchResultsPage(query: string, isError = false, nonce?: string): string {
  const title   = isError ? 'Something went wrong' : 'No match found';
  const icon    = isError ? '&#x26A0;' : '&#x1F50D;';
  const message = isError
    ? 'An error occurred while searching. Please try again in a moment.'
    : "We couldn't find a verified capture matching your query. Make sure you're entering a valid three-word code, SHA-256 hash, or verification link.";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${isError ? 'Error' : 'Not Found'} — ProveIT</title>
  <style>
    ${sharedStyles()}
    .result {
      text-align: center;
      padding: 80px 0;
    }
    .result-icon {
      font-size: 48px;
      margin-bottom: 16px;
    }
    .result h1 {
      font-size: 22px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 8px;
    }
    .result p {
      font-size: 14px;
      color: #737373;
      max-width: 400px;
      margin: 0 auto 24px;
      line-height: 1.6;
    }
    .result .query-echo {
      display: inline-block;
      background: #171717;
      border: 1px solid #262626;
      border-radius: 8px;
      padding: 8px 16px;
      font-family: 'SF Mono', 'Fira Code', monospace;
      font-size: 13px;
      color: #a3a3a3;
      margin-bottom: 24px;
      word-break: break-all;
    }
    .search-box {
      max-width: 480px;
      margin: 0 auto;
    }
    .search-box form { display: flex; gap: 0; }
    .search-box input {
      flex: 1;
      padding: 12px 16px;
      font-size: 14px;
      background: #171717;
      border: 1px solid #333;
      border-right: none;
      border-radius: 12px 0 0 12px;
      color: #fff;
      outline: none;
    }
    .search-box input::placeholder { color: #525252; }
    .search-box input:focus { border-color: var(--brand); }
    .search-box button {
      padding: 12px 20px;
      font-size: 14px;
      font-weight: 600;
      background: var(--brand);
      color: var(--on-brand);
      border: none;
      border-radius: 0 12px 12px 0;
      cursor: pointer;
    }
    .search-box button:hover { background: var(--brand-hover); }
  </style>
  ${renderPostHogAnalytics(nonce)}
</head>
<body>
  ${renderNav()}

  <div class="container">
    <div class="result">
      <div class="result-icon">${icon}</div>
      <h1>${title}</h1>
      <div class="query-echo">${escapeHtml(query)}</div>
      <p>${message}</p>
      <div class="search-box">
        <form action="/lookup" method="POST">
          <input type="text" name="q" placeholder="Try again..." value="${escapeHtml(query)}" autocomplete="off" />
          <button type="submit">Verify</button>
        </form>
      </div>
    </div>
  </div>

  ${renderFooter()}
</body>
</html>`;
}
