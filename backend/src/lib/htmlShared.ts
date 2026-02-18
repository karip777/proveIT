/**
 * Shared HTML building blocks for all server-rendered pages.
 * Used by both the landing page (website.ts) and verification page (verify.ts).
 */

export function escapeHtml(str: string): string {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/`/g, '&#96;');
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

/** Base CSS shared by all pages */
export function sharedStyles(): string {
  return `
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e5e5e5;
      min-height: 100vh;
    }
    a { color: #22c55e; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container {
      max-width: 720px;
      width: 100%;
      margin: 0 auto;
      padding: 0 20px;
    }

    /* Nav */
    .nav {
      border-bottom: 1px solid #1a1a1a;
      padding: 0 20px;
    }
    .nav-inner {
      max-width: 720px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      height: 56px;
    }
    .nav-logo {
      font-size: 20px;
      font-weight: 700;
      color: #fff;
      text-decoration: none;
      letter-spacing: -0.5px;
    }
    .nav-logo:hover { text-decoration: none; }
    .nav-logo span { color: #22c55e; }
    .nav-links { display: flex; gap: 20px; align-items: center; }
    .nav-links a {
      font-size: 13px;
      color: #a3a3a3;
      font-weight: 500;
      text-decoration: none;
      transition: color 0.15s;
    }
    .nav-links a:hover { color: #fff; text-decoration: none; }
    .nav-links .nav-cta {
      background: #22c55e;
      color: #000;
      padding: 6px 14px;
      border-radius: 8px;
      font-weight: 600;
      font-size: 13px;
    }
    .nav-links .nav-cta:hover { background: #16a34a; }

    /* Footer */
    .site-footer {
      border-top: 1px solid #1a1a1a;
      padding: 24px 20px;
      text-align: center;
      font-size: 12px;
      color: #525252;
    }
    .site-footer a { color: #525252; }
    .site-footer a:hover { color: #a3a3a3; }
  `;
}

/** Top navigation bar */
export function renderNav(): string {
  return `
  <nav class="nav">
    <div class="nav-inner">
      <a href="/" class="nav-logo">Prove<span>IT</span></a>
      <div class="nav-links">
        <a href="/#how-it-works">How it works</a>
        <a href="/" class="nav-cta">Verify</a>
      </div>
    </div>
  </nav>`;
}

/** Site-wide footer */
export function renderFooter(): string {
  const year = new Date().getFullYear();
  return `
  <footer class="site-footer">
    &copy; ${year} ProveIT. All rights reserved.
  </footer>`;
}
