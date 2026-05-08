# Analytics

ProveIT uses PostHog for public website and product analytics on `proveit-app.com`.

CloudFront access logs and AWS WAF are configured manually in AWS outside this repository. Do not add Cloudflare proxy work for analytics.

## Environment

Set these in `backend/.env` or the deployed backend environment:

```env
PUBLIC_POSTHOG_KEY=
PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

`PUBLIC_POSTHOG_KEY` is optional. If it is empty, the server renders no PostHog SDK snippet and analytics capture is disabled.

`PUBLIC_POSTHOG_HOST` defaults to the US PostHog ingest host. Use `https://eu.i.posthog.com` for an EU PostHog project.

## CSP

The backend keeps the existing nonce-based CSP and adds only the exact PostHog hosts required for the configured region:

| Region | `script-src` | `connect-src` |
| --- | --- | --- |
| US | `https://us-assets.i.posthog.com` | `https://us.i.posthog.com` |
| EU | `https://eu-assets.i.posthog.com` | `https://eu.i.posthog.com` |

No wildcard PostHog hosts, ad pixels, or broad CSP relaxations are used.

## Tracked Events

PostHog normal pageviews are enabled for public web pages when `PUBLIC_POSTHOG_KEY` is present.

The public verification page also captures:

| Event | Properties |
| --- | --- |
| `verify_page_viewed` | `proof_id`, `path`, `verification_status`, `media_type`, `source: "web"` |
| `verify_result_loaded` | Same as `verify_page_viewed` |
| `verify_share_clicked` | Same as `verify_page_viewed` |
| `verify_copy_link_clicked` | Same as `verify_page_viewed` |
| `verify_app_store_clicked` | Same as `verify_page_viewed`, emitted if a verify page App Store link is present |
| `verify_open_source_clicked` | Same as `verify_page_viewed`, emitted if a verify page source link is present |

The browser SDK is configured with session replay disabled and autocapture disabled. No Google Analytics, Meta/TikTok pixels, session replay, or ad tracking are included.

## Validation

1. Add a real `PUBLIC_POSTHOG_KEY` to `backend/.env`.
2. Start the backend with `cd backend && npm run dev`.
3. Visit `http://localhost:3000/` and a public proof URL such as `http://localhost:3000/verify/{id}`.
4. In browser devtools, confirm the page loads `https://us-assets.i.posthog.com/static/array.js` or the EU equivalent.
5. Confirm network requests go only to the configured PostHog ingest host: `https://us.i.posthog.com` or `https://eu.i.posthog.com`.
6. Confirm PostHog receives normal pageviews and `verify_page_viewed`.
7. Click Share and Copy Link on a verify page and confirm `verify_share_clicked` and `verify_copy_link_clicked`.
8. Confirm response CSP contains only the exact PostHog asset and ingest hosts for the configured region.
