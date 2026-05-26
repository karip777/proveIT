# ProveIT

**Prove any photo or video is real — captured, not faked.**

ProveIT is a mobile camera app that cryptographically verifies media at the moment of capture. Every photo is signed with C2PA content credentials, hashed to a blockchain, and assigned a memorable three-word code anyone can use to verify it.

---

## How It Works

1. **Capture** — User takes a photo or video inside the ProveIT app
2. **Sign** — The app hashes the file (SHA-256) and signs metadata with the device's ECDSA key
3. **Verify** — The backend validates the signature, embeds C2PA credentials, and registers the hash on-chain
4. **Share** — The capture gets a three-word code (e.g., `ocean·bright·summit`) that anyone can look up at [proveit-app.com](https://proveit-app.com)

---

## Project Structure

```
ProveIT/
├── ios/           # Native iOS app (Swift + SwiftUI)
├── android/       # Native Android app (Kotlin + Compose) — in progress
├── backend/       # API server (TypeScript + Express)
├── contracts/     # Smart contract (Solidity + Hardhat)
└── docs/          # Documentation (API, C2PA, Blockchain, Security)
```

---

## Tech Stack

### iOS App
- Swift 5.9+ / SwiftUI
- AVFoundation (camera), CryptoKit (ECDSA signing), Combine
- Supabase Swift SDK (auth)
- Local-first architecture — captures stored on device, verified on demand

### Backend
- Node.js 20+ / TypeScript 5.4 / Express 4.x
- Prisma ORM + PostgreSQL (via Supabase)
- Supabase Auth, Storage, and Realtime
- C2PA content credentials (c2pa-node)
- Base L2 blockchain registration (ethers.js)
- Deployed on AWS ECS Fargate (ARM64 Graviton) behind CloudFront

### Infrastructure
- **Auth & Database**: Supabase (PostgreSQL, Auth, Storage)
- **Hosting**: AWS ECS Fargate + ALB + CloudFront CDN
- **Secrets**: AWS Secrets Manager
- **TLS**: AWS ACM
- **Blockchain**: Base L2 (Ethereum rollup)

---

## Getting Started

### Prerequisites

- **iOS**: Xcode 15+, physical device recommended (camera required)
- **Backend**: Node.js 20+, npm
- **Local HTTPS**: `mkcert`
- **Tunnel**: `cloudflared`
- **Database**: A Supabase project (free tier works)

### 1. One-time backend setup

```bash
cd backend
cp .env.example .env
# Edit .env with your Supabase credentials (URL, anon key, service role key, database URL)
npm install
npx prisma migrate dev
```

The iOS developer workflow assumes your backend `.env` is already configured.

Install the local developer tools if needed:

```bash
brew install mkcert nss cloudflared
```

### 2. Start the iOS developer workflow

Run the wrapper script from the repo root:

```bash
./scripts/ios-dev-up.sh
```

Optional signing overrides:

```bash
./scripts/ios-dev-up.sh --team-id YOURTEAMID --bundle-id com.yourname.proveit.dev
```

If you already know the configured backend database schema is current and want a faster local restart, skip the migration check:

```bash
./scripts/ios-dev-up.sh --skip-migrations
```

By default the iOS app target uses the shared bundle identifier `ltd.proveitapp.ios`, defined in `ios/ProveIT IOS/Config.xcconfig`, for both Debug and Release. If your local signing setup needs a personal development bundle ID, create `ios/ProveIT IOS/Secrets.xcconfig` from `Secrets.xcconfig.example` and set `PROVEIT_BUNDLE_IDENTIFIER` and, if needed, `PROVEIT_DEVELOPMENT_TEAM` there. `Secrets.xcconfig` is git-ignored; leave it unset for archives you intend to distribute with the shared App Store bundle ID.

The repo also owns the App Attest entitlement defaults so local device testing does not require extra Xcode capability churn:

1. Debug/device builds use the App Attest `development` environment
2. Release/App Store builds use the App Attest `production` environment

Team ID and bundle ID overrides continue to work through `Secrets.xcconfig`.

Real-phone App Attest notes:

- App Attest validation requires a physical iPhone.
- Local debug App Attest success does not prove TestFlight success; TestFlight uses the App Attest `production` environment.
- `./scripts/ios-dev-up.sh` now mirrors the effective iOS team/bundle into backend `APPLE_TEAM_ID` / `APPLE_BUNDLE_ID` for the current local session.
- If you start the backend manually instead of `./scripts/ios-dev-up.sh`, backend App Attest identity can still differ from the signed iOS app identity.
- After any App ID change, delete the app from the phone and reinstall.
- If one specific Apple App ID starts failing in the DeviceCheck/App Attest step with stale/corrupted App UUID behavior, reset that App ID in Apple Developer:
  1. Uncheck `App Attest` and `App Attest Opt-In`
  2. Wait 5 minutes
  3. Re-enable both
  4. Wait another 5 minutes
  5. Reinstall and test again

What the wrapper does:

1. Ensures local HTTPS certs exist using `mkcert`
2. Applies pending backend database migrations with `npm run db:migrate:prod`
3. Starts the backend with `npm run dev:https`
4. Opens a Cloudflare quick tunnel to `https://localhost:3000` and prints the public/API URLs in a highlighted terminal box
5. Starts the backend with matching local `APPLE_TEAM_ID` / `APPLE_BUNDLE_ID` overrides for App Attest
6. Writes `ios/ProveIT IOS/Secrets.xcconfig` with the active `API_BASE_URL`
7. Keeps the backend and tunnel running until you press `Ctrl-C`

Use `--skip-migrations` only after you have already applied pending backend migrations for the configured database. A stale schema can make capture or verification requests fail after the backend starts.

This flow hard-fails on insecure URLs because physical-device iOS development requires an HTTPS backend path. The script will not write an insecure `API_BASE_URL`.
The tunnel tries QUIC first and automatically falls back to HTTP/2 if the current network makes QUIC unstable or unreachable. Because Cloudflare quick tunnels get a new public URL after a restart, rerun the app if the script reports a tunnel protocol fallback after you already launched it.
The iOS app only honors the generated `API_BASE_URL` override in Debug builds; Release/App Store builds use the production API at [proveit-app.com](https://proveit-app.com).
Shared verify links still resolve at [proveit-app.com](https://proveit-app.com), even while the app talks to the temporary tunnel-backed API.
Debug iOS Spaces invite links use [dev.proveit-app.com](https://dev.proveit-app.com) by default so they are claimed by the devtest app flavor instead of the App Store flavor. Release/TestFlight/App Store invite links continue to use [proveit-app.com](https://proveit-app.com). Override `APP_BASE_URL` in `Secrets.xcconfig` only when you intentionally want a different invite/share host.

### 3. Run the iOS app

```bash
cd ios
open "ProveIT IOS/ProveIT IOS.xcodeproj"
```

Build and run on your iPhone while `./scripts/ios-dev-up.sh` stays running in another terminal.

### 4. Run iOS tests

```bash
./scripts/ios-test.sh
```

Use this wrapper instead of ad hoc `xcodebuild` commands. It discovers an available iOS simulator on the latest installed runtime, creates a CI simulator if the runner image has runtimes but no usable devices, runs the `ProveIT IOSTests` XCTest suite, and then performs a Debug simulator build for the `ProveIT IOS` scheme.

If you need a specific simulator destination, override it with `PROVEIT_IOS_TEST_DESTINATION`.

If Xcode reports that iOS platform support is missing, install it from Xcode > Settings > Components > Platform Support > iOS > Get, or run `xcodebuild -downloadPlatform iOS`, then rerun `./scripts/ios-test.sh`.

The App Store marketing-version preflight runs separately:

```bash
node ./scripts/check-ios-marketing-version-bumped.mjs origin/main
```

It verifies that the checked-in iOS `MARKETING_VERSION` is greater than the base branch version. Because App Store submission runs from `main`, every PR should bump `MARKETING_VERSION`.

Dependabot is configured to open weekly PRs for GitHub Actions dependency updates. Runner labels and simulator runtimes are validated by the wrapper rather than auto-edited.

### 5. One-time Android setup

Run the Android setup wrapper from the repo root:

```bash
./scripts/android-dev-setup.sh
```

By default this configures the Android emulator to talk to the local backend at `http://10.0.2.2:3000/api/v1`.
Shared verify links default to [proveit-app.com](https://proveit-app.com) so Android matches the iOS share flow.

If you want to point Android at a different backend URL, override it when you run the setup script:

```bash
./scripts/android-dev-setup.sh --api-base-url https://your-host.example.com/api/v1
./scripts/android-dev-setup.sh --api-base-url http://10.0.2.2:3000/api/v1 --app-base-url http://localhost:3000
```

What the wrapper does:

1. Ensures Homebrew `openjdk@17` is installed
2. Ensures Homebrew `android-commandlinetools` is installed
3. Accepts Android SDK licenses
4. Installs the required SDK packages
5. Writes `android/local.properties` with:
   - `sdk.dir`
   - `proveit.apiBaseUrl`
   - `proveit.appBaseUrl`

The debug Android app reads its local API base URL from `android/local.properties` first, then from the `PROVEIT_ANDROID_API_BASE_URL` environment variable, and finally falls back to `http://10.0.2.2:3000/api/v1`.

The debug Android app also reads a separate website/share base URL from `proveit.appBaseUrl` or `PROVEIT_ANDROID_APP_BASE_URL`. The default is `https://proveit-app.com` so Android debug shares match iOS. If you explicitly want share links to follow a local or tunnel-backed website instead, pass `--app-base-url`.

Strict Android verification also requires a Play Integrity cloud project number at build time. Provide it via `android/local.properties` as `proveit.playIntegrityCloudProjectNumber=...` or via `PROVEIT_ANDROID_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER`.

### 6. Start the Android developer workflow

Run the Android daily wrapper from the repo root:

```bash
./scripts/android-dev-up.sh
```

If you already know the configured backend database schema is current and want a faster local restart, skip the migration check:

```bash
./scripts/android-dev-up.sh --skip-migrations
```

What the wrapper does:

1. Ensures the Android toolchain is configured via `./scripts/android-dev-setup.sh`
2. Applies pending backend database migrations with `npm run db:migrate:prod`
3. Starts the backend with `npm run dev:https`
4. Opens a Cloudflare quick tunnel to `https://localhost:3001` and prints the public/API URLs in a highlighted terminal box
5. Writes `android/local.properties` with:
   - `proveit.apiBaseUrl` pointing at the Cloudflare tunnel `/api/v1/`
   - `proveit.appBaseUrl` pointing at `https://proveit-app.com` by default for parity with iOS
6. Bootstraps `JAVA_HOME`/Android tooling and refreshes the debug app install when an emulator or device is already connected
7. Keeps the backend and tunnel running until you press `Ctrl-C`

Use `--skip-migrations` only after you have already applied pending backend migrations for the configured database. A stale schema can make capture or verification requests fail after the backend starts.

This is the preferred Android testing flow because it now mirrors the iOS setup: one script to prepare backend/config/build state, then one click in the IDE to run the app.
The Android wrapper intentionally uses port `3001` so it can run alongside `./scripts/ios-dev-up.sh`, which stays on port `3000`.

### 7. Run Android tests

```bash
./scripts/android-test.sh
```

Run the cross-platform parity contract check when iOS or Android feature ownership changes:

```bash
node ./scripts/check-mobile-parity.mjs
```

The parity check reads [mobile-parity/features.json](/Users/bencohen/Desktop/prove-it/mobile-parity/features.json) and fails when:

1. A source file under the tracked iOS or Android feature trees is not assigned to a parity feature
2. A shared feature does not declare source ownership and test coverage on both platforms
3. A platform-only exemption is missing its rationale

Use the `exemptions` list only for intentionally platform-specific behavior.

Use this wrapper instead of calling `./gradlew` directly. It bootstraps `JAVA_HOME` from the Homebrew `openjdk@17` install when needed and verifies that `android/local.properties` exists before running Gradle.

Optional flags:

```bash
./scripts/android-test.sh --clean
./scripts/android-test.sh --assemble
```

### 8. Run the Android app

```bash
open -a "Android Studio" android
```

Then build/run the debug app on an emulator or connected device while `./scripts/android-dev-up.sh` stays running in another terminal.

If an emulator or device was already running when `./scripts/android-dev-up.sh` started, the script will already have refreshed the debug install for you. If no device was connected yet, it still builds the debug app so Android Studio can install and launch it once you click Run.

If you specifically want a local-only emulator workflow without Cloudflare, keep the backend running locally and use the default `10.0.2.2` debug API URL from `./scripts/android-dev-setup.sh`.

### Environment Variables

See `backend/.env.example` for all available configuration. Key variables:

| Variable | Description |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (server-side only) |
| `DATABASE_URL` | Pooled Prisma connection string |
| `APP_ATTEST_ENABLED` | Require App Attest for strict iOS verification |
| `PLAY_INTEGRITY_ENABLED` | Require Play Integrity for strict Android verification |
| `ANDROID_APP_PACKAGE_NAME` | Android package name used for Play Integrity decoding |
| `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER` | Google Cloud project number for Play Integrity |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service account email used to decode Play Integrity tokens |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Service account private key for Play Integrity decoding |
| `C2PA_ENABLED` | Enable C2PA content credential signing |
| `BLOCKCHAIN_ENABLED` | Enable Base L2 hash registration |
| `BLOCKCHAIN_NETWORK` | `base-sepolia` for testing or `base-mainnet` for production |
| `BLOCKCHAIN_RPC_URL` | Base JSON-RPC endpoint; use a production provider for mainnet |
| `BLOCKCHAIN_BATCH_ENABLED` | Enable async batch registration worker for production writes |

---

## Security Model

```
User takes photo
      │
      ▼
┌─────────────┐    SHA-256 hash + ECDSA signature
│  iOS App     │───────────────────────────────────┐
│  (on device) │    Signed metadata envelope        │
└─────────────┘                                     ▼
                                            ┌──────────────┐
                                            │   Backend     │
                                            │  (Express)    │
                                            └──────┬───────┘
                                                   │
                              ┌─────────────────┬──┴──────────────┐
                              ▼                 ▼                  ▼
                        Verify signature   Embed C2PA        Register hash
                        + hash match       credentials       on Base L2
                              │                 │                  │
                              └─────────────────┴──────────────────┘
                                                │
                                          Capture stored
                                     with three-word code
```

### What This Prevents

- Uploading existing gallery photos
- Uploading edited or AI-generated images
- Replaying old captures
- Using captures from other devices
- Tampering with image data in transit

---

## Verification

### Three-Word Codes

Every verified capture is assigned a unique backend-generated three-word code from the current fixed word-set version (e.g., `time·new·good`). Clients display the code returned by the API. Anyone can verify a capture by entering the three words at [proveit-app.com/verify](https://proveit-app.com/verify).

### C2PA Content Credentials

Captures are signed with the [C2PA](https://c2pa.org) standard, making them verifiable by Adobe, Microsoft, and any C2PA-compliant tool, including [Content Authenticity Verify](https://contentauthenticity.org/verify).

### Blockchain (Base L2)

Content hashes are registered on [Base](https://base.org), an Ethereum Layer 2 rollup:
- Immutable, tamper-proof public record
- ~$0.001 per registration
- ~2 second finality
- Verifiable on [basescan.org](https://basescan.org)

---

## Features

- [x] Anonymous and authenticated capture
- [x] Email/password signup with unique usernames
- [x] Camera-only capture (no gallery access)
- [x] ECDSA P-256 device signing
- [x] SHA-256 hash integrity verification
- [x] C2PA content credentials
- [x] Base L2 blockchain anchoring
- [x] Three-word verification codes
- [x] Author attribution on verification pages
- [x] Public verification at proveit-app.com
- [x] Local-first gallery with on-demand verification
- [x] Content moderation system
- [x] Admin dashboard

---

## Useful Commands

```bash
# Start dev server (hot-reload)
cd backend && npm run dev

# Start the iOS developer workflow (backend HTTPS + tunnel + local iOS config)
./scripts/ios-dev-up.sh

# One-time Android local setup (JDK + SDK + local.properties)
./scripts/android-dev-setup.sh

# Run Android unit tests
./scripts/android-test.sh

# Open Prisma Studio (visual database browser)
cd backend && npx prisma studio

# Deploy to AWS ECS
cd backend && bash deploy.sh

# Bootstrap GitHub Actions AWS deploy access
AWS_PROFILE=proveit ./infra/setup-github-actions-deploy.sh

# Run database migrations
cd backend && npx prisma migrate dev

# Build for production
cd backend && npm run build && npm start
```

---

## Documentation

- [API Reference](docs/API.md)
- [C2PA Integration](docs/C2PA.md)
- [Blockchain Details](docs/BLOCKCHAIN.md)
- [iOS Export Compliance](docs/EXPORT_COMPLIANCE.md)
- [Security Model](docs/SECURITY.md)
- [Setup Guide](docs/SETUP.md)

## Production Deploy Bootstrap

`main` deploys automatically through GitHub Actions and AWS OIDC role assumption. The one-time AWS/GitHub bootstrap is codified in:

```bash
AWS_PROFILE=proveit ./infra/setup-github-actions-deploy.sh
```

That script creates or updates:
- the AWS IAM OIDC provider for GitHub Actions
- the `proveit-github-actions-deploy` role and inline ECR/ECS deploy policy
- the `AWS_DEPLOY_ROLE_ARN` GitHub Actions secret for this repo

By default it scopes trust to `karip777/proveIT` on `refs/heads/main`. Override `GITHUB_REPO`, `GITHUB_BRANCH`, `ROLE_NAME`, or `SET_GITHUB_SECRET=0` as needed.

---

## License

MIT License — see [LICENSE](LICENSE) for details.
