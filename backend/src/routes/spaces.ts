import { Router } from 'express';
import { config } from '../config';

export const spacesInviteRouter = Router();

const appleTeamId = 'TDSBZM3Z79';
const productionInviteHosts = new Set(['proveit-app.com', 'www.proveit-app.com']);
const developmentInviteHosts = new Set(['dev.proveit-app.com']);
const productionIOSBundleIds = ['ltd.proveitapp.ios'];
const developmentIOSBundleIds = ['ltd.proveitapp.ios.devtest'];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizedHostname(hostname: string | undefined): string {
  return (hostname ?? '').trim().toLowerCase().replace(/:\d+$/, '');
}

function iosBundleIdsForHostname(hostname: string | undefined): string[] {
  const normalized = normalizedHostname(hostname);

  if (developmentInviteHosts.has(normalized)) {
    return developmentIOSBundleIds;
  }

  if (productionInviteHosts.has(normalized)) {
    return productionIOSBundleIds;
  }

  return productionIOSBundleIds;
}

function inviteBaseUrlForHostname(hostname: string | undefined): string {
  const normalized = normalizedHostname(hostname);

  if (developmentInviteHosts.has(normalized) || productionInviteHosts.has(normalized)) {
    return `https://${normalized}`;
  }

  return config.appBaseUrl.replace(/\/$/, '');
}

export function appleAppSiteAssociation(hostname?: string) {
  const iosBundleIds = iosBundleIdsForHostname(hostname);

  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: iosBundleIds.map((bundleId) => `${appleTeamId}.${bundleId}`),
          components: [
            {
              '/': '/spaces/invite/*',
              comment: 'Open ProveIT space invitations in the iOS app.',
            },
          ],
        },
      ],
    },
  };
}

spacesInviteRouter.get('/invite/:token', (req, res) => {
  const token = req.params.token.trim();
  const inviteUrl = `${inviteBaseUrlForHostname(req.hostname)}/spaces/invite/${encodeURIComponent(token)}`;
  const customSchemeUrl = `proveit://spaces/invite/${encodeURIComponent(token)}`;
  const nonce = res.locals.cspNonce;

  res.type('html').send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="apple-itunes-app" content="app-id=6761657598, app-argument=${escapeHtml(inviteUrl)}">
  <title>Open ProveIT Space</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font: 16px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f6f4ef;
      color: #181713;
    }
    main {
      width: min(420px, calc(100vw - 32px));
      text-align: center;
      padding: 32px 24px;
      background: #fff;
      border: 1px solid rgba(0,0,0,.08);
      border-radius: 18px;
      box-shadow: 0 18px 48px rgba(0,0,0,.10);
    }
    h1 { margin: 0 0 10px; font-size: 26px; line-height: 1.15; }
    p { margin: 0 0 24px; color: #5f5b52; line-height: 1.45; }
    a {
      display: block;
      margin-top: 10px;
      padding: 13px 16px;
      border-radius: 12px;
      text-decoration: none;
      font-weight: 700;
    }
    .primary { background: #f7ba24; color: #111; }
    .secondary { color: #333; background: #efede7; }
  </style>
</head>
<body>
  <main>
    <h1>Open this Space in ProveIT</h1>
    <p>The invitation opens in the iOS app when it is installed. Otherwise, install ProveIT from the App Store.</p>
    <a class="primary" href="${escapeHtml(customSchemeUrl)}">Open ProveIT</a>
    <a class="secondary" href="${escapeHtml(config.appStoreUrl)}">Download for iOS</a>
  </main>
  <script nonce="${escapeHtml(nonce)}">
    window.setTimeout(function () {
      window.location.href = ${JSON.stringify(config.appStoreUrl)};
    }, 900);
    window.location.href = ${JSON.stringify(customSchemeUrl)};
  </script>
</body>
</html>`);
});
