import { Router, Request, Response } from 'express';
import { z } from 'zod';
import type { Session } from '@supabase/supabase-js';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { threeWordCode } from '../lib/hashWordMapper';
import { sharedStyles, authPageStyles, renderNav, renderFooter, escapeHtml } from '../lib/htmlShared';
import { supabaseAnon } from '../lib/supabase';

export const websiteRouter = Router();

const lookupSchema = z.object({
  q: z.string().max(256).default(''),
});

const webAuthCredentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
});

const webAuthRefreshSchema = z.object({
  refresh_token: z.string().min(1).max(4096),
});

const mobileUploadUserAgentRegex = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Phone|Tablet|Silk|Kindle/i;

function shouldRenderMobileUploadExperience(req: Request): boolean {
  const userAgent = req.get('user-agent') || '';
  return mobileUploadUserAgentRegex.test(userAgent);
}

// ==================== Landing Page ====================

websiteRouter.get('/', (_req, res) => {
  res.send(renderLandingPage());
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

websiteRouter.get('/privacy', (_req, res) => {
  res.send(renderPrivacyPolicy());
});

websiteRouter.get('/terms', (_req, res) => {
  res.send(renderTermsOfService());
});

// ==================== Browser Upload Web App ====================

websiteRouter.get('/app/upload', (req, res) => {
  if (!shouldRenderMobileUploadExperience(req)) {
    res.redirect(302, '/');
    return;
  }

  // Allow camera access for this route while keeping it blocked elsewhere.
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  );

  const queryOverride = typeof req.query.api_base_url_override === 'string'
    ? req.query.api_base_url_override
    : undefined;
  const requestOrigin = `${req.protocol}://${req.get('host') || ''}`;
  const initialApiBaseUrl = resolveApiBaseUrl(queryOverride, requestOrigin);

  res.send(renderBrowserUploadPage({
    cspNonce: res.locals.cspNonce,
    initialApiBaseUrl,
  }));
});

websiteRouter.post('/app/auth/anonymous', async (_req, res) => {
  const { data, error } = await supabaseAnon.auth.signInAnonymously();
  if (error || !data.session) {
    res.status(401).json({
      error: error?.message || 'Anonymous sign-in is unavailable',
    });
    return;
  }
  res.json({ session: mapWebSession(data.session) });
});

websiteRouter.post('/app/auth/sign-in', async (req, res) => {
  const parsed = webAuthCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sign-in payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.signInWithPassword(parsed.data);
  if (error || !data.session) {
    res.status(401).json({ error: error?.message || 'Sign in failed' });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

websiteRouter.post('/app/auth/sign-up', async (req, res) => {
  const parsed = webAuthCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sign-up payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.signUp(parsed.data);
  if (error) {
    res.status(400).json({ error: error.message || 'Sign up failed' });
    return;
  }

  if (!data.session) {
    res.json({
      session: null,
      needs_confirmation: true,
      message: 'Account created. Check your email to confirm, then sign in.',
    });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

websiteRouter.post('/app/auth/refresh', async (req, res) => {
  const parsed = webAuthRefreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid refresh payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.refreshSession({
    refresh_token: parsed.data.refresh_token,
  });
  if (error || !data.session) {
    res.status(401).json({ error: error?.message || 'Session refresh failed' });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

websiteRouter.post('/app/auth/sign-out', async (_req, res) => {
  res.json({ ok: true });
});

// ==================== Verification Lookup ====================
// Accepts both POST (form) and GET (query string) so links work too.

websiteRouter.post('/lookup', handleLookup);
websiteRouter.get('/lookup', handleLookup);

async function handleLookup(req: Request, res: Response): Promise<void> {
  const parsed = lookupSchema.safeParse(req.body?.q ? req.body : req.query);
  const rawQuery = (parsed.success ? parsed.data.q : '').trim();

  if (!rawQuery) {
    res.redirect('/');
    return;
  }

  try {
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
        where: { id: rawQuery, ...visibleFilter },
        select: { id: true },
      });
      if (exists) {
        res.redirect(303, `/verify/${exists.id}`);
        return;
      }
    }

    // ------------------------------------------------------------------
    // Strategy 2: Full verification URL – extract UUID from it
    // ------------------------------------------------------------------
    const urlMatch = rawQuery.match(
      /verify\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
    );
    if (urlMatch) {
      const exists = await prisma.capture.findFirst({
        where: { id: urlMatch[1], ...visibleFilter },
        select: { id: true },
      });
      if (exists) {
        res.redirect(303, `/verify/${exists.id}`);
        return;
      }
    }

    // ------------------------------------------------------------------
    // Strategy 3: Three-word code – e.g. "ocean·bright·summit"
    // Normalise separators (interpuncts, dots, hyphens, spaces) to ·
    // ------------------------------------------------------------------
    const normalised = rawQuery.replace(/[\u00B7·.,\-\s]+/g, '\u00B7').toLowerCase();
    const words = normalised.split('\u00B7');

    if (words.length === 3 && words.every((w: string) => w.length >= 2)) {
      const match = await prisma.capture.findFirst({
        where: {
          wordCode: normalised,
          verificationStatus: { in: ['VERIFIED', 'PENDING'] },
          ...visibleFilter,
        },
        select: { id: true },
        orderBy: { capturedAt: 'desc' },
      });

      if (match) {
        res.redirect(303, `/verify/${match.id}`);
        return;
      }

      // Fallback: recompute from hash for captures that pre-date the wordCode column
      const fallback = await prisma.capture.findFirst({
        where: {
          wordCode: null,
          verificationStatus: { in: ['VERIFIED', 'PENDING'] },
          ...visibleFilter,
        },
        select: { id: true, fileHash: true },
      });
      if (fallback) {
        const allLegacy = await prisma.capture.findMany({
          where: {
            wordCode: null,
            verificationStatus: { in: ['VERIFIED', 'PENDING'] },
            ...visibleFilter,
          },
          select: { id: true, fileHash: true },
        });
        const legacyMatch = allLegacy.find((c) => threeWordCode(c.fileHash).toLowerCase() === normalised);
        if (legacyMatch) {
          res.redirect(303, `/verify/${legacyMatch.id}`);
          return;
        }
      }
    }

    // ------------------------------------------------------------------
    // Strategy 4: Full or partial SHA-256 hash (min 12 hex chars)
    // ------------------------------------------------------------------
    const hexRegex = /^[0-9a-f]{12,64}$/i;
    if (hexRegex.test(rawQuery)) {
      const capture = await prisma.capture.findFirst({
        where: { fileHash: { startsWith: rawQuery.toLowerCase() }, ...visibleFilter },
        select: { id: true },
      });
      if (capture) {
        res.redirect(303, `/verify/${capture.id}`);
        return;
      }
    }

    // ------------------------------------------------------------------
    // Nothing matched
    // ------------------------------------------------------------------
    res.send(renderSearchResultsPage(rawQuery));
  } catch (error) {
    if (config.nodeEnv === 'development') console.error('Lookup error:', error);
    res.status(500).send(renderSearchResultsPage(rawQuery, true));
  }
}

function normalizeApiBaseUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveApiBaseUrl(override: string | undefined, requestOrigin: string): string {
  return (
    normalizeApiBaseUrl(override) ||
    normalizeApiBaseUrl(requestOrigin) ||
    normalizeApiBaseUrl(config.appBaseUrl) ||
    'http://localhost:3000'
  );
}

function mapWebSession(session: Session) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    expires_in: session.expires_in,
    user: {
      id: session.user.id,
      email: session.user.email ?? null,
      is_anonymous: session.user.is_anonymous ?? false,
    },
  };
}

// ==================== HTML Renderers ====================

function renderLandingPage(): string {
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
  <style>
    ${sharedStyles()}

    /* Hero */
    .hero {
      text-align: center;
      padding: 80px 0 48px;
    }
    .hero-shield {
      width: 72px;
      height: 72px;
      margin: 0 auto 24px;
      background: linear-gradient(135deg, #22c55e, #16a34a);
      border-radius: 18px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 36px;
      color: #fff;
      box-shadow: 0 8px 32px rgba(34, 197, 94, 0.25);
    }
    .hero h1 {
      font-size: 42px;
      font-weight: 800;
      color: #fff;
      letter-spacing: -1.5px;
      line-height: 1.08;
      margin-bottom: 16px;
    }
    .hero h1 .accent { color: #22c55e; }
    .hero .hero-sub {
      font-size: 17px;
      color: #a3a3a3;
      max-width: 540px;
      margin: 0 auto 32px;
      line-height: 1.65;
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
      background: #22c55e;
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
    .search-box input:focus { border-color: #22c55e; }
    .search-box button {
      padding: 14px 24px;
      font-size: 15px;
      font-weight: 600;
      background: #22c55e;
      color: #000;
      border: none;
      border-radius: 0 12px 12px 0;
      cursor: pointer;
      transition: background 0.2s;
      white-space: nowrap;
    }
    .search-box button:hover { background: #16a34a; }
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
      color: #22c55e;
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
      background: #22c55e15;
      border: 1px solid #22c55e40;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      font-weight: 700;
      color: #22c55e;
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
      background: #22c55e;
      border: 1px solid #22c55e;
      border-radius: 10px;
      font-size: 13px;
      color: #041305;
      font-weight: 700;
      text-decoration: none;
    }
    .badge-link:hover {
      background: #16a34a;
      border-color: #16a34a;
      color: #041305;
      text-decoration: none;
    }

    @media (max-width: 480px) {
      .hero { padding: 48px 0 32px; }
      .hero h1 { font-size: 30px; letter-spacing: -1px; }
      .hero .hero-sub { font-size: 15px; }
      .search-box input { padding: 12px 14px; font-size: 14px; }
      .search-box button { padding: 12px 16px; font-size: 14px; }
      .trust-bar { gap: 12px; }
      .trust-bar span { font-size: 10px; }
      .pillars { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  ${renderNav()}

  <div class="container">
    <!-- Hero -->
    <div class="hero">
      <div class="hero-shield">&#x1F6E1;</div>
      <h1>Verify any photo or<br>video is <span class="accent">real</span></h1>
      <p class="hero-sub">ProveIT uses cryptographic verification to prove photos and videos haven't been tampered with. Verify any capture instantly.</p>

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
          <div class="pillar-icon" style="background:#22c55e15;color:#22c55e;">&#x1F510;</div>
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
        <span class="badge-placeholder">iOS &mdash; Coming Soon</span>
        <span class="badge-placeholder">Android &mdash; Coming Soon</span>
      </div>
    </div>
  </div>

  ${renderFooter()}
</body>
</html>`;
}

function renderBrowserUploadPage(input: {
  cspNonce?: string;
  initialApiBaseUrl: string;
}): string {
  const nonceAttr = input.cspNonce ? ` nonce="${input.cspNonce}"` : '';
  const canonicalVerifyBaseUrl = 'https://proveit-app.com';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>ProveIT</title>
  <meta name="description" content="ProveIT mobile web experience aligned with native iOS flow." />
  <style>
    ${sharedStyles()}
    body.upload-page {
      background: #000;
      color: #f4f4f5;
      min-height: 100vh;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    }
    .mobile-shell {
      max-width: 430px;
      margin: 0 auto;
      height: 100vh;
      height: 100dvh;
      position: relative;
      overflow: hidden;
      background: #000;
    }
    .hidden {
      display: none !important;
    }

    .welcome-screen {
      height: 100%;
      overflow-y: hidden;
      overscroll-behavior-y: contain;
      padding: calc(env(safe-area-inset-top) + 20px) 22px calc(env(safe-area-inset-bottom) + 32px);
    }
    .welcome-screen.scrollable-y {
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
    }
    .onboarding-stack {
      min-height: calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 52px);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 34px;
    }
    .hero {
      text-align: center;
      margin-top: 24px;
    }
    .shield-mark {
      width: 80px;
      height: 90px;
      margin: 0 auto 16px;
      background: linear-gradient(180deg, #60a5fa 0%, #3b82f6 100%);
      clip-path: polygon(50% 0%, 88% 16%, 88% 56%, 50% 100%, 12% 56%, 12% 16%);
      display: flex;
      align-items: center;
      justify-content: center;
      filter: drop-shadow(0 10px 24px rgba(59, 130, 246, 0.28));
    }
    .shield-mark::before {
      content: "✓";
      color: #020817;
      font-size: 50px;
      font-weight: 800;
      transform: translateY(-2px);
    }
    .hero h1 {
      margin: 0;
      color: #fafafa;
      font-size: 40px;
      line-height: 1;
      letter-spacing: -0.9px;
      font-weight: 700;
    }
    .hero .tagline {
      margin: 10px 0 0;
      color: #71717a;
      font-size: 16px;
      line-height: 1.4;
    }
    .feature-list {
      display: flex;
      flex-direction: column;
      gap: 20px;
      padding: 0 2px;
    }
    .feature-row {
      display: flex;
      align-items: flex-start;
      gap: 13px;
    }
    .feature-icon {
      width: 24px;
      height: 24px;
      flex: 0 0 24px;
      margin-top: 2px;
      color: #3b82f6;
    }
    .feature-copy strong {
      display: block;
      margin: 0;
      color: #f4f4f5;
      font-size: 15px;
      line-height: 1.05;
      letter-spacing: -0.2px;
      font-weight: 600;
    }
    .feature-copy p {
      margin: 2px 0 0;
      color: #71717a;
      font-size: 13px;
      line-height: 1.4;
    }
    .onboarding-actions {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .primary-btn {
      width: 100%;
      min-height: 54px;
      padding: 14px 16px;
      border-radius: 14px;
      font-size: 15px;
      line-height: 1;
      font-weight: 600;
      border: 1px solid transparent;
      cursor: pointer;
      transition: transform 0.12s ease, filter 0.12s ease, background 0.12s ease;
      -webkit-tap-highlight-color: transparent;
    }
    .primary-btn:active {
      transform: scale(0.99);
      filter: brightness(0.96);
    }
    .primary-btn {
      border-color: #478adf;
      background: #478adf;
      color: #fff;
    }
    .welcome-status {
      min-height: 16px;
      margin-top: 2px;
      color: #71717a;
      text-align: center;
      font-size: 12px;
      line-height: 1.3;
    }
    .welcome-status.success { color: #22c55e; }
    .welcome-status.error { color: #ef4444; }

    .auth-modal {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.62);
      z-index: 120;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 0 14px calc(env(safe-area-inset-bottom) + 14px);
    }
    .auth-sheet {
      width: 100%;
      max-width: 430px;
      background: #111217;
      border: 1px solid #2a2c34;
      border-radius: 18px;
      padding: 16px;
      box-shadow: 0 18px 60px rgba(0, 0, 0, 0.55);
    }
    .auth-sheet h2 {
      margin: 0;
      font-size: 22px;
      color: #fff;
      letter-spacing: -0.3px;
    }
    .auth-sheet p {
      margin: 6px 0 14px;
      color: #9ca3af;
      font-size: 13px;
      line-height: 1.35;
    }
    .field-label {
      display: block;
      margin: 10px 0 6px;
      color: #d1d5db;
      font-size: 13px;
      font-weight: 600;
    }
    .auth-input {
      width: 100%;
      min-height: 42px;
      border: 1px solid #334155;
      border-radius: 10px;
      background: #020617;
      color: #f8fafc;
      padding: 10px 12px;
      font-size: 14px;
      outline: none;
    }
    .auth-input:focus {
      border-color: #60a5fa;
      box-shadow: 0 0 0 2px rgba(96, 165, 250, 0.2);
    }
    .auth-row {
      display: flex;
      gap: 10px;
      margin-top: 12px;
    }
    .sheet-btn {
      min-height: 40px;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      font-weight: 600;
      border: 1px solid transparent;
      cursor: pointer;
      flex: 1;
    }
    .sheet-btn.primary {
      background: #478adf;
      color: #fff;
      border-color: #478adf;
    }
    .sheet-btn.secondary {
      background: #1a1b20;
      color: #f3f4f6;
      border-color: #2a2c34;
    }
    .sheet-btn.ghost {
      margin-top: 10px;
      width: 100%;
      background: transparent;
      border-color: #374151;
      color: #9ca3af;
    }
    .auth-sheet-status {
      min-height: 16px;
      margin-top: 8px;
      text-align: center;
      font-size: 12px;
      color: #9ca3af;
    }
    .auth-sheet-status.success { color: #22c55e; }
    .auth-sheet-status.error { color: #ef4444; }

    .app-shell {
      height: 100%;
      padding-top: env(safe-area-inset-top);
      position: relative;
      overflow: hidden;
    }
    .app-content {
      position: absolute;
      inset: 0;
      top: env(safe-area-inset-top);
      bottom: calc(env(safe-area-inset-bottom) + 88px);
      overflow-y: hidden;
      overscroll-behavior-y: contain;
      padding: 10px 18px 24px;
    }
    .app-content.scrollable-y {
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
    }
    .app-content.capture-mode {
      overflow-y: hidden;
      padding-top: 4px;
      padding-bottom: 8px;
    }
    .app-content.capture-mode.scrollable-y {
      overflow-y: hidden;
    }
    .app-content.capture-mode .tab-screen.active {
      height: 100%;
    }
    .app-content.capture-mode #captureTab {
      overflow: hidden;
    }
    .tab-screen {
      display: none;
      min-height: 100%;
    }
    .tab-screen.active {
      display: block;
    }
    #galleryTab.active {
      display: flex;
      flex-direction: column;
      min-height: 100%;
    }
    #galleryTab.active .page-header-row {
      flex: 0 0 auto;
    }
    #galleryTab.active .empty-state {
      flex: 1 1 auto;
      min-height: 0;
    }
    #galleryTab.active .gallery-grid {
      flex: 0 0 auto;
    }

    .capture-layout {
      display: grid;
      grid-template-rows: auto minmax(0, 1fr) auto auto auto auto;
      gap: 5px;
      min-height: 0;
      height: 100%;
    }
    .capture-top-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: 2px;
      margin-bottom: 3px;
      padding: 0 2px;
    }
    .capture-icon-btn {
      width: 34px;
      height: 34px;
      border-radius: 17px;
      border: none;
      background: transparent;
      color: #e5e7eb;
      line-height: 1;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .capture-icon-btn .icon-svg {
      width: 17px;
      height: 17px;
    }
    .verified-pill {
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.18);
      padding: 6px 12px;
      color: #f8fafc;
      font-size: 13px;
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 7px;
    }
    .verified-pill .dot {
      color: #4ade80;
      font-size: 11px;
    }
    .camera-frame {
      width: 100%;
      height: 100%;
      min-height: 180px;
      background: #0b0b0b;
      border-radius: 0;
      overflow: hidden;
      position: relative;
    }
    #cameraPreview,
    .camera-still {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      background: #070707;
      z-index: 1;
      transform-origin: center center;
      transition: transform 0.16s ease;
    }
    .camera-still {
      z-index: 2;
    }
    .camera-fallback {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      color: #9ca3af;
      text-align: center;
      padding: 18px;
      background: #0b0b0b;
      font-size: 13px;
      z-index: 3;
    }
    .camera-flash {
      position: absolute;
      inset: 0;
      background: #fff;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.18s ease;
      z-index: 4;
    }
    .camera-flash.active {
      opacity: 0.45;
    }
    .capture-file-input {
      display: none;
    }
    .zoom-row {
      display: flex;
      justify-content: center;
      gap: 14px;
      margin-top: 2px;
      color: #d4d4d8;
      align-items: center;
    }
    .zoom-chip {
      border: none;
      padding: 0;
      width: 38px;
      height: 38px;
      border-radius: 19px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      background: transparent;
      color: #d4d4d8;
      -webkit-tap-highlight-color: transparent;
    }
    .zoom-chip.active {
      background: #3f3f46;
      color: #f4f4f5;
      font-weight: 700;
    }
    .zoom-chip:active {
      transform: scale(0.96);
    }
    .mode-row {
      display: flex;
      justify-content: center;
      gap: 20px;
      margin-top: -2px;
      margin-bottom: 2px;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 0.4px;
    }
    .mode-toggle {
      border: none;
      background: transparent;
      color: #71717a;
      font-size: inherit;
      font-weight: inherit;
      letter-spacing: inherit;
      padding: 0;
      -webkit-tap-highlight-color: transparent;
    }
    .mode-toggle.active {
      color: #facc15;
    }
    .mode-toggle.inactive {
      color: #71717a;
    }
    .capture-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 6px 0;
    }
    .left-thumb-btn,
    .flip-btn {
      width: 52px;
      height: 52px;
      border-radius: 11px;
      border: none;
      background: #1f2937;
      color: #e5e7eb;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      position: relative;
    }
    .left-thumb-btn img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .left-thumb-btn .video-chip {
      position: absolute;
      top: 4px;
      right: 4px;
      background: rgba(10, 10, 10, 0.72);
      color: #e5e7eb;
      font-size: 8px;
      line-height: 1;
      padding: 2px 4px;
      border-radius: 999px;
      letter-spacing: 0.05em;
    }
    .left-thumb-btn video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .left-thumb-btn .icon-svg {
      width: 21px;
      height: 21px;
    }
    .flip-btn {
      background: transparent;
    }
    .flip-btn .icon-svg {
      width: 23px;
      height: 23px;
    }
    .shutter-btn {
      width: 84px;
      height: 84px;
      border-radius: 42px;
      border: 4px solid #fff;
      background: transparent;
      position: relative;
      padding: 0;
    }
    .shutter-btn::after {
      content: "";
      position: absolute;
      inset: 8px;
      border-radius: 50%;
      background: #f4f4f5;
    }
    .shutter-btn.recording::after {
      background: #ef4444;
    }
    .capture-status {
      min-height: 16px;
      text-align: center;
      margin-top: 1px;
      color: #9ca3af;
      font-size: 11px;
    }
    .capture-status.error { color: #ef4444; }
    .capture-status.success { color: #22c55e; }

    .page-title {
      margin: 14px 2px 6px;
      font-size: 40px;
      line-height: 1;
      color: #f4f4f5;
      letter-spacing: -0.6px;
      font-weight: 700;
    }
    .page-header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin: 14px 2px 8px;
    }
    .page-header-row h2 {
      margin: 0;
      font-size: 40px;
      line-height: 1;
      color: #f4f4f5;
      letter-spacing: -0.6px;
      font-weight: 700;
    }
    .circle-icon-btn {
      width: 40px;
      height: 40px;
      border-radius: 20px;
      border: 1px solid #2a2c34;
      background: #111318;
      color: #d1d5db;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
    }
    .circle-icon-btn .icon-svg {
      width: 18px;
      height: 18px;
      transition: transform 0.2s ease;
    }
    .circle-icon-btn.ascending .icon-svg {
      transform: rotate(180deg);
    }

    .empty-state {
      min-height: calc(100dvh - 270px);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      text-align: center;
      color: #9ca3af;
      gap: 8px;
    }
    .empty-state .camera-outline {
      color: #71717a;
      line-height: 1;
      margin-bottom: 4px;
    }
    .empty-state .camera-outline .icon-svg {
      width: 58px;
      height: 58px;
    }
    .empty-state h3 {
      margin: 0;
      font-size: 24px;
      color: #f4f4f5;
      line-height: 1.05;
      letter-spacing: -0.3px;
    }
    .empty-state p {
      margin: 0;
      font-size: 14px;
      max-width: 270px;
      line-height: 1.4;
      color: #71717a;
    }
    .empty-open-camera {
      border: none;
      background: #3b82f6;
      color: #eaf2ff;
      border-radius: 999px;
      font-size: 16px;
      font-weight: 500;
      padding: 9px 17px;
      margin-top: 4px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .empty-open-camera .icon-svg {
      width: 15px;
      height: 15px;
    }
    .gallery-grid {
      margin-top: 12px;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 3px;
    }
    .gallery-item {
      width: 100%;
      aspect-ratio: 1 / 1;
      border: none;
      padding: 0;
      background: #111318;
      border-radius: 8px;
      overflow: hidden;
      position: relative;
    }
    .gallery-item img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      pointer-events: none;
    }
    .gallery-item video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      pointer-events: none;
    }
    .gallery-item .gallery-video-placeholder {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #171a22;
      color: #a1a1aa;
      font-size: 24px;
      pointer-events: none;
    }
    .gallery-item time {
      position: absolute;
      left: 6px;
      bottom: 5px;
      font-size: 11px;
      color: #f9fafb;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
      z-index: 2;
    }
    .gallery-item .media-tag {
      position: absolute;
      top: 6px;
      right: 6px;
      background: rgba(0, 0, 0, 0.62);
      color: #f3f4f6;
      font-size: 10px;
      line-height: 1;
      padding: 3px 5px;
      border-radius: 8px;
      letter-spacing: 0.04em;
      z-index: 2;
    }

    .media-viewer {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.9);
      z-index: 130;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: calc(env(safe-area-inset-top) + 10px) 12px calc(env(safe-area-inset-bottom) + 10px);
    }
    .media-viewer-panel {
      width: 100%;
      max-width: 410px;
      height: 100%;
      max-height: 96dvh;
      background: #1a1b20;
      border: 1px solid #2a2c34;
      border-radius: 30px;
      padding: 10px 10px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .media-viewer-top {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 42px;
      position: relative;
    }
    .media-viewer-title {
      color: #f3f4f6;
      font-size: 21px;
      font-weight: 600;
      letter-spacing: -0.2px;
    }
    .media-viewer-close {
      border: none;
      background: rgba(35, 37, 45, 0.95);
      color: #f4f4f5;
      width: 64px;
      height: 40px;
      border-radius: 20px;
      font-size: 20px;
      line-height: 1;
      position: absolute;
      right: 0;
      top: 1px;
    }
    .media-viewer-meta {
      color: #a1a1aa;
      font-size: 13px;
      font-weight: 500;
    }
    .media-viewer-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 30px;
      padding: 0 4px;
      color: #a1a1aa;
      font-size: 13px;
    }
    .media-viewer-source {
      color: #a1a1aa;
      font-size: 13px;
      font-weight: 500;
    }
    .media-viewer-index {
      text-align: center;
      color: #a1a1aa;
      font-size: 13px;
      line-height: 1.2;
      min-height: 20px;
    }
    .media-viewer-stage {
      flex: 1;
      min-height: 0;
      border-radius: 0;
      background: #080808;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .media-viewer-stage img,
    .media-viewer-stage video {
      width: 100%;
      height: 100%;
      object-fit: contain;
      background: #080808;
    }
    .media-viewer-stage .video-preview-overlay {
      position: absolute;
      inset: 0;
      z-index: 2;
      pointer-events: none;
      object-fit: contain;
      background: #080808;
    }
    .media-viewer-stage .video-fallback-copy {
      position: absolute;
      left: 12px;
      right: 12px;
      bottom: 12px;
      text-align: center;
      color: #d4d4d8;
      font-size: 12px;
      line-height: 1.3;
      background: rgba(10, 10, 10, 0.72);
      border-radius: 10px;
      padding: 8px;
    }
    .media-viewer-stage .video-preview-unavailable {
      color: #a1a1aa;
      font-size: 13px;
      text-align: center;
      padding: 0 20px;
      line-height: 1.35;
    }
    .media-viewer-verify {
      min-height: 54px;
      border: none;
      border-radius: 15px;
      background: #478adf;
      color: #eff6ff;
      font-size: 16px;
      font-weight: 600;
    }
    .media-viewer-delete {
      min-height: 54px;
      border: none;
      border-radius: 15px;
      background: #32343c;
      color: #ef4444;
      font-size: 16px;
      font-weight: 600;
    }

    .profile-scroll {
      padding-bottom: 6px;
    }
    .card {
      background: #1a1b20;
      border: 1px solid #23262f;
      border-radius: 22px;
      padding: 16px;
      margin: 12px 0;
    }
    .upgrade-title {
      display: flex;
      align-items: center;
      gap: 10px;
      color: #f4f4f5;
      font-size: 17px;
      font-weight: 600;
      margin-bottom: 10px;
      line-height: 1.05;
    }
    .upgrade-title .icon {
      color: #3b82f6;
      width: 22px;
      height: 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .upgrade-title .icon .icon-svg {
      width: 100%;
      height: 100%;
    }
    .benefit {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: #9ca3af;
      margin-bottom: 5px;
    }
    .benefit .tick {
      color: #4ade80;
      font-size: 13px;
    }
    .upgrade-btn {
      margin-top: 12px;
      width: 100%;
      min-height: 46px;
      border-radius: 999px;
      border: none;
      background: #478adf;
      color: #fff;
      font-size: 16px;
      font-weight: 600;
    }
    .profile-head {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .profile-avatar {
      width: 66px;
      height: 66px;
      border-radius: 33px;
      background: linear-gradient(145deg, #60a5fa, #3b82f6);
      display: flex;
      align-items: center;
      justify-content: center;
      color: #dbeafe;
      font-size: 34px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .profile-user-title {
      font-size: 19px;
      line-height: 1.12;
      color: #f4f4f5;
      font-weight: 600;
      letter-spacing: -0.4px;
      margin: 0;
    }
    .profile-user-sub {
      margin: 4px 0 0;
      color: #71717a;
      font-size: 14px;
    }
    .section-label {
      margin: 16px 10px 7px;
      color: #71717a;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.2px;
    }
    .list-card {
      background: #1a1b20;
      border: 1px solid #23262f;
      border-radius: 18px;
      overflow: hidden;
      margin-bottom: 14px;
    }
    .list-row {
      min-height: 48px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 0 14px;
      font-size: 15px;
      color: #e5e7eb;
      border-bottom: 1px solid #2a2c34;
    }
    .list-row:last-child {
      border-bottom: none;
    }
    .list-row .left {
      display: inline-flex;
      align-items: center;
      gap: 10px;
    }
    .list-row .icon {
      width: 18px;
      height: 18px;
      text-align: center;
      color: #3b82f6;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .list-row .icon .icon-svg {
      width: 100%;
      height: 100%;
    }
    .list-row .value {
      color: #a1a1aa;
    }
    .list-row .chev {
      color: #4b5563;
      font-size: 13px;
    }
    .list-row.link-row {
      color: #3b82f6;
      text-decoration: none;
    }
    .list-row.danger {
      color: #ef4444;
    }
    .row-btn {
      width: 100%;
      border: none;
      background: transparent;
      text-align: left;
      padding: 0;
      margin: 0;
      font: inherit;
      color: inherit;
    }

    .tabbar {
      position: absolute;
      left: 0;
      right: 0;
      bottom: calc(env(safe-area-inset-bottom) + 8px);
      display: flex;
      justify-content: center;
      pointer-events: none;
      z-index: 50;
    }
    .tabbar-pill {
      pointer-events: auto;
      width: calc(100% - 32px);
      max-width: 360px;
      background: #111318;
      border: 1px solid #2a2c34;
      border-radius: 30px;
      padding: 6px;
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }
    .tab-btn {
      border: none;
      border-radius: 23px;
      min-height: 48px;
      background: transparent;
      color: #d4d4d8;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 3px;
      font-size: 11px;
      font-weight: 600;
    }
    .tab-btn .icon {
      width: 22px;
      height: 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .tab-btn .icon .icon-svg {
      width: 100%;
      height: 100%;
    }
    .tab-btn.active {
      background: #3f3f46;
      color: #60a5fa;
    }

    @media (max-width: 380px) {
      .welcome-screen { padding-left: 16px; padding-right: 16px; }
      .hero h1 { font-size: 36px; }
      .page-title, .page-header-row h2 { font-size: 38px; }
      .empty-state h3 { font-size: 22px; }
    }
    @media (max-height: 740px) {
      .hero { margin-top: 6px; }
      .onboarding-stack { gap: 22px; }
      .feature-list { gap: 14px; }
      .capture-top-row { margin-top: 0; }
      .tabbar-pill { padding-top: 4px; padding-bottom: 4px; }
      .tab-btn { min-height: 44px; }
      .mode-row { font-size: 15px; }
    }
    button:disabled {
      opacity: 0.65;
      cursor: default;
    }
  </style>
</head>
<body class="upload-page">
  <main class="mobile-shell">
    <section id="welcomeScreen" class="welcome-screen">
      <div class="onboarding-stack">
        <div class="hero">
          <div class="shield-mark" aria-hidden="true"></div>
          <h1>ProveIT</h1>
          <p class="tagline">Authentic captures, verified.</p>
        </div>

        <div class="feature-list">
          <div class="feature-row">
            <svg class="feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 8h3l1.5-2h7L17.5 8H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"></path>
              <circle cx="12" cy="14" r="3.2"></circle>
            </svg>
            <div class="feature-copy">
              <strong>Capture moments</strong>
              <p>Take photos with cryptographic proof of authenticity</p>
            </div>
          </div>

          <div class="feature-row">
            <svg class="feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m12 2 2.4 2.4 3.4-.4.4 3.4L20.6 10l-2.4 2 0.4 3.6-3.4.4L12 18.4l-3.2-2.4-3.4-.4.4-3.6L3.4 10l2.4-2.6.4-3.4 3.4.4L12 2z"></path>
              <path d="m8.8 11.9 2.2 2.2 4.1-4.3"></path>
            </svg>
            <div class="feature-copy">
              <strong>Verify instantly</strong>
              <p>Each capture gets a unique 3-word verification code</p>
            </div>
          </div>

          <div class="feature-row">
            <svg class="feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 15V3"></path>
              <path d="m8 7 4-4 4 4"></path>
              <rect x="4" y="13" width="16" height="8" rx="2"></rect>
            </svg>
            <div class="feature-copy">
              <strong>Share proof</strong>
              <p>Anyone can verify your photos are unaltered</p>
            </div>
          </div>
        </div>

        <div class="onboarding-actions">
          <button id="continueAnonButton" class="primary-btn">Get Started</button>
          <div id="welcomeStatus" class="welcome-status"></div>
        </div>
      </div>
    </section>

    <section id="appShell" class="app-shell hidden">
      <div id="appContent" class="app-content">
        <section id="captureTab" class="tab-screen active">
          <div class="capture-layout">
            <div class="capture-top-row">
              <button id="flashToggleButton" class="capture-icon-btn" aria-label="Toggle flash">
                <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M13 2 4 14h6l-1 8 9-12h-6l1-8Z"></path>
                </svg>
              </button>
              <div class="verified-pill"><span class="dot">●</span><span>Verified Capture</span></div>
              <div style="width:34px;"></div>
            </div>

            <div class="camera-frame">
              <video id="cameraPreview" autoplay playsinline muted></video>
              <img id="cameraStillPreview" class="camera-still hidden" alt="Latest capture preview" />
              <div id="cameraFallback" class="camera-fallback hidden">
                <strong>Live camera preview unavailable</strong>
                <span id="cameraFallbackMessage">Tap the shutter button to open your iPhone camera.</span>
              </div>
              <div id="cameraFlash" class="camera-flash"></div>
            </div>
            <input id="captureFileInput" class="capture-file-input" type="file" accept="image/*" capture="environment" />

            <div class="zoom-row">
              <button type="button" class="zoom-chip" data-zoom="0.5">.5</button>
              <button type="button" class="zoom-chip active" data-zoom="1">1</button>
              <button type="button" class="zoom-chip" data-zoom="2">2</button>
              <button type="button" class="zoom-chip" data-zoom="5">5</button>
            </div>

            <div class="mode-row">
              <button id="modePhotoButton" type="button" class="mode-toggle active">PHOTO</button>
              <button id="modeVideoButton" type="button" class="mode-toggle inactive">VIDEO</button>
            </div>

            <div class="capture-controls">
              <button id="openGalleryFromCamera" class="left-thumb-btn" aria-label="Open captures">
                <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect x="3" y="5" width="18" height="14" rx="3"></rect>
                  <circle cx="8" cy="10" r="1.5"></circle>
                  <path d="m21 15-4.5-4.5L8 19"></path>
                </svg>
              </button>
              <button id="shutterButton" class="shutter-btn" aria-label="Take photo"></button>
              <button id="flipCameraButton" class="flip-btn" aria-label="Switch camera">
                <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 7h11a5 5 0 1 1-4.6 7"></path>
                  <path d="m11 4 4 3-4 3"></path>
                  <path d="M20 17H9a5 5 0 1 1 4.6-7"></path>
                  <path d="m13 20-4-3 4-3"></path>
                </svg>
              </button>
            </div>
            <div id="captureStatus" class="capture-status"></div>
          </div>
        </section>

        <section id="galleryTab" class="tab-screen">
          <div class="page-header-row">
            <h2>My Captures</h2>
            <button id="sortCapturesButton" class="circle-icon-btn" aria-label="Sort captures">
              <svg id="sortCapturesIcon" class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M8 4v16"></path>
                <path d="m5 7 3-3 3 3"></path>
                <path d="M16 20V4"></path>
                <path d="m13 17 3 3 3-3"></path>
              </svg>
            </button>
          </div>
          <div id="galleryEmptyState" class="empty-state">
            <div class="camera-outline">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 8h3l1.5-2h7L17.5 8H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"></path>
                <circle cx="12" cy="14" r="3.2"></circle>
              </svg>
            </div>
            <h3>No Captures Yet</h3>
            <p>Start capturing verified moments with the camera.</p>
            <button id="emptyOpenCameraButton" class="empty-open-camera">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 8h3l1.5-2h7L17.5 8H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"></path>
                <circle cx="12" cy="14" r="3.2"></circle>
              </svg>
              <span>Open Camera</span>
            </button>
          </div>
          <div id="galleryGrid" class="gallery-grid hidden"></div>
        </section>

        <section id="profileTab" class="tab-screen">
          <div class="profile-scroll">
            <h2 class="page-title">Profile</h2>

            <div id="profileUpgradeCard" class="card">
              <div class="upgrade-title">
                <span class="icon">
                  <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="9" cy="9" r="2.8"></circle>
                    <path d="M4.8 17.5c.8-2.3 2.4-3.4 4.2-3.4 1.9 0 3.5 1.1 4.2 3.4"></path>
                    <circle cx="16.5" cy="9.3" r="2.2"></circle>
                    <path d="M13.7 17.2c.5-1.4 1.7-2.7 3.5-2.7"></path>
                  </svg>
                </span>
                <span>Create an Account</span>
              </div>
              <div class="benefit"><span class="tick">●</span><span>Your identity shown on verification pages</span></div>
              <div class="benefit"><span class="tick">●</span><span>Link captures to your profile</span></div>
              <div class="benefit"><span class="tick">●</span><span>Access your captures on any device</span></div>
              <button id="profileCreateAccountButton" class="upgrade-btn">Create Account</button>
            </div>

            <div class="card">
              <div class="profile-head">
                <div class="profile-avatar" id="profileAvatar">?</div>
                <div>
                  <h3 id="profileName" class="profile-user-title">Anonymous User</h3>
                  <p id="profileSubtext" class="profile-user-sub">No account linked</p>
                </div>
              </div>
            </div>

            <div class="section-label">Statistics</div>
            <div class="list-card">
              <div class="list-row">
                <span>Verified</span>
                <span id="profileVerifiedCount" class="value">0</span>
              </div>
              <div class="list-row">
                <span>Member Since</span>
                <span id="profileMemberSince" class="value">Unknown</span>
              </div>
            </div>

            <div class="section-label">Settings</div>
            <div class="list-card">
              <button class="row-btn" id="openPrivacyButton">
                <div class="list-row">
                  <span class="left">
                    <span class="icon">
                      <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <rect x="5" y="10" width="14" height="10" rx="2"></rect>
                        <path d="M8 10V7a4 4 0 1 1 8 0v3"></path>
                      </svg>
                    </span>
                    <span>Privacy</span>
                  </span>
                  <span class="chev">›</span>
                </div>
              </button>
              <button class="row-btn" id="openAppearanceButton">
                <div class="list-row">
                  <span class="left">
                    <span class="icon">
                      <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="m14.8 5.2 4 4"></path>
                        <path d="m3.7 20.3 5.5-1.5 9.3-9.3a1.8 1.8 0 0 0 0-2.6l-1.4-1.4a1.8 1.8 0 0 0-2.6 0l-9.3 9.3z"></path>
                      </svg>
                    </span>
                    <span>Appearance</span>
                  </span>
                  <span class="chev">›</span>
                </div>
              </button>
            </div>

            <div class="section-label">About</div>
            <div class="list-card">
              <div class="list-row">
                <span>Version</span>
                <span class="value">1.0</span>
              </div>
              <a class="list-row link-row" href="/privacy" target="_blank" rel="noopener">
                <span class="left">
                  <span class="icon">
                    <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M8 3h7l4 4v14H5V3z"></path>
                      <path d="M15 3v5h4"></path>
                    </svg>
                  </span>
                  <span>Privacy Policy</span>
                </span>
              </a>
              <a class="list-row link-row" href="/terms" target="_blank" rel="noopener">
                <span class="left">
                  <span class="icon">
                    <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M8 3h7l4 4v14H5V3z"></path>
                      <path d="M15 3v5h4"></path>
                    </svg>
                  </span>
                  <span>Terms of Service</span>
                </span>
              </a>
              <button class="row-btn" id="openHelpButton">
                <div class="list-row">
                  <span class="left">
                    <span class="icon">
                      <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="9"></circle>
                        <path d="M9.4 9.2a2.8 2.8 0 0 1 5.1 1.5c0 1.7-2.2 2.1-2.2 3.6"></path>
                        <circle cx="12" cy="16.8" r="0.9" fill="currentColor" stroke="none"></circle>
                      </svg>
                    </span>
                    <span>Help &amp; Support</span>
                  </span>
                  <span class="chev">›</span>
                </div>
              </button>
            </div>

            <div class="list-card">
              <button id="profileCreateAccountInlineButton" class="row-btn">
                <div class="list-row link-row">
                  <span class="left">
                    <span class="icon">
                      <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="9" cy="9" r="2.8"></circle>
                        <path d="M4.8 17.5c.8-2.3 2.4-3.4 4.2-3.4 1.9 0 3.5 1.1 4.2 3.4"></path>
                        <circle cx="16.5" cy="9.3" r="2.2"></circle>
                        <path d="M13.7 17.2c.5-1.4 1.7-2.7 3.5-2.7"></path>
                      </svg>
                    </span>
                    <span>Create Account</span>
                  </span>
                </div>
              </button>
              <button id="resetAppButton" class="row-btn">
                <div class="list-row danger">
                  <span class="left">
                    <span class="icon">
                      <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M4 12a8 8 0 1 0 2.3-5.7"></path>
                        <path d="M4 4v5h5"></path>
                      </svg>
                    </span>
                    <span>Reset App</span>
                  </span>
                </div>
              </button>
            </div>
          </div>
        </section>
      </div>

      <nav class="tabbar" aria-label="Main tabs">
        <div class="tabbar-pill">
          <button id="tabButtonCapture" class="tab-btn active" data-tab="capture">
            <span class="icon">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M4 8h3l1.5-2h7L17.5 8H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"></path>
                <circle cx="12" cy="14" r="3.2"></circle>
              </svg>
            </span>
            <span>Capture</span>
          </button>
          <button id="tabButtonGallery" class="tab-btn" data-tab="gallery">
            <span class="icon">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="3"></rect>
                <circle cx="8" cy="10" r="1.5"></circle>
                <path d="m21 15-4.5-4.5L8 19"></path>
              </svg>
            </span>
            <span>My Captures</span>
          </button>
          <button id="tabButtonProfile" class="tab-btn" data-tab="profile">
            <span class="icon">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="8.5" r="3.3"></circle>
                <path d="M5.2 19.2C6.4 15.8 8.8 14 12 14s5.6 1.8 6.8 5.2"></path>
              </svg>
            </span>
            <span>Profile</span>
          </button>
        </div>
      </nav>
    </section>
  </main>

  <div id="mediaViewer" class="media-viewer hidden" role="dialog" aria-modal="true" aria-label="Capture preview">
    <div class="media-viewer-panel">
      <div class="media-viewer-top">
        <div class="media-viewer-title">Capture Details</div>
        <button id="mediaViewerCloseButton" class="media-viewer-close" type="button" aria-label="Close preview">Done</button>
      </div>
      <div id="mediaViewerStage" class="media-viewer-stage"></div>
      <div id="mediaViewerIndex" class="media-viewer-index"></div>
      <div class="media-viewer-meta-row">
        <span id="mediaViewerSource" class="media-viewer-source">Local</span>
        <span id="mediaViewerMeta" class="media-viewer-meta"></span>
      </div>
      <button id="mediaViewerVerifyButton" class="media-viewer-verify" type="button">Verify &amp; Share</button>
      <button id="mediaViewerDeleteButton" class="media-viewer-delete" type="button">Delete</button>
    </div>
  </div>

  <div id="authModal" class="auth-modal hidden" role="dialog" aria-modal="true" aria-labelledby="authModalTitle">
    <div class="auth-sheet">
      <h2 id="authModalTitle">Sign In</h2>
      <p>Use your ProveIT account, or create one now.</p>

      <label class="field-label" for="emailInput">Email</label>
      <input id="emailInput" class="auth-input" type="text" placeholder="you@example.com" autocomplete="email" />

      <label class="field-label" for="passwordInput">Password</label>
      <input id="passwordInput" class="auth-input" type="password" placeholder="Your password" autocomplete="current-password" />

      <div class="auth-row">
        <button id="signInButton" class="sheet-btn primary">Sign In</button>
        <button id="signUpButton" class="sheet-btn secondary">Create Account</button>
      </div>
      <button id="cancelAuthButton" class="sheet-btn ghost">Cancel</button>
      <div id="authSheetStatus" class="auth-sheet-status"></div>
    </div>
  </div>

  <script${nonceAttr}>
    (function() {
      var SESSION_KEY = 'proveit.webapp.auth_session';
      var CAPTURES_KEY = 'proveit.webapp.local_captures';
      var MEMBER_SINCE_KEY = 'proveit.webapp.member_since';
      var ACTIVE_TAB_KEY = 'proveit.webapp.active_tab';
      var DEFAULT_API_BASE = ${JSON.stringify(input.initialApiBaseUrl)};
      var CANONICAL_VERIFY_BASE = ${JSON.stringify(canonicalVerifyBaseUrl)};

      var welcomeScreen = document.getElementById('welcomeScreen');
      var appShell = document.getElementById('appShell');
      var appContent = document.getElementById('appContent');
      var continueAnonButton = document.getElementById('continueAnonButton');
      var welcomeStatus = document.getElementById('welcomeStatus');

      var authModal = document.getElementById('authModal');
      var emailInput = document.getElementById('emailInput');
      var passwordInput = document.getElementById('passwordInput');
      var signInButton = document.getElementById('signInButton');
      var signUpButton = document.getElementById('signUpButton');
      var cancelAuthButton = document.getElementById('cancelAuthButton');
      var authSheetStatus = document.getElementById('authSheetStatus');

      var captureTab = document.getElementById('captureTab');
      var galleryTab = document.getElementById('galleryTab');
      var profileTab = document.getElementById('profileTab');
      var tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab-btn'));

      var flashToggleButton = document.getElementById('flashToggleButton');
      var openGalleryFromCamera = document.getElementById('openGalleryFromCamera');
      var shutterButton = document.getElementById('shutterButton');
      var flipCameraButton = document.getElementById('flipCameraButton');
      var zoomChips = Array.prototype.slice.call(document.querySelectorAll('.zoom-chip'));
      var modePhotoButton = document.getElementById('modePhotoButton');
      var modeVideoButton = document.getElementById('modeVideoButton');
      var captureStatus = document.getElementById('captureStatus');
      var cameraPreview = document.getElementById('cameraPreview');
      var cameraStillPreview = document.getElementById('cameraStillPreview');
      var cameraFallback = document.getElementById('cameraFallback');
      var cameraFallbackMessage = document.getElementById('cameraFallbackMessage');
      var cameraFlash = document.getElementById('cameraFlash');
      var captureFileInput = document.getElementById('captureFileInput');

      var sortCapturesButton = document.getElementById('sortCapturesButton');
      var sortCapturesIcon = document.getElementById('sortCapturesIcon');
      var galleryEmptyState = document.getElementById('galleryEmptyState');
      var galleryGrid = document.getElementById('galleryGrid');
      var emptyOpenCameraButton = document.getElementById('emptyOpenCameraButton');

      var profileUpgradeCard = document.getElementById('profileUpgradeCard');
      var profileCreateAccountButton = document.getElementById('profileCreateAccountButton');
      var profileCreateAccountInlineButton = document.getElementById('profileCreateAccountInlineButton');
      var profileAvatar = document.getElementById('profileAvatar');
      var profileName = document.getElementById('profileName');
      var profileSubtext = document.getElementById('profileSubtext');
      var profileVerifiedCount = document.getElementById('profileVerifiedCount');
      var profileMemberSince = document.getElementById('profileMemberSince');
      var resetAppButton = document.getElementById('resetAppButton');
      var mediaViewer = document.getElementById('mediaViewer');
      var mediaViewerStage = document.getElementById('mediaViewerStage');
      var mediaViewerMeta = document.getElementById('mediaViewerMeta');
      var mediaViewerIndex = document.getElementById('mediaViewerIndex');
      var mediaViewerSource = document.getElementById('mediaViewerSource');
      var mediaViewerCloseButton = document.getElementById('mediaViewerCloseButton');
      var mediaViewerVerifyButton = document.getElementById('mediaViewerVerifyButton');
      var mediaViewerDeleteButton = document.getElementById('mediaViewerDeleteButton');

      var sessionState = null;
      var captures = [];
      var sortNewestFirst = true;
      var activeTab = 'capture';
      var mediaStream = null;
      var usingFrontCamera = false;
      var usingFileCaptureFallback = false;
      var memberSinceIso = null;
      var activeZoom = 1;
      var captureMode = 'photo';
      var mediaRecorder = null;
      var pendingVideoChunks = [];
      var recordingTickTimer = null;
      var recordingStartedAt = null;
      var lastRecordingPreviewDataUrl = '';
      var activeMediaViewerCaptureId = null;
      var verifyingCaptureId = null;
      var generatingPreviewByCaptureId = {};
      var GALLERY_ICON_SVG = "<svg class='icon-svg' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><rect x='3' y='5' width='18' height='14' rx='3'></rect><circle cx='8' cy='10' r='1.5'></circle><path d='m21 15-4.5-4.5L8 19'></path></svg>";
      var ALLOWED_VERIFY_MIME_TYPES = {
        'image/jpeg': true,
        'image/png': true,
        'image/heic': true,
        'image/heif': true,
        'image/webp': true,
        'video/mp4': true,
        'video/quicktime': true,
        'video/mov': true
      };

      function sanitizeCaptureDate(rawIso) {
        if (typeof rawIso !== 'string' || !rawIso) return new Date().toISOString();
        var parsed = new Date(rawIso);
        if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
        return parsed.toISOString();
      }

      function normalizeCaptureRecord(raw) {
        if (!raw || typeof raw !== 'object' || typeof raw.dataUrl !== 'string' || !raw.dataUrl) {
          return null;
        }
        var mediaType = raw.mediaType === 'video' ? 'video' : 'photo';
        var defaultMime = mediaType === 'video' ? 'video/mp4' : 'image/jpeg';
        var normalizedMime = typeof raw.mimeType === 'string' && raw.mimeType ? raw.mimeType : defaultMime;
        var normalized = {
          id: typeof raw.id === 'string' && raw.id ? raw.id : String(Date.now()) + '-' + Math.random().toString(16).slice(2),
          createdAt: sanitizeCaptureDate(raw.createdAt),
          mediaType: mediaType,
          mimeType: normalizedMime,
          dataUrl: raw.dataUrl,
          previewDataUrl: typeof raw.previewDataUrl === 'string' ? raw.previewDataUrl : '',
          durationSeconds: Number.isFinite(Number(raw.durationSeconds)) ? Number(raw.durationSeconds) : null,
          verified: !!raw.verified,
          verificationStatus: typeof raw.verificationStatus === 'string' && raw.verificationStatus
            ? raw.verificationStatus
            : (raw.verified ? 'verified' : 'local'),
          verificationId: typeof raw.verificationId === 'string' ? raw.verificationId : '',
          fileHash: typeof raw.fileHash === 'string' ? raw.fileHash : '',
          fileUrl: typeof raw.fileUrl === 'string' ? raw.fileUrl : '',
          wordCode: typeof raw.wordCode === 'string' ? raw.wordCode : '',
          c2paWarning: typeof raw.c2paWarning === 'string' ? raw.c2paWarning : '',
          trustLevel: typeof raw.trustLevel === 'string' ? raw.trustLevel : '',
          trustLabel: typeof raw.trustLabel === 'string' ? raw.trustLabel : ''
        };
        if (mediaType === 'photo' && normalized.previewDataUrl.indexOf('data:image/') !== 0) {
          normalized.previewDataUrl = normalized.dataUrl;
        }
        return normalized;
      }

      function getCapturePreviewDataUrl(capture) {
        if (!capture) return '';
        if (capture.mediaType === 'video') {
          return (typeof capture.previewDataUrl === 'string' && capture.previewDataUrl.indexOf('data:image/') === 0)
            ? capture.previewDataUrl
            : '';
        }
        return typeof capture.dataUrl === 'string' ? capture.dataUrl : '';
      }

      function captureExtensionFromMime(mimeType, mediaType) {
        if (typeof mimeType !== 'string') return mediaType === 'video' ? 'mov' : 'jpg';
        var normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
        if (normalizedMime === 'image/png') return 'png';
        if (normalizedMime === 'image/webp') return 'webp';
        if (normalizedMime === 'image/heic' || normalizedMime === 'image/heif') return 'heic';
        if (normalizedMime === 'video/mp4') return 'mp4';
        if (normalizedMime === 'video/quicktime' || normalizedMime === 'video/mov') return 'mov';
        return mediaType === 'video' ? 'mov' : 'jpg';
      }

      function buildCaptureFileName(capture, fallbackWordCode, overrideMimeType) {
        var effectiveMimeType = (typeof overrideMimeType === 'string' && overrideMimeType)
          ? overrideMimeType
          : capture.mimeType;
        var ext = captureExtensionFromMime(effectiveMimeType, capture.mediaType);
        var code = (typeof fallbackWordCode === 'string' && fallbackWordCode) || capture.wordCode || '';
        if (code) {
          return 'ProveIT-' + code.replace(/[^a-z0-9]+/ig, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') + '.' + ext;
        }
        var baseId = (capture.id || 'capture').replace(/[^a-z0-9_-]+/ig, '-');
        return baseId + '.' + ext;
      }

      function createVideoPreviewFromBlob(videoBlob) {
        return new Promise(function(resolve) {
          if (!videoBlob || !(videoBlob instanceof Blob) || videoBlob.size <= 0) {
            resolve(null);
            return;
          }
          var video = document.createElement('video');
          var isDone = false;
          var objectUrl = URL.createObjectURL(videoBlob);
          var timeoutHandle = setTimeout(function() {
            finalize(null);
          }, 4500);

          function finalize(result) {
            if (isDone) return;
            isDone = true;
            clearTimeout(timeoutHandle);
            video.pause();
            video.removeAttribute('src');
            try {
              video.load();
            } catch (_loadErr) {
              // noop
            }
            URL.revokeObjectURL(objectUrl);
            resolve(result);
          }

          function captureFrame() {
            if (!video.videoWidth || !video.videoHeight) {
              finalize(null);
              return;
            }
            var maxSide = 640;
            var scale = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
            var targetWidth = Math.max(1, Math.round(video.videoWidth * scale));
            var targetHeight = Math.max(1, Math.round(video.videoHeight * scale));
            var canvas = document.createElement('canvas');
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            var ctx = canvas.getContext('2d');
            if (!ctx) {
              finalize(null);
              return;
            }
            ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
            var preview = '';
            try {
              preview = canvas.toDataURL('image/jpeg', 0.82);
            } catch (_previewErr) {
              preview = '';
            }
            if (!preview) {
              finalize(null);
              return;
            }
            finalize({
              previewDataUrl: preview,
              durationSeconds: Number.isFinite(video.duration) ? Math.max(0, video.duration) : null
            });
          }

          var didAttemptSeekCapture = false;
          video.preload = 'auto';
          video.muted = true;
          video.playsInline = true;
          video.addEventListener('loadedmetadata', function() {
            var duration = Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0;
            var targetTime = duration > 0.6 ? Math.min(Math.max(0.2, duration * 0.2), 1.2) : 0;
            if (targetTime <= 0.01) {
              didAttemptSeekCapture = true;
              captureFrame();
              return;
            }
            didAttemptSeekCapture = true;
            video.addEventListener('seeked', function() {
              captureFrame();
            }, { once: true });
            try {
              video.currentTime = targetTime;
            } catch (_seekErr) {
              captureFrame();
            }
          }, { once: true });
          video.addEventListener('loadeddata', function() {
            if (didAttemptSeekCapture) return;
            captureFrame();
          }, { once: true });
          video.addEventListener('error', function() {
            finalize(null);
          }, { once: true });
          video.src = objectUrl;
          video.load();
        });
      }

      async function createVideoPreviewFromDataUrl(dataUrl) {
        try {
          var blob = await dataUrlToBlob(dataUrl);
          return createVideoPreviewFromBlob(blob);
        } catch (_err) {
          return null;
        }
      }

      function ensureVideoPreview(capture) {
        if (!capture || capture.mediaType !== 'video' || !capture.dataUrl) return;
        if (capture.previewDataUrl && capture.previewDataUrl.indexOf('data:image/') === 0) return;
        if (generatingPreviewByCaptureId[capture.id]) return;
        generatingPreviewByCaptureId[capture.id] = true;

        createVideoPreviewFromDataUrl(capture.dataUrl).then(function(result) {
          if (!result || !result.previewDataUrl) return;
          var nextCapture = findCaptureById(capture.id);
          if (!nextCapture) return;
          var changed = false;
          if (!nextCapture.previewDataUrl) {
            nextCapture.previewDataUrl = result.previewDataUrl;
            changed = true;
          }
          if (!Number.isFinite(nextCapture.durationSeconds) && Number.isFinite(result.durationSeconds)) {
            nextCapture.durationSeconds = result.durationSeconds;
            changed = true;
          }
          if (!changed) return;
          saveCaptures();
          renderGallery();
          updateThumbnailButton();
          if (activeMediaViewerCaptureId === nextCapture.id) {
            openMediaViewer(nextCapture.id);
          }
        }).catch(function() {
          // best-effort preview generation
        }).finally(function() {
          delete generatingPreviewByCaptureId[capture.id];
        });
      }

      function normalizeApiBase(raw) {
        try {
          var parsed = new URL(raw);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
          return parsed.origin;
        } catch (_err) {
          return null;
        }
      }

      function getApiBase() {
        return normalizeApiBase(DEFAULT_API_BASE) || window.location.origin;
      }

      function setStatus(element, message, kind, baseClass) {
        element.textContent = message;
        element.className = (baseClass || 'welcome-status') + (kind ? (' ' + kind) : '');
      }

      function isRecordingVideo() {
        return !!(mediaRecorder && mediaRecorder.state === 'recording');
      }

      function formatElapsed(seconds) {
        var safeSeconds = Math.max(0, Math.floor(seconds));
        var mm = String(Math.floor(safeSeconds / 60)).padStart(2, '0');
        var ss = String(safeSeconds % 60).padStart(2, '0');
        return mm + ':' + ss;
      }

      function updateRecordingStatusTick() {
        if (!recordingStartedAt || !isRecordingVideo()) return;
        var elapsed = Math.floor((Date.now() - recordingStartedAt) / 1000);
        setStatus(captureStatus, 'Recording ' + formatElapsed(elapsed), undefined, 'capture-status');
      }

      function updateShutterAppearance() {
        var isRecording = isRecordingVideo();
        shutterButton.classList.toggle('recording', isRecording);
        shutterButton.setAttribute('aria-label', isRecording ? 'Stop recording' : (captureMode === 'video' ? 'Start recording' : 'Take photo'));
      }

      function updateCaptureModeUi() {
        var isPhoto = captureMode === 'photo';
        modePhotoButton.classList.toggle('active', isPhoto);
        modePhotoButton.classList.toggle('inactive', !isPhoto);
        modeVideoButton.classList.toggle('active', !isPhoto);
        modeVideoButton.classList.toggle('inactive', isPhoto);
        updateShutterAppearance();
      }

      function applyPreviewZoom() {
        var effectiveScale = activeZoom > 1 ? activeZoom : 1;
        var scaleValue = String(effectiveScale);
        cameraPreview.style.transform = 'scale(' + scaleValue + ')';
        cameraStillPreview.style.transform = 'scale(' + scaleValue + ')';
        cameraPreview.style.objectFit = 'cover';
        cameraStillPreview.style.objectFit = 'cover';
      }

      async function applyHardwareZoomIfSupported() {
        if (!mediaStream) return false;
        var tracks = mediaStream.getVideoTracks ? mediaStream.getVideoTracks() : [];
        if (!tracks.length) return false;
        var track = tracks[0];
        if (!track || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
          return false;
        }

        var capabilities = track.getCapabilities();
        var zoomCaps = capabilities && capabilities.zoom;
        if (!zoomCaps || typeof zoomCaps.min !== 'number' || typeof zoomCaps.max !== 'number') {
          return false;
        }

        var target = activeZoom;
        if (activeZoom < 1) {
          if (zoomCaps.min < 1) {
            target = Math.max(zoomCaps.min, activeZoom);
          } else {
            target = zoomCaps.min;
          }
        } else {
          target = Math.min(zoomCaps.max, Math.max(zoomCaps.min, activeZoom));
        }

        try {
          await track.applyConstraints({
            advanced: [{ zoom: target }]
          });
          return true;
        } catch (_err) {
          return false;
        }
      }

      function setZoomLevel(nextZoom) {
        if (!Number.isFinite(nextZoom) || nextZoom <= 0) return;
        activeZoom = nextZoom;
        zoomChips.forEach(function(chip) {
          var value = Number(chip.getAttribute('data-zoom') || '1');
          chip.classList.toggle('active', Math.abs(value - activeZoom) < 0.001);
        });
        applyPreviewZoom();
        applyHardwareZoomIfSupported();
      }

      function setCaptureMode(nextMode) {
        if (nextMode !== 'photo' && nextMode !== 'video') return;
        if (captureMode === nextMode) return;
        if (isRecordingVideo()) {
          stopVideoRecording();
        }
        captureMode = nextMode;
        setCaptureInputFacingMode();
        updateCaptureModeUi();
      }

      function pickSupportedRecordingMimeType() {
        if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
        var candidates = [
          'video/mp4;codecs=h264',
          'video/mp4',
          'video/quicktime'
        ];
        for (var i = 0; i < candidates.length; i += 1) {
          if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
        }
        return '';
      }

      function convertBlobToDataUrl(blob) {
        return new Promise(function(resolve, reject) {
          var reader = new FileReader();
          reader.onload = function() {
            if (typeof reader.result === 'string') {
              resolve(reader.result);
            } else {
              reject(new Error('Unable to read media blob.'));
            }
          };
          reader.onerror = function() {
            reject(new Error('Unable to read media blob.'));
          };
          reader.readAsDataURL(blob);
        });
      }

      function formatDate(dateIso) {
        if (!dateIso) return 'Unknown';
        var date = new Date(dateIso);
        if (Number.isNaN(date.getTime())) return 'Unknown';
        return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
      }

      function estimateDataUrlSizeBytes(dataUrl) {
        if (!dataUrl || dataUrl.indexOf('data:') !== 0) return 0;
        var parts = dataUrl.split(',');
        if (parts.length < 2 || !parts[1]) return 0;
        var base64 = parts[1];
        var padding = 0;
        if (base64.endsWith('==')) padding = 2;
        else if (base64.endsWith('=')) padding = 1;
        return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
      }

      function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
        if (bytes < 1024) return bytes + ' B';
        var kb = bytes / 1024;
        if (kb < 1024) return kb.toFixed(1) + ' KB';
        var mb = kb / 1024;
        return mb.toFixed(1) + ' MB';
      }

      function getSortedCaptures() {
        var sorted = captures.slice();
        sorted.sort(function(a, b) {
          return sortNewestFirst
            ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            : new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        });
        return sorted;
      }

      function saveSession(session) {
        sessionState = session;
        localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      }

      function clearSession() {
        sessionState = null;
        localStorage.removeItem(SESSION_KEY);
      }

      function loadSession() {
        var raw = localStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        try {
          sessionState = JSON.parse(raw);
          return sessionState;
        } catch (_err) {
          clearSession();
          return null;
        }
      }

      function loadCaptures() {
        var raw = localStorage.getItem(CAPTURES_KEY);
        if (!raw) {
          captures = [];
          return;
        }
        try {
          var parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) {
            captures = [];
            return;
          }
          captures = parsed.map(normalizeCaptureRecord).filter(function(item) {
            return !!item;
          });
          captures.forEach(function(item) {
            if (item.mediaType === 'video') ensureVideoPreview(item);
          });
          saveCaptures();
        } catch (_err) {
          captures = [];
        }
      }

      function isStorageQuotaError(error) {
        if (!error) return false;
        if (error && typeof error === 'object' && 'name' in error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
          return true;
        }
        if (error && typeof error === 'object' && 'code' in error && (error.code === 22 || error.code === 1014)) {
          return true;
        }
        return false;
      }

      function saveCaptures() {
        var payload = JSON.stringify(captures);
        try {
          localStorage.setItem(CAPTURES_KEY, payload);
          return;
        } catch (err) {
          if (!isStorageQuotaError(err)) return;
        }

        // Best effort: prune oldest captures until storage write succeeds.
        while (captures.length > 0) {
          captures.pop();
          try {
            localStorage.setItem(CAPTURES_KEY, JSON.stringify(captures));
            return;
          } catch (err) {
            if (!isStorageQuotaError(err)) {
              return;
            }
          }
        }

        try {
          localStorage.removeItem(CAPTURES_KEY);
        } catch (_err) {
          // no-op
        }
      }

      function ensureMemberSince() {
        var raw = localStorage.getItem(MEMBER_SINCE_KEY);
        if (!raw) {
          raw = new Date().toISOString();
          localStorage.setItem(MEMBER_SINCE_KEY, raw);
        }
        memberSinceIso = raw;
      }

      function loadActiveTab() {
        var stored = localStorage.getItem(ACTIVE_TAB_KEY);
        if (stored === 'capture' || stored === 'gallery' || stored === 'profile') {
          activeTab = stored;
        } else {
          activeTab = 'capture';
        }
      }

      function persistActiveTab() {
        localStorage.setItem(ACTIVE_TAB_KEY, activeTab);
      }

      function isAnonymousSession() {
        return !!(sessionState && sessionState.user && sessionState.user.is_anonymous);
      }

      function openAuthModal() {
        authModal.classList.remove('hidden');
        setStatus(authSheetStatus, '', undefined, 'auth-sheet-status');
        setTimeout(function() {
          emailInput.focus();
        }, 10);
      }

      function closeAuthModal() {
        authModal.classList.add('hidden');
        setStatus(authSheetStatus, '', undefined, 'auth-sheet-status');
      }

      function showWelcomeScreen() {
        stopCamera();
        welcomeScreen.classList.remove('hidden');
        appShell.classList.add('hidden');
        scheduleOverflowSync();
      }

      function showAppShell() {
        welcomeScreen.classList.add('hidden');
        appShell.classList.remove('hidden');
        renderProfile();
        renderGallery();
        updateThumbnailButton();
        selectTab(activeTab, true);
        scheduleOverflowSync();
      }

      async function webAuth(path, body) {
        var response = await fetch(getApiBase() + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body: body ? JSON.stringify(body) : '{}'
        });

        var payload = {};
        try {
          payload = await response.json();
        } catch (_parseErr) {
          payload = {};
        }

        if (!response.ok) {
          throw new Error((payload && payload.error) ? payload.error : 'Authentication failed');
        }
        return payload;
      }

      function consumeSessionPayload(payload) {
        if (!payload || !payload.session || !payload.session.access_token) {
          throw new Error('No session returned');
        }
        saveSession(payload.session);
        ensureMemberSince();
      }

      async function refreshSessionIfNeeded(forceRefresh) {
        if (!sessionState || !sessionState.refresh_token) return;
        var nowSeconds = Math.floor(Date.now() / 1000);
        var expiresAt = Number(sessionState.expires_at || 0);
        var shouldRefresh = !!forceRefresh || !expiresAt || expiresAt <= nowSeconds + 45;
        if (!shouldRefresh) return;
        var refreshed = await webAuth('/app/auth/refresh', {
          refresh_token: sessionState.refresh_token
        });
        consumeSessionPayload(refreshed);
      }

      async function parseResponsePayload(response) {
        var payload = null;
        try {
          payload = await response.json();
        } catch (_parseErr) {
          payload = null;
        }
        return payload;
      }

      function extractResponseError(payload, fallback) {
        if (!payload || typeof payload !== 'object') return fallback;
        if (typeof payload.error === 'string' && payload.error) return payload.error;
        if (typeof payload.message === 'string' && payload.message) return payload.message;
        return fallback;
      }

      async function apiRequest(path, options, allowRefreshRetry) {
        if (!sessionState || !sessionState.access_token) {
          throw new Error('Start a session before verifying captures.');
        }
        await refreshSessionIfNeeded(false);

        var requestOptions = options || {};
        var headers = Object.assign({}, requestOptions.headers || {});
        headers.Authorization = 'Bearer ' + sessionState.access_token;
        requestOptions.headers = headers;

        var response = await fetch(getApiBase() + path, requestOptions);
        if (response.status === 401 && allowRefreshRetry !== false && sessionState && sessionState.refresh_token) {
          await refreshSessionIfNeeded(true);
          headers.Authorization = 'Bearer ' + sessionState.access_token;
          response = await fetch(getApiBase() + path, requestOptions);
        }

        var payload = await parseResponsePayload(response);
        return { response: response, payload: payload };
      }

      async function dataUrlToBlob(dataUrl) {
        if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:') !== 0) {
          throw new Error('Could not read local media for verification.');
        }
        var commaIndex = dataUrl.indexOf(',');
        if (commaIndex < 0) {
          throw new Error('Could not read local media for verification.');
        }
        var header = dataUrl.slice(5, commaIndex);
        var payload = dataUrl.slice(commaIndex + 1);
        var isBase64 = /;base64/i.test(header);
        var mimeType = header.split(';')[0] || 'application/octet-stream';

        if (isBase64) {
          var binary = atob(payload);
          var length = binary.length;
          var bytes = new Uint8Array(length);
          for (var i = 0; i < length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          return new Blob([bytes], { type: mimeType });
        }

        var decoded = decodeURIComponent(payload);
        return new Blob([decoded], { type: mimeType });
      }

      async function computeSha256Hex(blob) {
        if (!window.crypto || !window.crypto.subtle || typeof blob.arrayBuffer !== 'function') {
          return '';
        }
        var arrayBuffer = await blob.arrayBuffer();
        var digest = await window.crypto.subtle.digest('SHA-256', arrayBuffer);
        var bytes = new Uint8Array(digest);
        var hex = '';
        for (var i = 0; i < bytes.length; i += 1) {
          hex += bytes[i].toString(16).padStart(2, '0');
        }
        return hex;
      }

      function scheduleOverflowSync() {
        var runner = window.requestAnimationFrame || function(callback) {
          return window.setTimeout(callback, 16);
        };
        runner(function() {
          if (welcomeScreen && !welcomeScreen.classList.contains('hidden')) {
            welcomeScreen.classList.toggle('scrollable-y', welcomeScreen.scrollHeight > welcomeScreen.clientHeight + 2);
          }
          if (appContent && !appShell.classList.contains('hidden')) {
            var allowScroll = activeTab !== 'capture' && appContent.scrollHeight > appContent.clientHeight + 2;
            appContent.classList.toggle('scrollable-y', allowScroll);
          }
        });
      }

      function normalizePhotoShareMimeType(mimeType) {
        var normalizedMimeType = typeof mimeType === 'string'
          ? mimeType.split(';')[0].trim().toLowerCase()
          : '';
        if (normalizedMimeType === 'image/png') return 'image/png';
        return 'image/jpeg';
      }

      function canvasToBlob(canvas, mimeType, quality) {
        return new Promise(function(resolve, reject) {
          if (!canvas) {
            reject(new Error('Could not prepare photo for sharing.'));
            return;
          }
          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob(function(blob) {
              if (blob) {
                resolve(blob);
                return;
              }
              reject(new Error('Could not prepare photo for sharing.'));
            }, mimeType, quality);
            return;
          }
          try {
            var dataUrl = canvas.toDataURL(mimeType, quality);
            dataUrlToBlob(dataUrl).then(resolve).catch(reject);
          } catch (err) {
            reject(err);
          }
        });
      }

      function loadImageElement(src) {
        return new Promise(function(resolve, reject) {
          if (!src) {
            reject(new Error('Could not prepare photo for sharing.'));
            return;
          }
          var img = new Image();
          img.decoding = 'async';
          img.onload = function() {
            resolve(img);
          };
          img.onerror = function() {
            reject(new Error('Could not prepare photo for sharing.'));
          };
          img.src = src;
        });
      }

      function drawRoundedRect(ctx, x, y, width, height, radius) {
        var safeRadius = Math.max(0, Math.min(radius, Math.min(width, height) / 2));
        ctx.beginPath();
        ctx.moveTo(x + safeRadius, y);
        ctx.lineTo(x + width - safeRadius, y);
        ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
        ctx.lineTo(x + width, y + height - safeRadius);
        ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
        ctx.lineTo(x + safeRadius, y + height);
        ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
        ctx.lineTo(x, y + safeRadius);
        ctx.quadraticCurveTo(x, y, x + safeRadius, y);
        ctx.closePath();
      }

      function drawShareShieldIcon(ctx, rect) {
        var cx = rect.x + rect.width / 2;
        var top = rect.y;
        var bottom = rect.y + rect.height;
        var left = rect.x;
        var right = rect.x + rect.width;
        var width = rect.width;

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(cx, top);
        ctx.lineTo(right, top + width * 0.2);
        ctx.lineTo(right, top + width * 0.55);
        ctx.quadraticCurveTo(right, bottom - width * 0.1, cx, bottom);
        ctx.quadraticCurveTo(left, bottom - width * 0.1, left, top + width * 0.55);
        ctx.lineTo(left, top + width * 0.2);
        ctx.closePath();
        ctx.fillStyle = 'rgba(51, 204, 102, 1)';
        ctx.fill();

        ctx.beginPath();
        var checkScale = width * 0.18;
        var checkCX = cx;
        var checkCY = rect.y + rect.height / 2 + width * 0.05;
        ctx.moveTo(checkCX - checkScale * 1.2, checkCY);
        ctx.lineTo(checkCX - checkScale * 0.3, checkCY + checkScale);
        ctx.lineTo(checkCX + checkScale * 1.2, checkCY - checkScale * 0.8);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = width * 0.1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }

      async function buildWatermarkedPhotoBlob(capture) {
        if (!capture || !capture.dataUrl) {
          throw new Error('Could not prepare photo for sharing.');
        }

        var wordCode = typeof capture.wordCode === 'string' ? capture.wordCode : '';
        if (!wordCode) {
          return {
            blob: await dataUrlToBlob(capture.dataUrl),
            mimeType: normalizePhotoShareMimeType(capture.mimeType)
          };
        }

        var image = await loadImageElement(capture.dataUrl);
        var imageWidth = Math.max(1, image.naturalWidth || image.width || 0);
        var imageHeight = Math.max(1, image.naturalHeight || image.height || 0);
        var canvas = document.createElement('canvas');
        canvas.width = imageWidth;
        canvas.height = imageHeight;

        var ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not prepare photo for sharing.');
        }

        ctx.drawImage(image, 0, 0, imageWidth, imageHeight);

        var baseFontSize = imageWidth * 0.028;
        var padding = imageWidth * 0.02;
        var badgePadH = baseFontSize * 0.6;
        var badgePadV = baseFontSize * 0.45;
        var lineGap = baseFontSize * 0.15;
        var iconSize = baseFontSize * 1.3;
        var iconSpace = baseFontSize * 1.6;
        var wordFont = '700 ' + String(baseFontSize) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        var urlFont = '500 ' + String(baseFontSize * 0.55) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        var urlText = 'proveit-app.com';

        ctx.textBaseline = 'top';
        ctx.font = wordFont;
        var wordMetrics = ctx.measureText(wordCode);
        var wordWidth = wordMetrics.width;
        var wordHeight = (wordMetrics.actualBoundingBoxAscent || baseFontSize * 0.75)
          + (wordMetrics.actualBoundingBoxDescent || baseFontSize * 0.25);

        ctx.font = urlFont;
        var urlMetrics = ctx.measureText(urlText);
        var urlWidth = urlMetrics.width;
        var urlHeight = (urlMetrics.actualBoundingBoxAscent || baseFontSize * 0.42)
          + (urlMetrics.actualBoundingBoxDescent || baseFontSize * 0.18);

        var textWidth = Math.max(wordWidth, urlWidth);
        var badgeWidth = textWidth + iconSpace + badgePadH * 2;
        var badgeHeight = badgePadV * 2 + wordHeight + lineGap + urlHeight;
        var badgeX = imageWidth - badgeWidth - padding;
        var badgeY = imageHeight - badgeHeight - padding;
        var radius = 8 * (imageWidth / 400);

        ctx.save();
        drawRoundedRect(ctx, badgeX, badgeY, badgeWidth, badgeHeight, radius);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fill();
        ctx.restore();

        drawShareShieldIcon(ctx, {
          x: badgeX + badgePadH,
          y: badgeY + (badgeHeight - iconSize) / 2,
          width: iconSize,
          height: iconSize
        });

        var textX = badgeX + badgePadH + iconSpace;
        var textY = badgeY + badgePadV;

        ctx.font = wordFont;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(wordCode, textX, textY);

        ctx.font = urlFont;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.fillText(urlText, textX, textY + wordHeight + lineGap);

        var exportMimeType = normalizePhotoShareMimeType(capture.mimeType);
        var blob = await canvasToBlob(canvas, exportMimeType, exportMimeType === 'image/png' ? undefined : 0.92);
        return {
          blob: blob,
          mimeType: exportMimeType
        };
      }

      async function buildShareFile(capture) {
        if (!capture || !capture.dataUrl) {
          throw new Error('Could not prepare this capture for sharing.');
        }

        var sourceBlob = await dataUrlToBlob(capture.dataUrl);
        var blob = sourceBlob;
        var mimeType = (capture.mimeType || sourceBlob.type || '').split(';')[0].trim().toLowerCase();

        if (capture.mediaType === 'photo') {
          var watermarked = await buildWatermarkedPhotoBlob(capture);
          blob = watermarked.blob;
          mimeType = watermarked.mimeType || mimeType;
        }

        return new File([blob], buildCaptureFileName(capture, capture.wordCode, mimeType), {
          type: mimeType || blob.type || undefined
        });
      }

      function verificationUrlForCapture(capture) {
        if (!capture || !capture.verificationId) return '';
        var base = normalizeApiBase(CANONICAL_VERIFY_BASE)
          || normalizeApiBase(getApiBase())
          || window.location.origin;
        return base + '/verify/' + encodeURIComponent(capture.verificationId);
      }

      function refreshMediaViewerActionButtons() {
        if (!mediaViewerVerifyButton || !mediaViewerDeleteButton) return;
        if (!activeMediaViewerCaptureId) return;
        var capture = findCaptureById(activeMediaViewerCaptureId);
        if (!capture) return;
        var isVerifying = verifyingCaptureId === capture.id;
        var isShareReady = !!capture.verificationId;
        mediaViewerVerifyButton.disabled = isVerifying;
        mediaViewerVerifyButton.textContent = isVerifying
          ? 'Verifying…'
          : (isShareReady ? 'Share Proof' : 'Verify & Share');

        var isImmutable = capture.verificationStatus === 'verified' || capture.verificationStatus === 'pending';
        mediaViewerDeleteButton.disabled = isVerifying || isImmutable;
        mediaViewerDeleteButton.textContent = isImmutable ? 'Verified (Locked)' : 'Delete';
      }

      async function verifyCaptureOnServer(capture) {
        var blob = await dataUrlToBlob(capture.dataUrl);
        var mimeType = capture.mimeType || blob.type || (capture.mediaType === 'video' ? 'video/mp4' : 'image/jpeg');
        var normalizedMimeType = mimeType.split(';')[0].trim().toLowerCase();
        if (!ALLOWED_VERIFY_MIME_TYPES[normalizedMimeType]) {
          throw new Error('This media format is not verifiable in web yet.');
        }

        var metadata = {
          captured_at: sanitizeCaptureDate(capture.createdAt),
          media_type: capture.mediaType === 'video' ? 'video' : 'photo',
          show_attribution: false
        };
        if (Number.isFinite(capture.durationSeconds) && capture.mediaType === 'video') {
          metadata.duration = capture.durationSeconds;
        }

        try {
          var hash = await computeSha256Hex(blob);
          if (hash) metadata.client_hash = hash;
        } catch (_hashErr) {
          // Optional in web contexts that lack subtle crypto.
        }

        var formData = new FormData();
        formData.append('file', blob, buildCaptureFileName(capture));
        formData.append('metadata', JSON.stringify(metadata));

        var uploadResult = await apiRequest('/api/v1/captures', {
          method: 'POST',
          body: formData
        }, true);
        if (!uploadResult.response.ok) {
          throw new Error(extractResponseError(uploadResult.payload, 'Verification upload failed.'));
        }
        var payload = uploadResult.payload || {};
        if (!payload.capture || !payload.capture.id) {
          throw new Error('Verification response is missing capture metadata.');
        }

        var verifyLookup = null;
        try {
          var verifyResult = await apiRequest('/api/v1/verify/' + encodeURIComponent(payload.capture.id), {
            method: 'GET'
          }, true);
          if (verifyResult.response.ok && verifyResult.payload) {
            verifyLookup = verifyResult.payload;
          }
        } catch (_verifyLookupErr) {
          verifyLookup = null;
        }

        return {
          uploadPayload: payload,
          verifyPayload: verifyLookup
        };
      }

      function applyVerificationResult(capture, result) {
        var uploadPayload = result.uploadPayload || {};
        var verifyPayload = result.verifyPayload || {};
        var serverCapture = uploadPayload.capture || {};

        var status = typeof serverCapture.verification_status === 'string'
          ? serverCapture.verification_status.toLowerCase()
          : '';
        capture.verificationStatus = status || (uploadPayload.verification_result && uploadPayload.verification_result.passed ? 'verified' : 'pending');
        capture.verified = capture.verificationStatus === 'verified' || capture.verificationStatus === 'pending';
        capture.verificationId = typeof serverCapture.id === 'string' ? serverCapture.id : capture.verificationId;
        capture.fileHash = typeof serverCapture.file_hash === 'string' ? serverCapture.file_hash : capture.fileHash;
        capture.fileUrl = typeof serverCapture.file_url === 'string' ? serverCapture.file_url : capture.fileUrl;
        capture.wordCode = typeof verifyPayload.word_code === 'string'
          ? verifyPayload.word_code
          : (typeof capture.wordCode === 'string' ? capture.wordCode : '');
        capture.c2paWarning = uploadPayload.c2pa && typeof uploadPayload.c2pa.warning === 'string'
          ? uploadPayload.c2pa.warning
          : '';
        capture.trustLevel = uploadPayload.trust && typeof uploadPayload.trust.level === 'string'
          ? uploadPayload.trust.level
          : '';
        capture.trustLabel = uploadPayload.trust && typeof uploadPayload.trust.label === 'string'
          ? uploadPayload.trust.label
          : '';
      }

      async function shareCaptureProof(capture) {
        var verifyUrl = verificationUrlForCapture(capture);
        if (!verifyUrl) {
          throw new Error('Verification link is not ready yet.');
        }

        var shareData = {
          url: verifyUrl
        };

        if (navigator.share) {
          try {
            if (typeof File !== 'undefined') {
              var shareFile = await buildShareFile(capture);
              if (!navigator.canShare || navigator.canShare({ files: [shareFile] })) {
                // Native iOS shares the media item and verification URL, without extra share text.
                // Keep the web payload aligned by sharing the generated file with the bare URL only.
                shareData.files = [shareFile];
              }
            }
          } catch (_shareFileErr) {
            // If file prep fails, fall back to URL/text share.
          }
          try {
            await navigator.share(shareData);
            return;
          } catch (shareErr) {
            if (shareErr && shareErr.name === 'AbortError') {
              throw shareErr;
            }
            // Fall through to clipboard/manual fallback for unsupported share contexts.
          }
        }

        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          try {
            await navigator.clipboard.writeText(verifyUrl);
            window.alert('Verification link copied to clipboard.');
            return;
          } catch (_clipboardErr) {
            // Fall through to manual copy prompt.
          }
        }

        window.prompt('Copy verification link', verifyUrl);
      }

      async function handleVerifyAndSharePress() {
        if (!activeMediaViewerCaptureId || verifyingCaptureId) return;
        var capture = findCaptureById(activeMediaViewerCaptureId);
        if (!capture) return;

        if (capture.verificationId) {
          try {
            await shareCaptureProof(capture);
          } catch (err) {
            if (!(err && err.name === 'AbortError')) {
              window.alert(err && err.message ? err.message : 'Could not share this capture.');
            }
          }
          return;
        }

        verifyingCaptureId = capture.id;
        refreshMediaViewerActionButtons();
        setStatus(captureStatus, 'Verifying capture…', undefined, 'capture-status');

        try {
          var verificationResult = await verifyCaptureOnServer(capture);
          applyVerificationResult(capture, verificationResult);
          saveCaptures();
          renderGallery();
          renderProfile();
          updateThumbnailButton();

          if (activeMediaViewerCaptureId === capture.id) {
            openMediaViewer(capture.id);
          }

          var statusMessage = capture.wordCode
            ? ('Verified as ' + capture.wordCode + '.')
            : 'Verification complete.';
          setStatus(captureStatus, statusMessage, 'success', 'capture-status');
        } catch (err) {
          setStatus(captureStatus, err && err.message ? err.message : 'Verification failed.', 'error', 'capture-status');
          window.alert(err && err.message ? err.message : 'Verification failed.');
        } finally {
          verifyingCaptureId = null;
          refreshMediaViewerActionButtons();
        }
      }

      async function signInAnonymous() {
        continueAnonButton.disabled = true;
        setStatus(welcomeStatus, '', undefined, 'welcome-status');
        try {
          var payload = await webAuth('/app/auth/anonymous');
          consumeSessionPayload(payload);
          activeTab = 'capture';
          persistActiveTab();
          setStatus(welcomeStatus, 'Anonymous session ready.', 'success', 'welcome-status');
          showAppShell();
        } catch (err) {
          setStatus(welcomeStatus, err && err.message ? err.message : 'Could not start anonymous session.', 'error', 'welcome-status');
        } finally {
          continueAnonButton.disabled = false;
        }
      }

      async function submitSignIn() {
        var email = emailInput.value.trim();
        var password = passwordInput.value;
        if (!email || !password) {
          setStatus(authSheetStatus, 'Enter email and password first.', 'error', 'auth-sheet-status');
          return;
        }
        signInButton.disabled = true;
        try {
          var payload = await webAuth('/app/auth/sign-in', { email: email, password: password });
          consumeSessionPayload(payload);
          closeAuthModal();
          showAppShell();
        } catch (err) {
          setStatus(authSheetStatus, err && err.message ? err.message : 'Sign in failed.', 'error', 'auth-sheet-status');
        } finally {
          signInButton.disabled = false;
        }
      }

      async function submitSignUp() {
        var email = emailInput.value.trim();
        var password = passwordInput.value;
        if (!email || !password) {
          setStatus(authSheetStatus, 'Enter email and password first.', 'error', 'auth-sheet-status');
          return;
        }
        signUpButton.disabled = true;
        try {
          var payload = await webAuth('/app/auth/sign-up', { email: email, password: password });
          if (payload.needs_confirmation) {
            setStatus(authSheetStatus, payload.message || 'Account created. Check your email to confirm.', 'success', 'auth-sheet-status');
            return;
          }
          consumeSessionPayload(payload);
          closeAuthModal();
          showAppShell();
        } catch (err) {
          setStatus(authSheetStatus, err && err.message ? err.message : 'Sign up failed.', 'error', 'auth-sheet-status');
        } finally {
          signUpButton.disabled = false;
        }
      }

      async function resetApp() {
        var shouldReset = window.confirm('Reset app and sign out?');
        if (!shouldReset) return;
        captures = [];
        saveCaptures();
        clearSession();
        memberSinceIso = null;
        localStorage.removeItem(MEMBER_SINCE_KEY);
        localStorage.removeItem(ACTIVE_TAB_KEY);
        try {
          await webAuth('/app/auth/sign-out');
        } catch (_err) {
          // non-fatal
        }
        setStatus(welcomeStatus, '', undefined, 'welcome-status');
        clearStillPreview();
        clearFileCaptureFallback();
        showWelcomeScreen();
      }

      function setCaptureInputFacingMode() {
        if (!captureFileInput) return;
        captureFileInput.setAttribute('accept', captureMode === 'video' ? 'video/*' : 'image/*');
        captureFileInput.setAttribute('capture', usingFrontCamera ? 'user' : 'environment');
      }

      function refreshCameraFallbackOverlay() {
        if (!usingFileCaptureFallback) {
          cameraFallback.classList.add('hidden');
          return;
        }
        var hasStillPreview = !cameraStillPreview.classList.contains('hidden') && !!cameraStillPreview.getAttribute('src');
        cameraFallback.classList.toggle('hidden', hasStillPreview);
      }

      function clearStillPreview() {
        cameraStillPreview.classList.add('hidden');
        cameraStillPreview.removeAttribute('src');
      }

      function showStillPreview(dataUrl) {
        if (!dataUrl || dataUrl.indexOf('data:image/') !== 0) return;
        cameraStillPreview.src = dataUrl;
        cameraStillPreview.classList.remove('hidden');
        applyPreviewZoom();
        refreshCameraFallbackOverlay();
      }

      function clearFileCaptureFallback() {
        usingFileCaptureFallback = false;
        cameraPreview.classList.remove('hidden');
        cameraFallback.classList.add('hidden');
      }

      function setFileCaptureFallback(fallbackMessage, statusMessage, statusKind) {
        usingFileCaptureFallback = true;
        cameraPreview.classList.add('hidden');
        if (fallbackMessage) {
          cameraFallbackMessage.textContent = fallbackMessage;
        }
        if (!cameraStillPreview.getAttribute('src') && captures.length > 0 && captures[0].dataUrl && captures[0].mediaType === 'photo') {
          showStillPreview(captures[0].dataUrl);
        }
        refreshCameraFallbackOverlay();
        setStatus(
          captureStatus,
          statusMessage || 'Live preview is unavailable. Tap shutter to open the iPhone camera.',
          statusKind,
          'capture-status'
        );
      }

      async function startCamera() {
        setCaptureInputFacingMode();
        if (!window.isSecureContext) {
          setFileCaptureFallback(
            'Live preview needs HTTPS (or localhost). Using camera picker for local parity testing.',
            'Using iPhone camera picker for capture.',
            undefined
          );
          return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setFileCaptureFallback(
            'This browser context cannot open a live camera stream.',
            'Using iPhone camera picker for capture.',
            undefined
          );
          return;
        }
        if (mediaStream) return;

        var primaryConstraints = {
          video: {
            facingMode: usingFrontCamera ? 'user' : { exact: 'environment' },
            width: { ideal: 1080 },
            height: { ideal: 1440 }
          },
          audio: false
        };

        try {
          mediaStream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
        } catch (_exactErr) {
          try {
            mediaStream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: usingFrontCamera ? 'user' : 'environment' },
              audio: false
            });
          } catch (err) {
            mediaStream = null;
            setFileCaptureFallback(
              'Grant camera access in Safari settings, or continue using shutter-based photo picker.',
              err && err.message ? err.message : 'Camera permission is required for live preview.',
              'error'
            );
            return;
          }
        }

        clearFileCaptureFallback();
        clearStillPreview();
        cameraPreview.srcObject = mediaStream;
        applyPreviewZoom();
        applyHardwareZoomIfSupported();
        setStatus(captureStatus, '', undefined, 'capture-status');
      }

      function stopCamera() {
        if (isRecordingVideo()) {
          stopVideoRecording();
        }
        if (mediaStream) {
          var tracks = mediaStream.getTracks();
          for (var i = 0; i < tracks.length; i += 1) {
            tracks[i].stop();
          }
        }
        mediaStream = null;
        cameraPreview.srcObject = null;
      }

      async function toggleCameraFacing() {
        usingFrontCamera = !usingFrontCamera;
        setCaptureInputFacingMode();
        if (usingFileCaptureFallback && !mediaStream) {
          setStatus(captureStatus, 'Capture picker set to ' + (usingFrontCamera ? 'front' : 'back') + ' camera preference.', undefined, 'capture-status');
          return;
        }
        stopCamera();
        await startCamera();
      }

      function triggerCameraFlash() {
        cameraFlash.classList.add('active');
        setTimeout(function() {
          cameraFlash.classList.remove('active');
        }, 140);
      }

      function captureVideoPreviewFromLiveCamera() {
        if (!cameraPreview || !cameraPreview.videoWidth || !cameraPreview.videoHeight) return '';
        var maxSide = 640;
        var sourceWidth = cameraPreview.videoWidth;
        var sourceHeight = cameraPreview.videoHeight;
        var scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
        var targetWidth = Math.max(1, Math.round(sourceWidth * scale));
        var targetHeight = Math.max(1, Math.round(sourceHeight * scale));
        var canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        var ctx = canvas.getContext('2d');
        if (!ctx) return '';
        try {
          ctx.drawImage(cameraPreview, 0, 0, targetWidth, targetHeight);
          return canvas.toDataURL('image/jpeg', 0.82);
        } catch (_err) {
          return '';
        }
      }

      function persistCaptureRecord(dataUrl, mediaType, extra) {
        if (!dataUrl) return;
        var media = mediaType === 'video' ? 'video' : 'photo';
        var captureRecord = {
          id: String(Date.now()) + '-' + Math.random().toString(16).slice(2),
          createdAt: new Date().toISOString(),
          mediaType: media,
          mimeType: (extra && extra.mimeType) || (media === 'video' ? 'video/mp4' : 'image/jpeg'),
          dataUrl: dataUrl,
          previewDataUrl: (extra && typeof extra.previewDataUrl === 'string')
            ? extra.previewDataUrl
            : (media === 'photo' ? dataUrl : ''),
          durationSeconds: (extra && Number.isFinite(extra.durationSeconds))
            ? extra.durationSeconds
            : null,
          verified: false,
          verificationStatus: 'local',
          verificationId: '',
          fileHash: '',
          fileUrl: '',
          wordCode: '',
          c2paWarning: '',
          trustLevel: '',
          trustLabel: ''
        };

        captures.unshift(captureRecord);
        if (captures.length > 80) captures = captures.slice(0, 80);
        saveCaptures();
        renderGallery();
        renderProfile();
        updateThumbnailButton();
        if (media === 'video') ensureVideoPreview(captureRecord);
      }

      function stopVideoRecording() {
        if (!isRecordingVideo()) return;
        lastRecordingPreviewDataUrl = captureVideoPreviewFromLiveCamera();
        if (recordingTickTimer) {
          clearInterval(recordingTickTimer);
          recordingTickTimer = null;
        }
        recordingStartedAt = null;
        try {
          mediaRecorder.stop();
        } catch (_stopErr) {
          mediaRecorder = null;
          updateShutterAppearance();
        }
      }

      function startVideoRecording() {
        if (!mediaStream || usingFileCaptureFallback) {
          openFileCapturePicker();
          return;
        }
        if (typeof MediaRecorder === 'undefined') {
          openFileCapturePicker();
          return;
        }

        var recorder;
        var preferredMime = pickSupportedRecordingMimeType();
        try {
          recorder = preferredMime ? new MediaRecorder(mediaStream, { mimeType: preferredMime }) : new MediaRecorder(mediaStream);
        } catch (_preferredErr) {
          try {
            recorder = new MediaRecorder(mediaStream);
          } catch (_fallbackErr) {
            openFileCapturePicker();
            return;
          }
        }

        pendingVideoChunks = [];
        recorder.ondataavailable = function(event) {
          if (event.data && event.data.size > 0) {
            pendingVideoChunks.push(event.data);
          }
        };
        recorder.onstop = function() {
          if (recordingTickTimer) {
            clearInterval(recordingTickTimer);
            recordingTickTimer = null;
          }
          recordingStartedAt = null;
          mediaRecorder = null;
          updateShutterAppearance();

          if (!pendingVideoChunks.length) {
            setStatus(captureStatus, 'No video data captured.', 'error', 'capture-status');
            return;
          }

          var blob = new Blob(pendingVideoChunks, { type: recorder.mimeType || 'video/mp4' });
          pendingVideoChunks = [];
          if (blob.size > 28 * 1024 * 1024) {
            setStatus(captureStatus, 'Video is too large for local web storage. Keep clips under ~28MB.', 'error', 'capture-status');
            return;
          }

          setStatus(captureStatus, 'Saving video…', undefined, 'capture-status');
          Promise.all([
            convertBlobToDataUrl(blob),
            createVideoPreviewFromBlob(blob).catch(function() { return null; })
          ]).then(function(results) {
            var dataUrl = results[0];
            var generatedPreview = results[1] && results[1].previewDataUrl ? results[1].previewDataUrl : '';
            var previewDataUrl = generatedPreview || lastRecordingPreviewDataUrl || '';
            var durationSeconds = results[1] && Number.isFinite(results[1].durationSeconds) ? results[1].durationSeconds : null;
            persistCaptureRecord(dataUrl, 'video', {
              mimeType: blob.type || recorder.mimeType || 'video/mp4',
              previewDataUrl: previewDataUrl,
              durationSeconds: durationSeconds
            });
            lastRecordingPreviewDataUrl = '';
            setStatus(captureStatus, 'Video saved to My Captures.', 'success', 'capture-status');
          }).catch(function(err) {
            lastRecordingPreviewDataUrl = '';
            setStatus(captureStatus, err && err.message ? err.message : 'Could not save video capture.', 'error', 'capture-status');
          });
        };
        recorder.onerror = function() {
          if (recordingTickTimer) {
            clearInterval(recordingTickTimer);
            recordingTickTimer = null;
          }
          recordingStartedAt = null;
          mediaRecorder = null;
          updateShutterAppearance();
          setStatus(captureStatus, 'Video recording failed in this browser.', 'error', 'capture-status');
        };

        mediaRecorder = recorder;
        recordingStartedAt = Date.now();
        recorder.start(350);
        updateShutterAppearance();
        updateRecordingStatusTick();
        recordingTickTimer = setInterval(updateRecordingStatusTick, 500);
      }

      function openFileCapturePicker() {
        if (!captureFileInput) {
          setStatus(captureStatus, 'Capture picker unavailable in this browser.', 'error', 'capture-status');
          return;
        }
        setCaptureInputFacingMode();
        captureFileInput.value = '';
        captureFileInput.click();
      }

      function createCaptureFromVideoFrame() {
        if (!cameraPreview.videoWidth || !cameraPreview.videoHeight) {
          openFileCapturePicker();
          return;
        }

        var maxWidth = 1280;
        var sourceWidth = cameraPreview.videoWidth;
        var sourceHeight = cameraPreview.videoHeight;
        var effectiveZoom = Math.max(1, activeZoom);
        var cropWidth = Math.round(sourceWidth / effectiveZoom);
        var cropHeight = Math.round(sourceHeight / effectiveZoom);
        var cropX = Math.floor((sourceWidth - cropWidth) / 2);
        var cropY = Math.floor((sourceHeight - cropHeight) / 2);

        var scale = Math.min(1, maxWidth / cropWidth);
        var targetWidth = Math.round(cropWidth * scale);
        var targetHeight = Math.round(cropHeight * scale);

        var canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        var ctx = canvas.getContext('2d');
        if (!ctx) {
          setStatus(captureStatus, 'Unable to process captured frame.', 'error', 'capture-status');
          return;
        }
        ctx.drawImage(cameraPreview, cropX, cropY, cropWidth, cropHeight, 0, 0, targetWidth, targetHeight);

        var dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        persistCaptureRecord(dataUrl, 'photo', { mimeType: 'image/jpeg' });
        triggerCameraFlash();
        setStatus(captureStatus, 'Saved to My Captures.', 'success', 'capture-status');
      }

      function handleShutterPress() {
        if (captureMode === 'video') {
          if (isRecordingVideo()) {
            stopVideoRecording();
          } else {
            startVideoRecording();
          }
          return;
        }
        if (mediaStream && !usingFileCaptureFallback) {
          createCaptureFromVideoFrame();
          return;
        }
        openFileCapturePicker();
      }

      function handleCaptureFileSelection(event) {
        var file = event.target.files && event.target.files[0];
        if (!file) return;
        var detectedMediaType = file.type && file.type.indexOf('video/') === 0 ? 'video' : 'photo';
        if (file.type && file.type.indexOf('image/') !== 0 && file.type.indexOf('video/') !== 0) {
          setStatus(captureStatus, 'Only image or video capture is supported.', 'error', 'capture-status');
          return;
        }
        if (detectedMediaType === 'video' && file.size > 28 * 1024 * 1024) {
          setStatus(captureStatus, 'Video is too large for local web storage. Keep clips under ~28MB.', 'error', 'capture-status');
          return;
        }

        var reader = new FileReader();
        reader.onload = function() {
          var result = reader.result;
          if (typeof result !== 'string' || !result) {
            setStatus(captureStatus, 'Could not process selected media.', 'error', 'capture-status');
            return;
          }
          setFileCaptureFallback(
            'Live preview unavailable. Continue capturing with shutter-based iPhone camera.',
            '',
            undefined
          );
          if (detectedMediaType === 'photo') {
            showStillPreview(result);
            triggerCameraFlash();
            persistCaptureRecord(result, detectedMediaType, { mimeType: file.type || 'image/jpeg' });
            setStatus(captureStatus, 'Saved to My Captures.', 'success', 'capture-status');
          } else {
            clearStillPreview();
            refreshCameraFallbackOverlay();
            createVideoPreviewFromBlob(file).then(function(videoPreview) {
              persistCaptureRecord(result, 'video', {
                mimeType: file.type || 'video/mp4',
                previewDataUrl: videoPreview && videoPreview.previewDataUrl ? videoPreview.previewDataUrl : '',
                durationSeconds: videoPreview && Number.isFinite(videoPreview.durationSeconds) ? videoPreview.durationSeconds : null
              });
              setStatus(captureStatus, 'Video saved to My Captures.', 'success', 'capture-status');
            }).catch(function() {
              persistCaptureRecord(result, 'video', { mimeType: file.type || 'video/mp4' });
              setStatus(captureStatus, 'Video saved to My Captures.', 'success', 'capture-status');
            });
            return;
          }
        };
        reader.onerror = function() {
          setStatus(captureStatus, 'Could not read selected media.', 'error', 'capture-status');
        };
        reader.readAsDataURL(file);
      }

      function selectTab(tabName, skipPersist) {
        activeTab = tabName;
        if (!skipPersist) persistActiveTab();
        closeMediaViewer();

        var tabs = {
          capture: captureTab,
          gallery: galleryTab,
          profile: profileTab
        };

        Object.keys(tabs).forEach(function(key) {
          if (key === activeTab) {
            tabs[key].classList.add('active');
          } else {
            tabs[key].classList.remove('active');
          }
        });

        tabButtons.forEach(function(btn) {
          btn.classList.toggle('active', btn.getAttribute('data-tab') === activeTab);
        });

        if (appContent) {
          appContent.classList.toggle('capture-mode', activeTab === 'capture');
        }

        if (activeTab === 'capture') {
          startCamera();
        } else {
          stopCamera();
        }

        if (activeTab === 'gallery') {
          renderGallery();
        } else if (activeTab === 'profile') {
          renderProfile();
        }

        scheduleOverflowSync();
      }

      function findCaptureById(captureId) {
        for (var i = 0; i < captures.length; i += 1) {
          if (captures[i].id === captureId) return captures[i];
        }
        return null;
      }

      function closeMediaViewer() {
        if (!mediaViewer || mediaViewer.classList.contains('hidden')) return;
        var videos = mediaViewerStage.querySelectorAll('video');
        for (var i = 0; i < videos.length; i += 1) {
          videos[i].pause();
        }
        mediaViewerStage.innerHTML = '';
        activeMediaViewerCaptureId = null;
        mediaViewer.classList.add('hidden');
      }

      function deleteCaptureById(captureId) {
        if (!captureId) return;
        captures = captures.filter(function(capture) {
          return capture.id !== captureId;
        });
        saveCaptures();
        renderGallery();
        renderProfile();
        updateThumbnailButton();

        if (captures.length > 0 && captures[0].mediaType === 'photo') {
          showStillPreview(captures[0].dataUrl);
        } else {
          clearStillPreview();
          refreshCameraFallbackOverlay();
        }
      }

      function openMediaViewer(captureId) {
        if (!mediaViewer || !mediaViewerStage || !mediaViewerMeta) return;
        var capture = findCaptureById(captureId);
        if (!capture || !capture.dataUrl) return;

        activeMediaViewerCaptureId = captureId;
        mediaViewerStage.innerHTML = '';
        var when = new Date(capture.createdAt);
        var prettyWhen = Number.isNaN(when.getTime()) ? 'Unknown date' : when.toLocaleString();
        var sortedCaptures = getSortedCaptures();
        var index = sortedCaptures.findIndex(function(item) { return item.id === captureId; });
        if (mediaViewerIndex) {
          mediaViewerIndex.textContent = index >= 0 ? String(index + 1) + ' of ' + String(sortedCaptures.length) : '';
        }
        if (mediaViewerSource) {
          mediaViewerSource.textContent = capture.wordCode
            ? capture.wordCode
            : (capture.verificationId ? 'Verified' : 'Local');
        }
        var bytes = estimateDataUrlSizeBytes(capture.dataUrl);
        mediaViewerMeta.textContent = formatBytes(bytes);

        if (capture.mediaType === 'video') {
          var previewDataUrl = getCapturePreviewDataUrl(capture);
          if (previewDataUrl) {
            var previewImg = document.createElement('img');
            previewImg.src = previewDataUrl;
            previewImg.alt = 'Video preview from ' + prettyWhen;
            mediaViewerStage.appendChild(previewImg);
          } else {
            var unavailableCopy = document.createElement('div');
            unavailableCopy.className = 'video-preview-unavailable';
            unavailableCopy.textContent = 'Video preview unavailable in this browser context.';
            mediaViewerStage.appendChild(unavailableCopy);
          }
          ensureVideoPreview(capture);
        } else {
          var img = document.createElement('img');
          img.src = capture.dataUrl;
          img.alt = 'Capture from ' + prettyWhen;
          mediaViewerStage.appendChild(img);
        }
        refreshMediaViewerActionButtons();
        mediaViewer.classList.remove('hidden');
      }

      function renderGallery() {
        var sorted = getSortedCaptures();

        sortCapturesButton.classList.toggle('ascending', !sortNewestFirst);
        sortCapturesButton.setAttribute('aria-label', sortNewestFirst ? 'Sort oldest first' : 'Sort newest first');
        if (sortCapturesIcon) sortCapturesIcon.setAttribute('aria-hidden', 'true');
        galleryGrid.innerHTML = '';

        if (!sorted.length) {
          galleryEmptyState.classList.remove('hidden');
          galleryGrid.classList.add('hidden');
          scheduleOverflowSync();
          return;
        }

        galleryEmptyState.classList.add('hidden');
        galleryGrid.classList.remove('hidden');

        sorted.forEach(function(item) {
          var button = document.createElement('button');
          button.className = 'gallery-item';
          button.type = 'button';
          button.setAttribute('aria-label', 'Open ' + (item.mediaType === 'video' ? 'video' : 'photo') + ' capture');

          if (item.mediaType === 'video') {
            var previewDataUrl = getCapturePreviewDataUrl(item);
            if (previewDataUrl) {
              var previewImg = document.createElement('img');
              previewImg.src = previewDataUrl;
              previewImg.alt = 'Video preview ' + new Date(item.createdAt).toLocaleString();
              button.appendChild(previewImg);
            } else {
              var placeholder = document.createElement('div');
              placeholder.className = 'gallery-video-placeholder';
              placeholder.textContent = '▸';
              button.appendChild(placeholder);
            }

            var mediaTag = document.createElement('span');
            mediaTag.className = 'media-tag';
            mediaTag.textContent = 'VIDEO';
            button.appendChild(mediaTag);
            ensureVideoPreview(item);
          } else {
            var img = document.createElement('img');
            img.src = item.dataUrl;
            img.alt = 'Capture ' + new Date(item.createdAt).toLocaleString();
            button.appendChild(img);
          }

          var time = document.createElement('time');
          time.textContent = new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          button.appendChild(time);

          button.addEventListener('click', function() {
            openMediaViewer(item.id);
          });
          galleryGrid.appendChild(button);
        });

        scheduleOverflowSync();
      }

      function updateThumbnailButton() {
        openGalleryFromCamera.innerHTML = '';
        if (captures.length > 0 && captures[0].dataUrl) {
          if (captures[0].mediaType === 'video') {
            var previewDataUrl = getCapturePreviewDataUrl(captures[0]);
            if (previewDataUrl) {
              var thumbImg = document.createElement('img');
              thumbImg.src = previewDataUrl;
              thumbImg.alt = 'Latest video capture';
              openGalleryFromCamera.appendChild(thumbImg);
            } else {
              openGalleryFromCamera.innerHTML = GALLERY_ICON_SVG;
            }
            var videoChip = document.createElement('span');
            videoChip.className = 'video-chip';
            videoChip.textContent = 'VID';
            openGalleryFromCamera.appendChild(videoChip);
            ensureVideoPreview(captures[0]);
          } else {
            var img = document.createElement('img');
            img.src = captures[0].dataUrl;
            img.alt = 'Latest capture';
            openGalleryFromCamera.appendChild(img);
          }
          return;
        }
        openGalleryFromCamera.innerHTML = GALLERY_ICON_SVG;
      }

      function renderProfile() {
        var isAnon = isAnonymousSession();
        profileUpgradeCard.classList.toggle('hidden', !isAnon);

        if (isAnon) {
          profileAvatar.textContent = '?';
          profileName.textContent = 'Anonymous User';
          profileSubtext.textContent = 'No account linked';
        } else if (sessionState && sessionState.user && sessionState.user.email) {
          profileAvatar.textContent = sessionState.user.email.slice(0, 1).toUpperCase();
          profileName.textContent = sessionState.user.email;
          profileSubtext.textContent = 'Signed in account';
        } else {
          profileAvatar.textContent = 'U';
          profileName.textContent = 'User';
          profileSubtext.textContent = 'Signed in account';
        }

        var verifiedCount = captures.filter(function(capture) { return !!capture.verified; }).length;
        profileVerifiedCount.textContent = String(verifiedCount);
        profileMemberSince.textContent = formatDate(memberSinceIso);

        profileCreateAccountInlineButton.classList.toggle('hidden', !isAnon);
        scheduleOverflowSync();
      }

      function showPlaceholderAlert(title) {
        window.alert(title + ' settings are available in native iOS and are not fully implemented in web yet.');
      }

      function bindEvents() {
        continueAnonButton.addEventListener('click', function() {
          signInAnonymous();
        });

        signInButton.addEventListener('click', function() {
          submitSignIn();
        });

        signUpButton.addEventListener('click', function() {
          submitSignUp();
        });

        cancelAuthButton.addEventListener('click', function() {
          closeAuthModal();
        });

        authModal.addEventListener('click', function(event) {
          if (event.target === authModal) {
            closeAuthModal();
          }
        });

        document.getElementById('tabButtonCapture').addEventListener('click', function() {
          selectTab('capture');
        });
        document.getElementById('tabButtonGallery').addEventListener('click', function() {
          selectTab('gallery');
        });
        document.getElementById('tabButtonProfile').addEventListener('click', function() {
          selectTab('profile');
        });

        openGalleryFromCamera.addEventListener('click', function() {
          selectTab('gallery');
        });

        emptyOpenCameraButton.addEventListener('click', function() {
          selectTab('capture');
        });

        sortCapturesButton.addEventListener('click', function() {
          sortNewestFirst = !sortNewestFirst;
          renderGallery();
        });

        zoomChips.forEach(function(chip) {
          chip.addEventListener('click', function() {
            var nextZoom = Number(chip.getAttribute('data-zoom') || '1');
            setZoomLevel(nextZoom);
          });
        });

        modePhotoButton.addEventListener('click', function() {
          setCaptureMode('photo');
        });
        modeVideoButton.addEventListener('click', function() {
          setCaptureMode('video');
        });

        shutterButton.addEventListener('click', function() {
          handleShutterPress();
        });

        if (captureFileInput) {
          captureFileInput.addEventListener('change', function(event) {
            handleCaptureFileSelection(event);
          });
        }

        flipCameraButton.addEventListener('click', function() {
          toggleCameraFacing();
        });

        flashToggleButton.addEventListener('click', function() {
          setStatus(captureStatus, 'Flash control is limited in mobile browsers.', undefined, 'capture-status');
        });

        if (mediaViewerCloseButton) {
          mediaViewerCloseButton.addEventListener('click', function() {
            closeMediaViewer();
          });
        }
        if (mediaViewer) {
          mediaViewer.addEventListener('click', function(event) {
            if (event.target === mediaViewer) {
              closeMediaViewer();
            }
          });
        }
        if (mediaViewerVerifyButton) {
          mediaViewerVerifyButton.addEventListener('click', function() {
            handleVerifyAndSharePress();
          });
        }
        if (mediaViewerDeleteButton) {
          mediaViewerDeleteButton.addEventListener('click', function() {
            if (!activeMediaViewerCaptureId) return;
            var capture = findCaptureById(activeMediaViewerCaptureId);
            if (!capture) return;
            if (capture.verificationStatus === 'verified' || capture.verificationStatus === 'pending') {
              return;
            }
            var shouldDelete = window.confirm('Delete this capture?');
            if (!shouldDelete) return;
            deleteCaptureById(activeMediaViewerCaptureId);
            closeMediaViewer();
          });
        }
        document.addEventListener('keydown', function(event) {
          if (event.key === 'Escape') {
            closeMediaViewer();
            closeAuthModal();
          }
        });

        window.addEventListener('resize', scheduleOverflowSync);
        if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
          window.visualViewport.addEventListener('resize', scheduleOverflowSync);
        }

        profileCreateAccountButton.addEventListener('click', function() {
          openAuthModal();
        });
        profileCreateAccountInlineButton.addEventListener('click', function() {
          openAuthModal();
        });

        resetAppButton.addEventListener('click', function() {
          resetApp();
        });

        document.getElementById('openPrivacyButton').addEventListener('click', function() {
          showPlaceholderAlert('Privacy');
        });
        document.getElementById('openAppearanceButton').addEventListener('click', function() {
          showPlaceholderAlert('Appearance');
        });
        document.getElementById('openHelpButton').addEventListener('click', function() {
          showPlaceholderAlert('Help & Support');
        });
      }

      function bootstrap() {
        bindEvents();
        loadSession();
        loadCaptures();
        ensureMemberSince();
        loadActiveTab();
        updateCaptureModeUi();
        setZoomLevel(1);
        setCaptureInputFacingMode();
        renderGallery();
        renderProfile();
        updateThumbnailButton();

        if (sessionState) {
          showAppShell();
        } else {
          showWelcomeScreen();
        }
      }

      bootstrap();
    })();
  </script>
</body>
</html>`;
}
function legalPageStyles(): string {
  return `
    .legal { padding: 48px 0 64px; }
    .legal h1 {
      font-size: 28px;
      font-weight: 800;
      color: #fff;
      margin-bottom: 6px;
      letter-spacing: -0.5px;
    }
    .legal .updated {
      font-size: 13px;
      color: #525252;
      margin-bottom: 32px;
    }
    .legal h2 {
      font-size: 18px;
      font-weight: 700;
      color: #fff;
      margin: 32px 0 10px;
    }
    .legal h3 {
      font-size: 15px;
      font-weight: 600;
      color: #e5e5e5;
      margin: 20px 0 8px;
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
    .legal li { margin-bottom: 6px; }
    .legal a { color: #22c55e; }
    .legal strong { color: #e5e5e5; }
  `;
}

function renderPrivacyPolicy(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Privacy Policy — ProveIT</title>
  <meta name="description" content="ProveIT Privacy Policy — how we collect, use, and protect your data." />
  <style>
    ${sharedStyles()}
    ${legalPageStyles()}
  </style>
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="legal">
      <h1>Privacy Policy</h1>
      <p class="updated">Last updated: March 2026</p>

      <p>ProveIT ("we", "us", "our") operates the ProveIT mobile application and the proveit-app.com website (collectively, the "Service"). This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our Service.</p>

      <h2>1. Information We Collect</h2>

      <h3>1.1 Information You Provide</h3>
      <ul>
        <li><strong>Account Information:</strong> When you create an account, we collect your email address, display name, and username.</li>
        <li><strong>Captures:</strong> Photos and videos you take with the in-app camera are processed for verification. You choose which captures to verify and upload.</li>
        <li><strong>Payment Information:</strong> If you subscribe to a paid plan, payment is processed by a third-party payment provider (e.g., Apple In-App Purchase, Stripe). We do not store your full payment card details; we may receive a transaction identifier and subscription status.</li>
        <li><strong>Communications:</strong> If you contact us, submit feedback, or report content, we collect the information you provide.</li>
      </ul>

      <h3>1.2 Information Collected Automatically</h3>
      <ul>
        <li><strong>Device Information:</strong> Device model, operating system version, app version, unique device identifiers, and device capabilities.</li>
        <li><strong>Capture Metadata:</strong> Timestamp of capture and, only if you enable location services, GPS coordinates at the time of capture.</li>
        <li><strong>Cryptographic Data:</strong> SHA-256 hashes and perceptual fingerprints of your captures, used for verification and reverse-image lookup.</li>
        <li><strong>Usage &amp; Analytics Data:</strong> We may collect anonymous or pseudonymous analytics data including feature usage, session duration, crash logs, and performance metrics. This data helps us diagnose issues, understand usage patterns, and improve the Service. We may use first-party or third-party analytics tools (such as Firebase Analytics, Mixpanel, or similar services) for this purpose.</li>
        <li><strong>Log Data:</strong> Our servers automatically record information such as IP addresses, request timestamps, referring URLs, and browser or app configuration. This data is used for security, debugging, and infrastructure monitoring.</li>
        <li><strong>Push Notification Tokens:</strong> If you enable push notifications, we collect a device token to deliver notifications. You can disable notifications at any time in your device settings.</li>
      </ul>

      <h3>1.3 Information We Do Not Collect</h3>
      <ul>
        <li>We do not access your device's photo library, contacts, or any data outside the ProveIT camera unless you explicitly grant permission for a specific feature.</li>
        <li>We do not use facial recognition or biometric analysis on your captures.</li>
        <li>We do not sell your personal data to third parties.</li>
      </ul>

      <h2>2. How We Use Your Information</h2>
      <ul>
        <li><strong>Verification:</strong> To cryptographically verify the authenticity and integrity of your captures.</li>
        <li><strong>Account Management:</strong> To create and maintain your account, authenticate your sessions, process subscriptions, and enforce security policies.</li>
        <li><strong>Public Attribution:</strong> If you opt in, your username may be displayed alongside your verified captures on the public verification page.</li>
        <li><strong>Blockchain Registration:</strong> Verified capture hashes may be recorded on a public blockchain to provide an immutable proof of authenticity. Only cryptographic hashes are stored on-chain — not the image or video content.</li>
        <li><strong>Content Moderation:</strong> To review reported content and enforce our Terms of Service.</li>
        <li><strong>Analytics &amp; Improvement:</strong> To diagnose issues, analyse usage trends, monitor performance, and improve the user experience.</li>
        <li><strong>Communications:</strong> To send you transactional messages (e.g., email confirmation, password reset), and, where permitted, to inform you about new features, updates, or promotional offers. You can opt out of non-essential communications at any time.</li>
        <li><strong>Security &amp; Fraud Prevention:</strong> To detect, prevent, and respond to security incidents, fraud, or abuse.</li>
      </ul>

      <h2>3. How We Share Your Information</h2>
      <ul>
        <li><strong>Public Verification Pages:</strong> When you verify a capture, its metadata (timestamp, three-word code, verification status, and optionally your username) becomes publicly viewable.</li>
        <li><strong>Blockchain:</strong> Cryptographic hashes of verified captures are stored on a public blockchain and are inherently public and immutable.</li>
        <li><strong>Service Providers:</strong> We work with third-party service providers for hosting, authentication, storage, analytics, payment processing, email delivery, and other operational needs. These providers process data on our behalf under contractual confidentiality obligations.</li>
        <li><strong>Business Transfers:</strong> In the event of a merger, acquisition, or sale of assets, your information may be transferred as part of that transaction. We will notify you of any such change.</li>
        <li><strong>Legal Requirements:</strong> We may disclose information if required to do so by law, regulation, legal process, or governmental request, or to protect our rights, privacy, safety, or property.</li>
      </ul>

      <h2>4. Cookies &amp; Tracking Technologies</h2>
      <p>Our website may use cookies, local storage, and similar technologies to maintain session state, remember preferences, and gather analytics data. The mobile app may use device-level identifiers for analytics and push notifications. You can manage cookie preferences through your browser settings. Essential cookies required for the Service to function cannot be disabled.</p>

      <h2>5. Data Storage &amp; Security</h2>
      <p>Unverified captures are stored only on your device in the app's private sandbox with hardware-level encryption. Verified captures are uploaded to our secure servers and stored in encrypted cloud storage. We use industry-standard security measures including TLS encryption in transit, AES-256 encryption at rest, role-based access controls, and regular security audits.</p>
      <p>While we take commercially reasonable measures to protect your data, no method of electronic storage or transmission is 100% secure. We cannot guarantee absolute security.</p>

      <h2>6. Data Retention</h2>
      <ul>
        <li><strong>Local captures:</strong> Stored on your device until you delete them or delete your account.</li>
        <li><strong>Verified captures:</strong> Upon account deletion, verified captures are anonymised (personal identifiers removed) and may be retained for public verification purposes. Blockchain records are permanent and cannot be deleted.</li>
        <li><strong>Account data:</strong> Retained until you delete your account. Upon deletion, your personal data is removed from our servers as described in Section 12 of our Terms of Service.</li>
        <li><strong>Analytics data:</strong> Aggregated and anonymised analytics data may be retained indefinitely for product improvement.</li>
        <li><strong>Log data:</strong> Server logs are retained for a limited period for security and debugging purposes, then automatically deleted or anonymised.</li>
      </ul>

      <h2>7. Your Rights</h2>
      <p>Depending on your jurisdiction (including under GDPR, CCPA, or other applicable data protection laws), you may have the right to:</p>
      <ul>
        <li>Access the personal data we hold about you.</li>
        <li>Request correction of inaccurate data.</li>
        <li>Request deletion of your account and personal data (subject to blockchain immutability and the retention of anonymised verified captures).</li>
        <li>Request portability of your data in a machine-readable format.</li>
        <li>Withdraw consent for optional features like location services, push notifications, or public attribution.</li>
        <li>Object to or restrict certain processing of your data.</li>
        <li>Lodge a complaint with a supervisory authority.</li>
      </ul>
      <p>To exercise these rights, contact us at <a href="mailto:privacy@proveit-app.com">privacy@proveit-app.com</a>. We will respond within 30 days or as required by applicable law.</p>

      <h2>8. Location Data</h2>
      <p>Location data is entirely optional. You can enable or disable location embedding in the app's settings at any time. When disabled, no GPS coordinates are captured or transmitted. When enabled, coordinates are embedded in the capture's metadata and stored with the verification record.</p>

      <h2>9. International Data Transfers</h2>
      <p>Your data may be processed and stored in countries outside your country of residence, including the United States. Where required by law, we ensure appropriate safeguards are in place (such as Standard Contractual Clauses) to protect your data during international transfers.</p>

      <h2>10. Children's Privacy</h2>
      <p>The Service is not intended for children under 13 years of age (or the minimum age required in your jurisdiction). We do not knowingly collect personal information from children under this age. If we become aware that we have collected data from a child below the applicable minimum age, we will delete it promptly.</p>

      <h2>11. Changes to This Policy</h2>
      <p>We may update this Privacy Policy from time to time. We will notify you of material changes by posting the new policy on this page, updating the "Last updated" date, and where appropriate, notifying you via email or in-app notification. Continued use of the Service after changes constitutes acceptance of the revised policy.</p>

      <h2>12. Contact Us</h2>
      <p>If you have questions about this Privacy Policy, please contact us at <a href="mailto:privacy@proveit-app.com">privacy@proveit-app.com</a>.</p>
    </div>
  </div>
  ${renderFooter()}
</body>
</html>`;
}

function renderTermsOfService(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Terms of Service — ProveIT</title>
  <meta name="description" content="ProveIT Terms of Service — rules and conditions for using the ProveIT app and website." />
  <style>
    ${sharedStyles()}
    ${legalPageStyles()}
  </style>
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
      <p>You agree not to use the Service to:</p>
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
        <li>Certain features of the Service may require a paid subscription. Subscription plans, pricing, and features are described within the app and may change from time to time.</li>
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
        <li>Users may report content or profiles they believe violate these Terms.</li>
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
      <p>If you have questions about these Terms, please contact us at <a href="mailto:legal@proveit-app.com">legal@proveit-app.com</a>.</p>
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
    .pw-form input:focus { border-color: #22c55e; }
    .pw-form input::placeholder { color: #525252; }
    .pw-form .pw-btn {
      width: 100%;
      padding: 14px;
      font-size: 15px;
      font-weight: 600;
      background: #22c55e;
      color: #000;
      border: none;
      border-radius: 10px;
      cursor: pointer;
      transition: background 0.2s, opacity 0.2s;
    }
    .pw-form .pw-btn:hover { background: #16a34a; }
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

function renderSearchResultsPage(query: string, isError = false): string {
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
    .search-box input:focus { border-color: #22c55e; }
    .search-box button {
      padding: 12px 20px;
      font-size: 14px;
      font-weight: 600;
      background: #22c55e;
      color: #000;
      border: none;
      border-radius: 0 12px 12px 0;
      cursor: pointer;
    }
    .search-box button:hover { background: #16a34a; }
  </style>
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
