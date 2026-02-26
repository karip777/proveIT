import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { config } from '../config';
import { threeWordCode } from '../lib/hashWordMapper';
import { sharedStyles, renderNav, renderFooter, escapeHtml } from '../lib/htmlShared';

export const websiteRouter = Router();

// ==================== Landing Page ====================

websiteRouter.get('/', (_req, res) => {
  res.send(renderLandingPage());
});

// ==================== Verification Lookup ====================
// Accepts both POST (form) and GET (query string) so links work too.

websiteRouter.post('/lookup', handleLookup);
websiteRouter.get('/lookup', handleLookup);

async function handleLookup(req: Request, res: Response): Promise<void> {
  // Support both POST body and GET query string
  const rawQuery = (req.body?.q || req.query?.q || '').toString().trim();

  if (!rawQuery) {
    res.redirect('/');
    return;
  }

  try {
    const visibleFilter = { hiddenAt: null, profile: { suspendedAt: null } };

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
    const normalised = rawQuery.replace(/[\u00B7·.\-\s]+/g, '\u00B7').toLowerCase();
    const words = normalised.split('\u00B7');

    if (words.length === 3 && words.every((w: string) => w.length >= 2)) {
      // Fetch captures that passed at least the hash integrity check.
      // PENDING = hash matched but HMAC sig didn't; VERIFIED = both passed.
      const captures = await prisma.capture.findMany({
        where: { verificationStatus: { in: ['VERIFIED', 'PENDING'] }, ...visibleFilter },
        select: { id: true, fileHash: true },
      });

      const match = captures.find((c) => {
        const code = threeWordCode(c.fileHash);
        return code.toLowerCase() === normalised;
      });

      if (match) {
        res.redirect(303, `/verify/${match.id}`);
        return;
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
        <div class="search-hint">Try: ocean&middot;bright&middot;summit &nbsp;|&nbsp; a verification link &nbsp;|&nbsp; a SHA-256 hash</div>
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
