# ProveIT Verifier

This is an open-source-ready TypeScript verifier for public ProveIT authenticity records.

It is intentionally small and read-only. It verifies public records from:

- `https://proveit-app.com/api/v1/verify/{id}`
- `https://proveit-app.com/download/{id}`
- optional C2PA manifest data from the display/signed media
- optional read-only Base L2 registry calls

## What Can Be Independently Verified

- The public JSON shape matches the expected verification record schema.
- The canonical downloaded file bytes match `file_hash` by SHA-256.
- `word_code` is consistent with the public file hash, including collision-safe fallback codes.
- Public C2PA fields can be compared to a supplied manifest-like object.
- A confirmed Base L2 registry record can be checked for matching content hash, capture ID, verified flag, and C2PA manifest hash when a caller supplies an RPC URL and contract address.

## What Remains A ProveIT Assertion

- `verified`, `verification_status`, `failure_reason`, `verification_checks`, and `trust` are backend assertions.
- Device signature validity depends on ProveIT device registration state.
- Apple App Attest and Android Play Integrity depend on platform services and ProveIT enrollment state.
- Scene-analysis and anti-recapture signals depend on private capture-time and backend verification logic.
- C2PA trust depends on the verifier's certificate, timestamp, and trust-list configuration.

## Canonical Versus Display Media

Use `/download/{id}` for SHA-256 verification. The display media URL in the public JSON may point to a C2PA-signed or browser-rendered representation whose bytes can legitimately differ from `file_hash`.

When display bytes do not match `file_hash`, this verifier reports a warning, not a canonical hash failure.

## Usage

```ts
import { verifyProveItArtifact } from '@proveit/verifier';

const report = await verifyProveItArtifact({
  record: publicVerifyJson,
  canonicalMediaBytes: downloadedOriginalBytes,
});

for (const check of report.checks) {
  console.log(check.id, check.status, check.summary);
}
```

The report is structured. It is not a single boolean because different checks prove different things.

## Tests

```bash
npm test
npm run typecheck
```

Default tests are deterministic and offline. They do not require production secrets, Supabase, C2PA signing credentials, App Attest, Play Integrity, or live Base RPC.
