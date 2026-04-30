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
    :root {
      --brand: #f7ba24;
      --brand-hover: #e5a80f;
      --brand-soft: rgba(247, 186, 36, 0.14);
      --brand-border: rgba(247, 186, 36, 0.32);
      --brand-shadow: rgba(247, 186, 36, 0.28);
      --on-brand: #050505;
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e5e5e5;
      min-height: 100vh;
    }
    a { color: var(--brand); text-decoration: none; }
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
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 20px;
      font-weight: 700;
      color: #fff;
      text-decoration: none;
      letter-spacing: -0.5px;
    }
    .nav-logo:hover { text-decoration: none; }
    .nav-mark {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      background: var(--brand);
      color: var(--on-brand);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 900;
      line-height: 1;
      box-shadow: 0 4px 14px var(--brand-shadow);
    }
    .nav-logo span:not(.nav-mark) { color: var(--brand); }
    .nav-links {
      display: flex;
      gap: 20px;
      align-items: center;
      flex: 0 0 auto;
    }
    .nav-links a {
      font-size: 13px;
      color: #a3a3a3;
      font-weight: 500;
      text-decoration: none;
      transition: color 0.15s;
      white-space: nowrap;
    }
    .nav-links a:hover { color: #fff; text-decoration: none; }
    .nav-links .nav-cta {
      background: var(--brand);
      color: var(--on-brand);
      padding: 6px 14px;
      border-radius: 8px;
      font-weight: 600;
      font-size: 13px;
    }
    .nav-links .nav-cta:hover { background: var(--brand-hover); }

    @media (max-width: 520px) {
      .nav {
        padding: 0 12px;
      }
      .nav-inner {
        gap: 10px;
        height: 58px;
      }
      .nav-logo {
        gap: 6px;
        font-size: 15px;
        letter-spacing: -0.25px;
        flex: 0 1 auto;
        min-width: 0;
      }
      .nav-mark {
        width: 20px;
        height: 20px;
        border-radius: 5px;
        font-size: 13px;
        flex-shrink: 0;
      }
      .nav-links {
        gap: 8px;
        justify-content: flex-end;
        flex: 1 1 auto;
        min-width: 0;
      }
      .nav-links a {
        font-size: 10px;
        letter-spacing: -0.1px;
        flex: 0 0 auto;
        line-height: 1;
      }
      .nav-links .nav-cta {
        padding: 5px 10px;
        font-size: 11px;
        border-radius: 9px;
      }
    }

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
      <a href="/" class="nav-logo"><span class="nav-mark">&#x2713;</span>Prove<span>IT</span></a>
      <div class="nav-links">
        <a href="/#how-it-works">How it works</a>
        <a href="/app/upload">Upload (Beta)</a>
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
    <div style="margin-bottom:8px;">
      <a href="/privacy">Privacy Policy</a>
      <span style="margin:0 8px;color:#333;">&middot;</span>
      <a href="/terms">Terms of Service</a>
      <span style="margin:0 8px;color:#333;">&middot;</span>
      <a href="/support">Support</a>
    </div>
    &copy; ${year} ProveIT. All rights reserved.
  </footer>`;
}

/** Shared CSS for full-page auth result screens (confirmed, password reset, etc.) */
export function authPageStyles(): string {
  return `
    .auth-page {
      text-align: center;
      padding: 100px 0 80px;
      min-height: 60vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .auth-icon {
      width: 80px;
      height: 80px;
      margin: 0 auto 24px;
      background: linear-gradient(135deg, var(--brand), var(--brand-hover));
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 40px;
      box-shadow: 0 8px 32px var(--brand-shadow);
      color: var(--on-brand);
    }
    .auth-page h1 {
      font-size: 28px;
      font-weight: 800;
      color: #fff;
      margin-bottom: 12px;
      letter-spacing: -0.5px;
    }
    .auth-page p {
      font-size: 16px;
      color: #a3a3a3;
      max-width: 400px;
      margin: 0 auto;
      line-height: 1.6;
    }
    .auth-page .subtitle {
      font-size: 14px;
      color: #525252;
      margin-top: 24px;
    }
    .auth-page .home-link {
      display: inline-block;
      margin-top: 32px;
      padding: 12px 28px;
      background: var(--brand);
      color: var(--on-brand);
      font-weight: 600;
      font-size: 15px;
      border-radius: 10px;
      text-decoration: none;
      transition: background 0.2s;
    }
    .auth-page .home-link:hover { background: var(--brand-hover); }
  `;
}

/** Shared CSS for the report button + modal overlay */
export function reportStyles(): string {
  return `
    .report-section {
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid #262626;
      text-align: center;
    }
    .report-trigger {
      background: none;
      border: none;
      color: #525252;
      font-size: 12px;
      cursor: pointer;
      padding: 4px 8px;
      transition: color 0.15s;
    }
    .report-trigger:hover { color: #ef4444; }
    .report-overlay {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.7);
      z-index: 1000;
      align-items: center;
      justify-content: center;
    }
    .report-overlay.active { display: flex; }
    .report-modal {
      background: #171717;
      border: 1px solid #333;
      border-radius: 12px;
      padding: 24px;
      width: 90%;
      max-width: 400px;
    }
    .report-modal h3 {
      margin: 0 0 16px;
      font-size: 16px;
      font-weight: 600;
      color: #fff;
    }
    .report-modal label {
      display: block;
      font-size: 13px;
      color: #a3a3a3;
      margin-bottom: 6px;
    }
    .report-modal select,
    .report-modal textarea {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #333;
      border-radius: 8px;
      background: #0a0a0a;
      color: #e5e5e5;
      font-size: 13px;
      font-family: inherit;
      box-sizing: border-box;
    }
    .report-modal select { margin-bottom: 12px; }
    .report-modal textarea {
      resize: vertical;
      min-height: 60px;
      margin-bottom: 16px;
    }
    .report-actions {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
    .report-cancel {
      padding: 8px 16px;
      border: 1px solid #333;
      border-radius: 8px;
      background: none;
      color: #a3a3a3;
      font-size: 13px;
      cursor: pointer;
    }
    .report-cancel:hover { color: #fff; border-color: #555; }
    .report-submit {
      padding: 8px 16px;
      border: none;
      border-radius: 8px;
      background: #ef4444;
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s;
    }
    .report-submit:hover { background: #dc2626; }
    .report-submit:disabled { opacity: 0.5; cursor: not-allowed; }
    .report-msg {
      font-size: 12px;
      margin-top: 10px;
      text-align: center;
    }
    .report-msg.success { color: var(--brand); }
    .report-msg.error { color: #ef4444; }
  `;
}

/**
 * Renders a report modal overlay + its JavaScript.
 * @param targetType  'CAPTURE' or 'PROFILE'
 * @param targetId    The UUID of the item being reported
 * @param label       Display text, e.g. "Report this content" or "Report this user"
 * @param defaultReason  First option in the dropdown
 */
function escapeJsString(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"')
    .replace(/</g, '\\x3c').replace(/>/g, '\\x3e').replace(/\n/g, '\\n');
}

export function renderReportWidget(
  targetType: 'CAPTURE' | 'PROFILE',
  targetId: string,
  label: string,
  nonce?: string,
): string {
  const reasons = targetType === 'PROFILE'
    ? [
        { value: 'IMPERSONATION', text: 'Impersonation' },
        { value: 'SPAM', text: 'Spam or misleading' },
        { value: 'INAPPROPRIATE', text: 'Inappropriate or harmful' },
        { value: 'COPYRIGHT', text: 'Copyright violation' },
        { value: 'OTHER', text: 'Other' },
      ]
    : [
        { value: 'INAPPROPRIATE', text: 'Inappropriate or harmful' },
        { value: 'SPAM', text: 'Spam or misleading' },
        { value: 'IMPERSONATION', text: 'Impersonation' },
        { value: 'COPYRIGHT', text: 'Copyright violation' },
        { value: 'OTHER', text: 'Other' },
      ];

  const options = reasons.map((r) => `<option value="${r.value}">${escapeHtml(r.text)}</option>`).join('');
  const heading = targetType === 'PROFILE' ? 'Report User' : 'Report Content';

  return `
  <div class="report-section">
    <button class="report-trigger" id="reportTrigger">&#x1F6A9; ${escapeHtml(label)}</button>
  </div>

  <div class="report-overlay" id="reportOverlay">
    <div class="report-modal">
      <h3>${escapeHtml(heading)}</h3>
      <label for="reportReason">Reason</label>
      <select id="reportReason">${options}</select>
      <label for="reportDetails">Details (optional)</label>
      <textarea id="reportDetails" placeholder="Provide additional context..." maxlength="1000"></textarea>
      <div class="report-actions">
        <button class="report-cancel" id="reportCancelBtn">Cancel</button>
        <button class="report-submit" id="reportSubmitBtn">Submit Report</button>
      </div>
      <div class="report-msg" id="reportMsg"></div>
    </div>
  </div>

  <script${nonce ? ` nonce="${escapeHtml(nonce)}"` : ''}>
    (function() {
      var overlay = document.getElementById('reportOverlay');
      var trigger = document.getElementById('reportTrigger');
      var cancelBtn = document.getElementById('reportCancelBtn');
      var submitBtn = document.getElementById('reportSubmitBtn');
      var msg = document.getElementById('reportMsg');

      function openReport() { overlay.classList.add('active'); }
      function closeReport() {
        overlay.classList.remove('active');
        msg.textContent = '';
      }

      trigger.addEventListener('click', openReport);
      cancelBtn.addEventListener('click', closeReport);
      overlay.addEventListener('click', function(e) {
        if (e.target === overlay) closeReport();
      });

      submitBtn.addEventListener('click', function() {
        submitBtn.disabled = true;
        msg.textContent = '';
        msg.className = 'report-msg';
        fetch('/report-content', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetType: '${escapeJsString(targetType)}',
            targetId: '${escapeJsString(targetId)}',
            reason: document.getElementById('reportReason').value,
            details: document.getElementById('reportDetails').value || undefined
          })
        })
        .then(function(r) {
          if (r.ok) {
            msg.className = 'report-msg success';
            msg.textContent = 'Report submitted. Thank you.';
            setTimeout(closeReport, 2000);
          } else {
            return r.json().then(function(d) { throw new Error(d.error || 'Failed to submit'); });
          }
        })
        .catch(function(e) {
          msg.className = 'report-msg error';
          msg.textContent = e.message;
        })
        .finally(function() { submitBtn.disabled = false; });
      });
    })();
  </script>`;
}
