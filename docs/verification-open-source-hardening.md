# Verification Open-Source Hardening Plan

This plan prepares the verification domain for real customer traffic and future
open-sourcing without preserving MVP compatibility branches indefinitely.

## Target Invariants

- `captures.word_code` is the canonical user-facing lookup code.
- `word_code` is present, normalized, unique, and hash-derived through the
  approved primary, fallback-window, or numeric-suffix algorithm.
- `verified` agrees with `verification_status = 'VERIFIED'`, or `verified` is
  removed as a stored source of truth.
- `/download/{id}` returns canonical bytes whose SHA-256 equals public
  `file_hash`.
- Public `verification_checks` contain attempted checks only. Missing optional
  proof should be modeled as absence or structured metadata, not as a failed
  core check on a verified capture.
- Depth and moire evidence in `captures` has matching persisted
  `verification_logs` entries when it affects public trust.
- Native signatures use `ECDSA-P256`; legacy HMAC records are removed,
  quarantined, or made non-public before HMAC verification support is removed.
- If `c2pa_enabled = true`, public C2PA fields required by the verifier are
  present.

## Sequential PRs

### PR 1: Data Audit And Sanitization Tooling

Branch: `codex/verification-data-sanitize`

Runtime safety: no runtime behavior changes. Safe to merge alone. The audit
tool is read-only. The sanitization tool is dry-run by default and requires
`--apply` before it mutates data.

Adds:

- `npm run audit:verification-data`
- `npm run sanitize:verification-data`
- `backend/scripts/audit-verification-data.ts`
- `backend/scripts/sanitize-verification-data.ts`

The audit checks Supabase data and, unless skipped, executes public API calls
against real verification records:

- `GET /api/v1/verify/{id}`
- `GET /api/v1/lookup?q={word_code}`
- `GET /verify/{id}`
- `GET /download/{id}` with SHA-256 comparison against `file_hash`

Recommended commands:

```bash
cd backend
npm run audit:verification-data -- --api-base=https://proveit-app.com --sample-limit=10 --download-sample-limit=3
npm run audit:verification-data -- --api-base=https://proveit-app.com --sample-limit=10 --download-sample-limit=3 --fail-on-findings
```

Use `--json` to archive output before and after cleanup.

The sanitization tool plans or applies deterministic data cleanup:

- normalizes/backfills collision-safe `word_code`
- syncs `verified` from `verification_status`
- removes failed optional/non-attempted checks from verified captures
- optionally removes legacy `hmac_signature` verification logs with
  `--remove-hmac-logs`
- backfills missing `depth_analysis` and `moire_analysis` logs from stored
  capture evidence
- optionally disables incomplete C2PA claims with
  `--disable-incomplete-c2pa`

Recommended dry-run/apply sequence:

```bash
cd backend
npm run sanitize:verification-data -- --json
npm run sanitize:verification-data -- --apply
npm run audit:verification-data -- --api-base=https://proveit-app.com --sample-limit=10 --download-sample-limit=3 --fail-on-findings
```

If the sanitize dry-run reports manual review items, resolve those before
running `--apply`. In particular, passed legacy `hmac_signature` records require
`--remove-hmac-logs` or a quarantine/reverification decision, and incomplete
C2PA rows require repair or `--disable-incomplete-c2pa`, before runtime fallback
code is removed.

### PR 2: Runtime Contract Cleanup

Runtime safety: depends on PR 1 having been merged and its sanitization having
been applied successfully. Safe to pause before PR 3.

Branch: `codex/verification-runtime-cleanup`

Production sanitization status on 2026-04-28:

- dry-run covered 278 capture rows with 0 manual-review blockers
- applied 10 `word_code` updates, 109 verification-log deletions, and 178
  depth/moire verification-log backfills
- post-sanitization audit checked 278 capture rows, 10 public API samples, and 3
  download hashes with 0 findings

Changes:

- Add database constraints after data passes the strict audit:
  - `word_code` non-null
  - unique normalized word-code index/constraint
  - `verified = (verification_status = 'VERIFIED')`
- Remove startup data backfills.
- Remove `wordCode || threeWordCode(fileHash)` public-route fallbacks.
- Remove legacy null-word-code lookup scanning.
- Remove HMAC verification fallback after data confirms there are no public HMAC
  records to preserve.
- Fix verification-log construction so depth/moire checks are persisted whenever
  they are emitted.
- Stop logging failed optional/non-attempted checks as failed core verification
  checks for verified captures.

Required validation:

```bash
cd backend
npm run audit:verification-data -- --api-base=https://proveit-app.com --fail-on-findings
npm test -- --forceExit
npx tsc --noEmit
npm run lint
```

### PR 3: Open-Source Verifier Contract

Runtime safety: read-only package addition plus contract tests.

Expected changes:

- Add `open-source/proveit-verifier`.
- Add public JSON schema, canonical download hash verification, word-code
  consistency checks, optional C2PA checks, optional blockchain checks, and
  structured report output.
- Add fixtures for primary, fallback-window, numeric-suffix, and invalid
  word-code records.
- Add backend fixture drift tests for `GET /api/v1/verify/{id}` shape.
- Add package-boundary and secret-scan checks.

Required validation:

```bash
cd backend
npm run audit:verification-data -- --api-base=https://proveit-app.com --fail-on-findings
npm test -- --forceExit
npx tsc --noEmit
npm run lint

cd ../open-source/proveit-verifier
npm install
npm run typecheck
npm test
npm pack --dry-run
```

## Audit Script Flags

- `--api-base=<url>`: public API origin. Defaults to `APP_BASE_URL` or
  `https://proveit-app.com`.
- `--sample-limit=<n>`: number of public verified records to validate through
  actual API calls. Defaults to `5`.
- `--download-sample-limit=<n>`: number of samples whose `/download/{id}` bytes
  are hashed. Defaults to `2`.
- `--max-download-mb=<n>`: skip hash checks for files larger than this limit.
  Defaults to `25`.
- `--max-db-rows=<n>`: maximum recent capture rows to scan. Defaults to `5000`.
- `--skip-api`: run database checks only.
- `--skip-download`: run API checks but skip download-byte hashing.
- `--fail-on-findings`: exit non-zero when error findings are present.
- `--json`: emit machine-readable output.

## Sanitization Script Flags

- `--apply`: mutate data. Omit for dry-run.
- `--json`: emit machine-readable output.
- `--max-rows=<n>`: maximum capture rows to scan. Defaults to `50000`.
- `--remove-hmac-logs`: remove legacy `hmac_signature` verification logs. Omit
  until the reset decision is explicit, because these rows should disappear
  before HMAC runtime support is removed.
- `--disable-incomplete-c2pa`: set `c2pa_enabled=false` for rows that claim
  C2PA but lack required public C2PA fields. Omit unless those records have
  been reviewed and cannot be repaired from media manifests.
