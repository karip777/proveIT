import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { threeWordCode } from '../lib/hashWordMapper';
import { sharedStyles, authPageStyles, renderNav, renderFooter, escapeHtml } from '../lib/htmlShared';

export const websiteRouter = Router();

const lookupSchema = z.object({
  q: z.string().max(256).default(''),
});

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
      font-size: 40px;
      font-weight: 800;
      color: #fff;
      letter-spacing: -1px;
      line-height: 1.1;
      margin-bottom: 12px;
    }
    .hero h1 .accent { color: #22c55e; }
    .hero p {
      font-size: 17px;
      color: #a3a3a3;
      max-width: 480px;
      margin: 0 auto 32px;
      line-height: 1.6;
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

    /* How it works */
    .section { padding: 48px 0; }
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
      margin-bottom: 40px;
      letter-spacing: -0.5px;
    }
    .steps {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 20px;
    }
    .step {
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
      padding: 24px;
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
      margin-bottom: 6px;
    }
    .step p {
      font-size: 13px;
      color: #737373;
      line-height: 1.5;
    }

    /* Features */
    .features {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 16px;
    }
    .feature {
      display: flex;
      align-items: flex-start;
      gap: 14px;
      padding: 20px;
      background: #171717;
      border: 1px solid #262626;
      border-radius: 14px;
    }
    .feature-icon {
      flex-shrink: 0;
      width: 40px;
      height: 40px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
    }
    .feature h3 {
      font-size: 14px;
      font-weight: 600;
      color: #fff;
      margin-bottom: 3px;
    }
    .feature p {
      font-size: 12px;
      color: #737373;
      line-height: 1.5;
    }

    /* CTA */
    .cta {
      text-align: center;
      padding: 48px 0 32px;
      border-top: 1px solid #1a1a1a;
    }
    .cta h2 {
      font-size: 24px;
      font-weight: 700;
      color: #fff;
      margin-bottom: 8px;
    }
    .cta p {
      font-size: 14px;
      color: #737373;
      margin-bottom: 20px;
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

    @media (max-width: 480px) {
      .hero { padding: 48px 0 32px; }
      .hero h1 { font-size: 30px; }
      .hero p { font-size: 15px; }
      .search-box input { padding: 12px 14px; font-size: 14px; }
      .search-box button { padding: 12px 16px; font-size: 14px; }
    }
  </style>
</head>
<body>
  ${renderNav()}

  <div class="container">
    <!-- Hero -->
    <div class="hero">
      <div class="hero-shield">&#x1F6E1;</div>
      <h1>Prove any photo or<br>video is <span class="accent">real</span></h1>
      <p>ProveIT cryptographically verifies that photos and videos haven't been altered, edited, or generated by AI.</p>

      <div class="search-box">
        <form action="/lookup" method="POST">
          <input type="text" name="q" placeholder="Enter word code, hash, or verification link..." autocomplete="off" />
          <button type="submit">Verify</button>
        </form>
        <div class="search-hint">Try: ocean-bright-summit &nbsp;|&nbsp; ocean bright summit &nbsp;|&nbsp; ocean,bright,summit &nbsp;|&nbsp; a SHA-256 hash</div>
      </div>
    </div>

    <!-- How it works -->
    <div class="section">
      <div class="section-title">How it works</div>
      <h2>Three steps to truth</h2>
      <div class="steps">
        <div class="step">
          <div class="step-num">1</div>
          <h3>Capture</h3>
          <p>Take a photo or video with the ProveIT app. A cryptographic fingerprint is generated instantly.</p>
        </div>
        <div class="step">
          <div class="step-num">2</div>
          <h3>Verify</h3>
          <p>The fingerprint is sent to our servers and independently re-computed. If it matches, the media is certified authentic.</p>
        </div>
        <div class="step">
          <div class="step-num">3</div>
          <h3>Share</h3>
          <p>Share a watermarked version with a unique three-word code. Anyone can look it up here to confirm authenticity.</p>
        </div>
      </div>
    </div>

    <!-- Features -->
    <div class="section">
      <div class="section-title">Why ProveIT</div>
      <h2>Built for trust</h2>
      <div class="features">
        <div class="feature">
          <div class="feature-icon" style="background:#22c55e15;color:#22c55e;">&#x1F512;</div>
          <div>
            <h3>SHA-256 Hashing</h3>
            <p>Every pixel is fingerprinted using the same algorithm that secures blockchains and banking.</p>
          </div>
        </div>
        <div class="feature">
          <div class="feature-icon" style="background:#3b82f620;color:#3b82f6;">&#x1F4F1;</div>
          <div>
            <h3>Capture at Source</h3>
            <p>Hashing happens at the moment of capture, before any editing or transfer is possible.</p>
          </div>
        </div>
        <div class="feature">
          <div class="feature-icon" style="background:#a855f720;color:#a855f7;">&#x1F3F7;</div>
          <div>
            <h3>Three-Word Codes</h3>
            <p>Every verified capture gets a unique, memorable word code like <em>ocean&middot;bright&middot;summit</em>.</p>
          </div>
        </div>
        <div class="feature">
          <div class="feature-icon" style="background:#f59e0b20;color:#f59e0b;">&#x1F30D;</div>
          <div>
            <h3>Public Verification</h3>
            <p>Anyone can verify authenticity right here — no app or account needed.</p>
          </div>
        </div>
      </div>
    </div>

    <!-- CTA -->
    <div class="cta">
      <h2>Get the app</h2>
      <p>Start proving your photos and videos are real.</p>
      <div class="cta-badges">
        <span class="badge-placeholder">iOS — Coming Soon</span>
        <span class="badge-placeholder">Android — Coming Soon</span>
      </div>
    </div>
  </div>

  ${renderFooter()}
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
      <p class="updated">Last updated: February 2026</p>

      <p>ProveIT ("we", "us", "our") operates the ProveIT mobile application and the proveit-app.com website (collectively, the "Service"). This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our Service.</p>

      <h2>1. Information We Collect</h2>

      <h3>1.1 Information You Provide</h3>
      <ul>
        <li><strong>Account Information:</strong> When you create an account, we collect your email address, display name, and username.</li>
        <li><strong>Captures:</strong> Photos and videos you take with the in-app camera are processed for verification. You choose which captures to verify and upload.</li>
        <li><strong>Reports:</strong> If you report content or users, we collect the details you provide in the report.</li>
      </ul>

      <h3>1.2 Information Collected Automatically</h3>
      <ul>
        <li><strong>Device Information:</strong> Device model, operating system version, app version, and a unique device identifier used for capture signing.</li>
        <li><strong>Capture Metadata:</strong> Timestamp of capture and, only if you enable location services, GPS coordinates at the time of capture.</li>
        <li><strong>Cryptographic Hashes:</strong> SHA-256 fingerprints of your captures, used solely for verification.</li>
        <li><strong>Usage Data:</strong> Anonymous analytics such as feature usage and error logs to help us improve the Service.</li>
      </ul>

      <h3>1.3 Information We Do Not Collect</h3>
      <ul>
        <li>We do not access your device's photo library, contacts, or any data outside the ProveIT camera.</li>
        <li>We do not use facial recognition or biometric analysis on your captures.</li>
        <li>We do not sell your personal data to third parties.</li>
      </ul>

      <h2>2. How We Use Your Information</h2>
      <ul>
        <li><strong>Verification:</strong> To cryptographically verify the authenticity and integrity of your captures.</li>
        <li><strong>Account Management:</strong> To create and maintain your account, authenticate your sessions, and enforce security policies.</li>
        <li><strong>Public Attribution:</strong> If you opt in, your username may be displayed alongside your verified captures on the public verification page.</li>
        <li><strong>Blockchain Registration:</strong> Verified capture hashes may be recorded on a public blockchain to provide an immutable proof of authenticity. Only the cryptographic hash is stored on-chain — not the image or video content.</li>
        <li><strong>Content Moderation:</strong> To review reported content and enforce our Terms of Service.</li>
        <li><strong>Service Improvement:</strong> To diagnose issues, analyse trends, and improve the user experience.</li>
      </ul>

      <h2>3. How We Share Your Information</h2>
      <ul>
        <li><strong>Public Verification Pages:</strong> When you verify a capture, its metadata (timestamp, three-word code, verification status, and optionally your username) becomes publicly viewable.</li>
        <li><strong>Blockchain:</strong> Cryptographic hashes of verified captures are stored on a public blockchain and are inherently public and immutable.</li>
        <li><strong>Service Providers:</strong> We use Supabase for authentication and storage, and cloud hosting providers for infrastructure. These providers process data on our behalf under strict confidentiality obligations.</li>
        <li><strong>Legal Requirements:</strong> We may disclose information if required to do so by law or in response to valid legal process.</li>
      </ul>

      <h2>4. Data Storage &amp; Security</h2>
      <p>Unverified captures are stored only on your device in the app's private sandbox. Verified captures are uploaded to our secure servers and stored in encrypted cloud storage. We use industry-standard security measures including TLS encryption in transit, encrypted storage at rest, and role-based access controls.</p>
      <p>Authentication tokens are stored in the iOS Keychain with hardware-level security (<code>kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly</code>).</p>

      <h2>5. Data Retention</h2>
      <ul>
        <li><strong>Local captures:</strong> Stored on your device until you delete them or delete your account.</li>
        <li><strong>Verified captures:</strong> Retained on our servers for the lifetime of the Service. Blockchain records are permanent and cannot be deleted.</li>
        <li><strong>Account data:</strong> Retained until you delete your account. Upon deletion, your profile and associated data are removed from our servers, but blockchain records and publicly shared verifications persist.</li>
      </ul>

      <h2>6. Your Rights</h2>
      <p>Depending on your jurisdiction, you may have the right to:</p>
      <ul>
        <li>Access the personal data we hold about you.</li>
        <li>Request correction of inaccurate data.</li>
        <li>Request deletion of your account and personal data (subject to blockchain immutability).</li>
        <li>Withdraw consent for optional features like location services or public attribution.</li>
        <li>Object to or restrict certain processing of your data.</li>
      </ul>
      <p>To exercise these rights, contact us at <a href="mailto:privacy@proveit-app.com">privacy@proveit-app.com</a>.</p>

      <h2>7. Location Data</h2>
      <p>Location data is entirely optional. You can enable or disable location embedding in the app's Privacy settings at any time. When disabled, no GPS coordinates are captured or transmitted. When enabled, coordinates are embedded in the capture's C2PA metadata and stored with the verification record.</p>

      <h2>8. Children's Privacy</h2>
      <p>The Service is not intended for children under 13 years of age. We do not knowingly collect personal information from children under 13. If we become aware that we have collected data from a child under 13, we will delete it promptly.</p>

      <h2>9. Changes to This Policy</h2>
      <p>We may update this Privacy Policy from time to time. We will notify you of material changes by posting the new policy on this page and updating the "Last updated" date. Continued use of the Service after changes constitutes acceptance of the revised policy.</p>

      <h2>10. Contact Us</h2>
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
      <p class="updated">Last updated: February 2026</p>

      <p>Welcome to ProveIT. By using the ProveIT mobile application and the proveit-app.com website (the "Service"), you agree to be bound by these Terms of Service ("Terms"). If you do not agree to these Terms, do not use the Service.</p>

      <h2>1. Overview</h2>
      <p>ProveIT is a media authentication platform that allows users to capture photos and videos, cryptographically verify their authenticity, and share verifiable proof that media has not been altered. The Service includes a mobile camera application, a verification website, and blockchain-based proof of authenticity.</p>

      <h2>2. Eligibility</h2>
      <p>You must be at least 13 years of age to use the Service. By using the Service, you represent and warrant that you meet this requirement. If you are under 18, you must have the consent of a parent or legal guardian.</p>

      <h2>3. Accounts</h2>
      <ul>
        <li>You may use the Service anonymously with limited features, or create an account with an email address for full access.</li>
        <li>You are responsible for maintaining the confidentiality of your account credentials.</li>
        <li>You must provide accurate information and keep it up to date.</li>
        <li>You may not impersonate another person or use a misleading username.</li>
        <li>Account usernames, display names, and email addresses may only be changed once every 30 days.</li>
        <li>We reserve the right to suspend or terminate accounts that violate these Terms.</li>
      </ul>

      <h2>4. Acceptable Use</h2>
      <p>You agree not to use the Service to:</p>
      <ul>
        <li>Upload, verify, or share content that is illegal, harmful, threatening, abusive, harassing, defamatory, obscene, or otherwise objectionable.</li>
        <li>Distribute child sexual abuse material (CSAM) or content that exploits minors.</li>
        <li>Impersonate any person or entity, or falsely state or misrepresent your affiliation.</li>
        <li>Attempt to circumvent or manipulate the verification process.</li>
        <li>Interfere with or disrupt the Service, servers, or networks.</li>
        <li>Use automated systems (bots, scrapers) to access the Service without permission.</li>
        <li>Attempt to gain unauthorized access to other users' accounts or data.</li>
        <li>Violate any applicable local, national, or international law.</li>
      </ul>

      <h2>5. Content Ownership &amp; Licensing</h2>
      <ul>
        <li><strong>Your Content:</strong> You retain full ownership of the photos and videos you capture. ProveIT does not claim any intellectual property rights over your content.</li>
        <li><strong>License to ProveIT:</strong> By verifying and uploading content, you grant ProveIT a limited, non-exclusive, worldwide license to store, process, and display the content as necessary to operate the Service (e.g., showing it on the verification page, storing the hash on the blockchain).</li>
        <li><strong>Public Verification:</strong> Verified captures have a public verification page accessible to anyone with the three-word code, verification link, or hash. This is by design and integral to the Service.</li>
        <li><strong>Attribution:</strong> If you opt in to public attribution, your username will be displayed on the verification page. You can control this on a per-capture basis.</li>
      </ul>

      <h2>6. Verification &amp; Blockchain</h2>
      <ul>
        <li>ProveIT verifies that a photo or video has not been altered since the moment of capture within the app. It does <strong>not</strong> verify the truthfulness or context of the content depicted.</li>
        <li>Cryptographic hashes of verified captures may be recorded on a public blockchain. Blockchain records are <strong>permanent and cannot be deleted or modified</strong>.</li>
        <li>The three-word code and verification page provide a convenient lookup, but the blockchain record serves as the ultimate proof of authenticity.</li>
      </ul>

      <h2>7. Content Moderation</h2>
      <ul>
        <li>We reserve the right to review, hide, or remove any content that violates these Terms.</li>
        <li>Users may report content or profiles they believe violate these Terms.</li>
        <li>Accounts that repeatedly violate these Terms may be suspended or permanently banned.</li>
        <li>Moderation actions on our servers (hiding content, suspending accounts) do not affect blockchain records, which remain immutable.</li>
      </ul>

      <h2>8. Privacy</h2>
      <p>Your use of the Service is also governed by our <a href="/privacy">Privacy Policy</a>, which describes how we collect, use, and protect your data. By using the Service, you consent to the practices described in the Privacy Policy.</p>

      <h2>9. Disclaimer of Warranties</h2>
      <p>The Service is provided "as is" and "as available" without warranties of any kind, either express or implied. We do not warrant that:</p>
      <ul>
        <li>The Service will be uninterrupted, timely, secure, or error-free.</li>
        <li>Verification results are infallible — while we use robust cryptographic methods, no system is immune to all forms of manipulation.</li>
        <li>Blockchain networks will remain operational or accessible indefinitely.</li>
      </ul>

      <h2>10. Limitation of Liability</h2>
      <p>To the maximum extent permitted by law, ProveIT and its officers, directors, employees, and agents shall not be liable for any indirect, incidental, special, consequential, or punitive damages, including but not limited to loss of profits, data, or use, arising out of or related to your use of the Service.</p>

      <h2>11. Indemnification</h2>
      <p>You agree to indemnify and hold harmless ProveIT from any claims, damages, losses, or expenses (including reasonable legal fees) arising from your use of the Service, your content, or your violation of these Terms.</p>

      <h2>12. Account Deletion</h2>
      <ul>
        <li>You may delete your account at any time from the app's Profile settings. This requires password verification.</li>
        <li>Upon deletion, your profile, account data, and device registrations are permanently removed from our servers.</li>
        <li>Verified captures and their verification pages may be retained for public verification purposes.</li>
        <li>Blockchain records are immutable and cannot be deleted.</li>
      </ul>

      <h2>13. Changes to These Terms</h2>
      <p>We may update these Terms from time to time. We will notify you of material changes by posting the new Terms on this page and updating the "Last updated" date. Your continued use of the Service after changes take effect constitutes acceptance of the revised Terms.</p>

      <h2>14. Governing Law</h2>
      <p>These Terms shall be governed by and construed in accordance with the laws of the jurisdiction in which ProveIT operates, without regard to conflict of law principles.</p>

      <h2>15. Contact Us</h2>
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
