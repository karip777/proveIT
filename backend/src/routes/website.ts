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

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Browser Upload (Beta) — ProveIT</title>
  <meta name="description" content="Upload and verify photos or videos from your browser with explicit trust-tier labeling." />
  <style>
    ${sharedStyles()}
    .upload-shell {
      padding: 32px 0 56px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .panel {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
      padding: 18px;
    }
    .panel h1, .panel h2 {
      color: #fff;
      margin: 0 0 8px;
      letter-spacing: -0.3px;
    }
    .panel h1 { font-size: 27px; }
    .panel h2 { font-size: 18px; }
    .muted {
      color: #a3a3a3;
      line-height: 1.55;
      font-size: 14px;
    }
    .trust-warning {
      border-color: #f9731635;
      background: #1f1308;
    }
    .trust-warning strong {
      color: #f97316;
      font-size: 13px;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      display: block;
      margin-bottom: 6px;
    }
    .feature-list {
      display: flex;
      flex-direction: column;
      gap: 12px;
      margin-top: 12px;
    }
    .feature-row {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      color: #d4d4d4;
      font-size: 13px;
      line-height: 1.45;
    }
    .feature-icon {
      width: 24px;
      text-align: center;
      color: #22c55e;
      font-weight: 700;
    }
    .field-label {
      display: block;
      color: #d4d4d4;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 8px;
    }
    .row {
      display: flex;
      gap: 10px;
      align-items: center;
      flex-wrap: wrap;
    }
    input[type="text"], input[type="password"] {
      width: 100%;
      min-height: 40px;
      border: 1px solid #333;
      border-radius: 10px;
      background: #0b0b0b;
      color: #f5f5f5;
      padding: 10px 12px;
      font-size: 14px;
      outline: none;
    }
    input:focus {
      border-color: #22c55e;
      box-shadow: 0 0 0 2px #22c55e25;
    }
    .action-btn {
      min-height: 40px;
      padding: 10px 14px;
      border-radius: 10px;
      border: 1px solid #333;
      background: #0f0f0f;
      color: #e5e5e5;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color 0.15s, color 0.15s, background 0.15s;
    }
    .action-btn:hover {
      border-color: #22c55e55;
      color: #22c55e;
    }
    .action-btn.primary {
      background: #22c55e;
      border-color: #22c55e;
      color: #041305;
    }
    .action-btn.primary:hover {
      background: #16a34a;
      border-color: #16a34a;
      color: #041305;
    }
    .status-line {
      margin-top: 8px;
      font-size: 13px;
      color: #737373;
    }
    .status-line.success { color: #22c55e; }
    .status-line.error { color: #ef4444; }
    .auth-form {
      display: none;
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid #262626;
    }
    .auth-form.visible { display: block; }
    .picker-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 10px;
    }
    .picker {
      border: 1px dashed #3a3a3a;
      border-radius: 12px;
      padding: 10px;
      text-align: center;
      background: #101010;
    }
    .picker input {
      width: 100%;
      margin-top: 8px;
    }
    .selected-file {
      background: #0b0b0b;
      border: 1px solid #2a2a2a;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      color: #a3a3a3;
      margin-bottom: 12px;
      word-break: break-word;
    }
    .result-card {
      display: none;
      margin-top: 14px;
      background: #0f1310;
      border: 1px solid #22c55e30;
      border-radius: 12px;
      padding: 14px;
      font-size: 13px;
      color: #e5e5e5;
    }
    .result-card.visible { display: block; }
    .result-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
    }
    .result-row span { color: #737373; }
    .result-row strong { color: #fff; }
    .verify-link {
      display: inline-block;
      margin-top: 8px;
      color: #22c55e;
      font-weight: 600;
    }
    @media (max-width: 640px) {
      .upload-shell { padding-top: 20px; }
      .panel h1 { font-size: 23px; }
      .picker-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  ${renderNav()}
  <div class="container">
    <div class="upload-shell">
      <section class="panel">
        <h1>Browser Upload (Beta)</h1>
        <p class="muted">Authentic captures, verified.</p>
        <div class="feature-list">
          <div class="feature-row"><span class="feature-icon">&#x1F4F7;</span><span>Capture photos or videos directly in browser.</span></div>
          <div class="feature-row"><span class="feature-icon">&#x2713;</span><span>Get a public verification result link after upload.</span></div>
          <div class="feature-row"><span class="feature-icon">&#x1F517;</span><span>Share proof with transparent verification status and trust tier.</span></div>
        </div>
      </section>

      <section class="panel trust-warning">
        <strong>Trust Tier Notice</strong>
        <p class="muted">Browser uploads are a lower trust tier than native, device-attested captures. They should not be treated as equivalent proof guarantees.</p>
      </section>

      <section class="panel">
        <h2>Get Started</h2>
        <p class="muted">Use ProveIT anonymously right away, or sign in to an existing account.</p>
        <div class="row" style="margin-top:10px;">
          <button id="continueAnonButton" class="action-btn primary">Get Started</button>
          <button id="toggleAuthButton" class="action-btn">Sign In or Create Account</button>
          <button id="signOutButton" class="action-btn">Sign Out</button>
        </div>
        <div id="authStatus" class="status-line">Not signed in.</div>
        <div id="authForm" class="auth-form">
          <label class="field-label" for="emailInput">Email</label>
          <input id="emailInput" type="text" placeholder="you@example.com" autocomplete="email" />
          <label class="field-label" for="passwordInput" style="margin-top:10px;">Password</label>
          <input id="passwordInput" type="password" placeholder="Your password" autocomplete="current-password" />
          <div class="row" style="margin-top:10px;">
            <button id="signInButton" class="action-btn">Sign In</button>
            <button id="signUpButton" class="action-btn">Create Account</button>
            <button id="cancelAuthButton" class="action-btn">Cancel</button>
          </div>
        </div>
      </section>

      <section class="panel">
        <h2>Upload Capture</h2>
        <div class="picker-grid">
          <div class="picker">
            <div style="font-weight:600;color:#fff;">Image</div>
            <div class="muted" style="font-size:12px;margin-top:4px;">Photo upload or mobile camera capture</div>
            <input id="imageInput" type="file" accept="image/*" capture="environment" />
          </div>
          <div class="picker">
            <div style="font-weight:600;color:#fff;">Video</div>
            <div class="muted" style="font-size:12px;margin-top:4px;">Video upload or mobile camera capture</div>
            <input id="videoInput" type="file" accept="video/*" capture="environment" />
          </div>
        </div>

        <div id="selectedFile" class="selected-file">No file selected.</div>
        <button id="uploadButton" class="action-btn primary" disabled>Upload And Verify</button>
        <div id="uploadStatus" class="status-line"></div>

        <div id="resultCard" class="result-card" aria-live="polite">
          <div class="result-row"><span>Verification status</span><strong id="resultStatus">-</strong></div>
          <div class="result-row"><span>Trust tier</span><strong id="resultTrust">-</strong></div>
          <div class="result-row"><span>Outcome</span><strong id="resultMessage">-</strong></div>
          <a id="resultVerifyLink" class="verify-link" href="#" target="_blank" rel="noopener" style="display:none;">Open Public Verify Page</a>
        </div>
      </section>
    </div>
  </div>
  ${renderFooter()}

  <script${nonceAttr}>
    (function() {
      var SESSION_KEY = 'proveit.webapp.auth_session';
      var DEFAULT_API_BASE = ${JSON.stringify(input.initialApiBaseUrl)};

      var continueAnonButton = document.getElementById('continueAnonButton');
      var toggleAuthButton = document.getElementById('toggleAuthButton');
      var cancelAuthButton = document.getElementById('cancelAuthButton');
      var signInButton = document.getElementById('signInButton');
      var signUpButton = document.getElementById('signUpButton');
      var signOutButton = document.getElementById('signOutButton');
      var authForm = document.getElementById('authForm');
      var authStatus = document.getElementById('authStatus');
      var emailInput = document.getElementById('emailInput');
      var passwordInput = document.getElementById('passwordInput');

      var imageInput = document.getElementById('imageInput');
      var videoInput = document.getElementById('videoInput');
      var selectedFile = document.getElementById('selectedFile');
      var uploadButton = document.getElementById('uploadButton');
      var uploadStatus = document.getElementById('uploadStatus');

      var resultCard = document.getElementById('resultCard');
      var resultStatus = document.getElementById('resultStatus');
      var resultTrust = document.getElementById('resultTrust');
      var resultMessage = document.getElementById('resultMessage');
      var resultVerifyLink = document.getElementById('resultVerifyLink');

      var chosenFile = null;
      var sessionState = null;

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

      function nowSeconds() {
        return Math.floor(Date.now() / 1000);
      }

      function setStatus(element, message, kind) {
        element.textContent = message;
        element.className = 'status-line' + (kind ? (' ' + kind) : '');
      }

      function trustFromPayload(payload) {
        if (payload && payload.trust && payload.trust.label) return payload.trust;
        return {
          label: 'Browser Upload (Lower Trust Tier)',
          description: 'Uploaded via browser without native device attestation guarantees.'
        };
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

      function sessionLabel() {
        if (!sessionState) return 'Not signed in.';
        if (sessionState.user && sessionState.user.is_anonymous) {
          return 'Anonymous session ready.';
        }
        if (sessionState.user && sessionState.user.email) {
          return 'Signed in as ' + sessionState.user.email;
        }
        return 'Signed in.';
      }

      function consumeSessionPayload(payload) {
        if (!payload || !payload.session || !payload.session.access_token) {
          throw new Error('No session returned');
        }
        saveSession(payload.session);
        setStatus(authStatus, sessionLabel(), 'success');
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

      async function refreshSession() {
        if (!sessionState || !sessionState.refresh_token) {
          clearSession();
          return null;
        }
        try {
          var refreshed = await webAuth('/app/auth/refresh', {
            refresh_token: sessionState.refresh_token
          });
          consumeSessionPayload(refreshed);
          return sessionState.access_token;
        } catch (_err) {
          clearSession();
          setStatus(authStatus, 'Session expired. Tap Get Started again.', 'error');
          return null;
        }
      }

      async function getValidAccessToken() {
        if (!sessionState) return null;
        if (sessionState.expires_at && sessionState.expires_at > nowSeconds() + 30) {
          return sessionState.access_token;
        }
        if (!sessionState.refresh_token) {
          clearSession();
          return null;
        }
        return refreshSession();
      }

      async function computeSha256Hex(file) {
        if (!window.crypto || !window.crypto.subtle) {
          return null;
        }
        var bytes = await file.arrayBuffer();
        var digest = await window.crypto.subtle.digest('SHA-256', bytes);
        var hashBytes = new Uint8Array(digest);
        var out = '';
        for (var i = 0; i < hashBytes.length; i += 1) {
          out += hashBytes[i].toString(16).padStart(2, '0');
        }
        return out;
      }

      function setAuthFormVisible(visible) {
        if (visible) {
          authForm.classList.add('visible');
        } else {
          authForm.classList.remove('visible');
        }
      }

      function loadStoredState() {
        loadSession();
        setStatus(authStatus, sessionLabel(), sessionState ? 'success' : undefined);
      }

      continueAnonButton.addEventListener('click', async function() {
        continueAnonButton.disabled = true;
        try {
          var payload = await webAuth('/app/auth/anonymous');
          consumeSessionPayload(payload);
          setAuthFormVisible(false);
        } catch (err) {
          setStatus(authStatus, err && err.message ? err.message : 'Anonymous sign-in failed.', 'error');
        } finally {
          continueAnonButton.disabled = false;
        }
      });

      toggleAuthButton.addEventListener('click', function() {
        setAuthFormVisible(true);
      });

      cancelAuthButton.addEventListener('click', function() {
        setAuthFormVisible(false);
      });

      signInButton.addEventListener('click', async function() {
        var email = emailInput.value.trim();
        var password = passwordInput.value;
        if (!email || !password) {
          setStatus(authStatus, 'Enter email and password first.', 'error');
          return;
        }
        signInButton.disabled = true;
        try {
          var payload = await webAuth('/app/auth/sign-in', { email: email, password: password });
          consumeSessionPayload(payload);
          setAuthFormVisible(false);
        } catch (err) {
          setStatus(authStatus, err && err.message ? err.message : 'Sign in failed.', 'error');
        } finally {
          signInButton.disabled = false;
        }
      });

      signUpButton.addEventListener('click', async function() {
        var email = emailInput.value.trim();
        var password = passwordInput.value;
        if (!email || !password) {
          setStatus(authStatus, 'Enter email and password first.', 'error');
          return;
        }
        signUpButton.disabled = true;
        try {
          var payload = await webAuth('/app/auth/sign-up', { email: email, password: password });
          if (payload.needs_confirmation) {
            setStatus(authStatus, payload.message || 'Account created. Check email to confirm.', 'success');
            return;
          }
          consumeSessionPayload(payload);
          setAuthFormVisible(false);
        } catch (err) {
          setStatus(authStatus, err && err.message ? err.message : 'Sign up failed.', 'error');
        } finally {
          signUpButton.disabled = false;
        }
      });

      signOutButton.addEventListener('click', async function() {
        clearSession();
        passwordInput.value = '';
        setStatus(authStatus, 'Signed out.');
        await webAuth('/app/auth/sign-out');
      });

      function onFileSelected(file) {
        chosenFile = file || null;
        if (!chosenFile) {
          selectedFile.textContent = 'No file selected.';
          uploadButton.disabled = true;
          return;
        }
        selectedFile.textContent = 'Selected: ' + chosenFile.name + ' (' + chosenFile.type + ', ' + chosenFile.size + ' bytes)';
        uploadButton.disabled = false;
      }

      imageInput.addEventListener('change', function() {
        onFileSelected(imageInput.files && imageInput.files[0] ? imageInput.files[0] : null);
      });

      videoInput.addEventListener('change', function() {
        onFileSelected(videoInput.files && videoInput.files[0] ? videoInput.files[0] : null);
      });

      uploadButton.addEventListener('click', async function() {
        if (!chosenFile) {
          setStatus(uploadStatus, 'Choose a file before uploading.', 'error');
          return;
        }

        var token = await getValidAccessToken();
        if (!token) {
          setStatus(uploadStatus, 'Tap Get Started first.', 'error');
          return;
        }

        var fileHash = null;
        try {
          fileHash = await computeSha256Hex(chosenFile);
        } catch (_hashErr) {
          fileHash = null;
        }

        setStatus(uploadStatus, 'Uploading...');
        uploadButton.disabled = true;
        resultCard.classList.remove('visible');
        resultVerifyLink.style.display = 'none';

        try {
          var metadata = {
            captured_at: new Date().toISOString(),
            media_type: chosenFile.type.indexOf('video/') === 0 ? 'video' : 'image'
          };
          if (fileHash) {
            metadata.client_hash = fileHash;
          }

          var formData = new FormData();
          formData.append('file', chosenFile, chosenFile.name);
          formData.append('metadata', JSON.stringify(metadata));

          var response = await fetch(getApiBase() + '/api/v1/captures', {
            method: 'POST',
            headers: {
              Authorization: 'Bearer ' + token
            },
            body: formData
          });

          var payload = {};
          try {
            payload = await response.json();
          } catch (_parseErr) {
            payload = {};
          }

          if (!response.ok) {
            var errorMessage = (payload && payload.error) ? payload.error : 'Upload failed';
            throw new Error(errorMessage);
          }

          var trust = trustFromPayload(payload);
          var status = payload && payload.capture && payload.capture.verification_status
            ? String(payload.capture.verification_status).toUpperCase()
            : 'UNKNOWN';
          var verifyId = payload && payload.capture && payload.capture.id ? payload.capture.id : null;
          var verifyUrl = verifyId ? (getApiBase() + '/verify/' + verifyId) : null;

          resultStatus.textContent = status;
          resultTrust.textContent = trust.label || 'Browser Upload (Lower Trust Tier)';
          resultMessage.textContent = payload && payload.message ? payload.message : 'Upload complete.';
          resultCard.classList.add('visible');

          if (verifyUrl) {
            resultVerifyLink.href = verifyUrl;
            resultVerifyLink.style.display = 'inline-block';
          }

          setStatus(uploadStatus, 'Upload completed.', 'success');
        } catch (err) {
          setStatus(uploadStatus, err && err.message ? err.message : 'Upload failed.', 'error');
        } finally {
          uploadButton.disabled = false;
        }
      });

      loadStoredState();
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
