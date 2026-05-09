# Analytics

ProveIT uses PostHog for public website and product analytics on `proveit-app.com`.

CloudFront access logs and AWS WAF are configured manually in AWS outside this repository. Do not add Cloudflare proxy work for analytics.

## Environment

Set these in `backend/.env` or the deployed backend environment:

```env
PUBLIC_APP_ENV=local
PUBLIC_POSTHOG_KEY=
PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

`PUBLIC_APP_ENV` is frontend-safe and is attached to every PostHog event/pageview as the `app_env` property. It must be one of `local`, `staging`, or `production`; missing or invalid values fall back to `local`.

Recommended values:

| Environment | `PUBLIC_APP_ENV` |
| --- | --- |
| Local development | `local` |
| Staging or preview deploys | `staging` |
| `proveit-app.com` production | `production` |

`PUBLIC_POSTHOG_KEY` is optional. If it is empty, the server renders no PostHog SDK snippet and analytics capture is disabled.

`PUBLIC_POSTHOG_HOST` defaults to the US PostHog ingest host. Use `https://eu.i.posthog.com` for an EU PostHog project.

The PostHog project key can be shared across environments. Keep `PUBLIC_POSTHOG_KEY` and `PUBLIC_POSTHOG_HOST` as the project routing config, and use `PUBLIC_APP_ENV` as the reporting dimension. If ProveIT later moves to separate PostHog projects, the event names can stay unchanged while each deployment receives a different key/host.

For AWS production, these values are read by the ECS task definition from the `proveit/backend/prod` Secrets Manager JSON. Add:

```env
PUBLIC_APP_ENV=production
PUBLIC_POSTHOG_KEY=...
PUBLIC_POSTHOG_HOST=https://us.i.posthog.com
```

They are runtime variables, not Docker build arguments. Public pages are server-rendered by the backend at request time, so the Docker image does not need the PostHog values during `docker build`.

## CSP

The backend keeps the existing nonce-based CSP and adds only the exact PostHog hosts required for the configured region:

| Region | `script-src` | `connect-src` |
| --- | --- | --- |
| US | `https://us-assets.i.posthog.com` | `https://us.i.posthog.com` |
| EU | `https://eu-assets.i.posthog.com` | `https://eu.i.posthog.com` |

No wildcard PostHog hosts, ad pixels, or broad CSP relaxations are used.

## Tracked Events

PostHog normal `$pageview` events are captured for public web pages when `PUBLIC_POSTHOG_KEY` is present. Every PostHog event includes `app_env`.

The public verification page also captures:

| Event | Properties |
| --- | --- |
| `verify_page_viewed` | `proof_id`, `path`, `verification_status`, `media_type`, `source: "web"`, `app_env` |
| `verify_result_loaded` | Same as `verify_page_viewed` |
| `verify_share_clicked` | Same as `verify_page_viewed` |
| `verify_copy_link_clicked` | Same as `verify_page_viewed` |
| `verify_app_store_clicked` | Same as `verify_page_viewed`, emitted if a verify page App Store link is present |
| `verify_open_source_clicked` | Same as `verify_page_viewed`, emitted if a verify page source link is present |

Event names are not environment-prefixed. For example, production verify page views are still named `verify_page_viewed`; filter or break down by `app_env = production` instead.

The browser SDK is configured with session replay disabled and autocapture disabled. No Google Analytics, Meta/TikTok pixels, session replay, or ad tracking are included.

## PostHog Dashboard Filters

For production dashboards in a shared PostHog project:

1. Open the dashboard or insight in PostHog.
2. Add a property filter.
3. Choose event/person property `app_env`.
4. Set the operator to equals.
5. Set the value to `production`.

Use the same property with `local` or `staging` when validating non-production traffic.

## Validation

1. Add a real `PUBLIC_POSTHOG_KEY` to `backend/.env` and set `PUBLIC_APP_ENV=local`.
2. Start the backend with `cd backend && npm run dev`.
3. Visit `http://localhost:3000/` and a public proof URL such as `http://localhost:3000/verify/{id}`.
4. In browser devtools, confirm the page loads `https://us-assets.i.posthog.com/static/array.js` or the EU equivalent.
5. Confirm network requests go only to the configured PostHog ingest host: `https://us.i.posthog.com` or `https://eu.i.posthog.com`.
6. Confirm PostHog receives normal `$pageview` events and `verify_page_viewed`, each with `app_env=local`.
7. Click Share and Copy Link on a verify page and confirm `verify_share_clicked` and `verify_copy_link_clicked`, also with `app_env=local`.
8. Confirm response CSP contains only the exact PostHog asset and ingest hosts for the configured region.
9. In production, repeat the same flow and verify events are still named normally but carry `app_env=production`.
