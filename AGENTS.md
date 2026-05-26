# AGENTS

Terse repo guidance for coding agents. Use this alongside [README.md](/Users/bencohen/Desktop/prove-it/README.md), not instead of it.

## Defaults

- Prefer repo scripts over ad hoc commands.
- Do not invent alternate mobile test loops if the scripts already cover them.
- Treat the iOS dev flow as the baseline for Android parity decisions.

## Mobile Dev Loops

### iOS

1. Run `./scripts/ios-dev-up.sh`
2. Click Run in Xcode to launch or relaunch the app

Notes:
- Keep `ios-dev-up.sh` running while testing.
- The script starts the HTTPS backend, opens the Cloudflare tunnel, and writes `ios/ProveIT IOS/Secrets.xcconfig`.
- The script applies pending backend database migrations before starting the backend.
- Use `./scripts/ios-dev-up.sh --skip-migrations` only when you already know the configured backend database schema is current.
- The script uses backend port `3000` and prints the Cloudflare public/API URLs in a boxed highlight for easier scanning.
- The Cloudflare tunnel tries QUIC first and automatically falls back to HTTP/2 if the network makes QUIC unstable or unreachable. If the script reports a tunnel fallback after the app is already running, rerun the app so it picks up the new quick-tunnel URL.
- The iOS app only honors the generated `API_BASE_URL` override in Debug builds; Release/App Store builds use the production API.
- Shared verify links still resolve at `https://proveit-app.com/verify/{id}`.
- Debug iOS Spaces invite links default to `https://dev.proveit-app.com/spaces/invite/{token}` so they are claimed by the devtest app flavor; Release/App Store invite links use `https://proveit-app.com/spaces/invite/{token}`.
- Real App Attest validation requires a physical iPhone.
- Local debug App Attest success does not prove TestFlight success; TestFlight uses the `production` App Attest environment.
- `ios-dev-up.sh` mirrors the effective iOS team/bundle into backend `APPLE_TEAM_ID` / `APPLE_BUNDLE_ID` for the current local session.
- Manual backend starts can still drift from the signed iOS app identity.
- If you change the iOS bundle ID/App ID, delete the app from the phone and reinstall.
- If a specific Apple App ID starts failing at the DeviceCheck/App Attest step with stale/corrupted App UUID behavior, reset that App ID in Apple Developer by unchecking `App Attest` and `App Attest Opt-In`, wait 5 minutes, re-enable both, then wait another 5 minutes before reinstalling and testing.

### Android

Preferred parity loop:

1. Start an emulator or connect a device
2. Run `./scripts/android-dev-up.sh`
3. Click Run in Android Studio to launch or relaunch the app

Notes:
- Keep `android-dev-up.sh` running while testing.
- The script bootstraps `JAVA_HOME`/Android tooling, writes `android/local.properties`, and refreshes the debug install when a device/emulator is already connected.
- The script applies pending backend database migrations before starting the backend.
- Use `./scripts/android-dev-up.sh --skip-migrations` only when you already know the configured backend database schema is current.
- The script uses backend port `3001` so it can run concurrently with the iOS loop, and it prints the Cloudflare public/API URLs in a boxed highlight.
- If no device is connected yet, the script builds the debug app so Android Studio can install it once you click Run.
- Do not default to manual `export JAVA_HOME=...` or direct `./gradlew uninstallDebug installDebug` calls unless you are debugging the script itself.
- Android debug share links should default to `https://proveit-app.com`, matching iOS, even when API traffic uses a local/tunneled backend.

## Tests

- iOS tests + simulator build: `./scripts/ios-test.sh`
- iOS App Store marketing-version preflight: `node ./scripts/check-ios-marketing-version-bumped.mjs origin/main`
- Android unit tests: `./scripts/android-test.sh`
- Android unit tests + debug assemble: `./scripts/android-test.sh --assemble`
- Mobile parity contract: `node ./scripts/check-mobile-parity.mjs`
- Prefer the repo wrappers over raw `xcodebuild` or Gradle so local and CI assumptions stay consistent.
- For broader setup and prerequisites, refer to [README.md](/Users/bencohen/Desktop/prove-it/README.md).

`ios-test.sh` targets the latest installed iOS simulator runtime by default and may create a CI simulator when a GitHub runner image has runtimes but no usable pre-created device. Dependabot handles GitHub Actions dependency updates.

If `ios-test.sh` reports missing iOS platform support, install it from Xcode > Settings > Components > Platform Support > iOS > Get, or run `xcodebuild -downloadPlatform iOS`, then rerun the wrapper.

The parity contract reads [mobile-parity/features.json](/Users/bencohen/Desktop/prove-it/mobile-parity/features.json). Keep that manifest aligned with feature ownership, test coverage, and any intentional platform-only exemptions.

## PR Publishing Gate

Do not publish, push for review, or open a pull request until every local check that corresponds to the affected repository area has passed for the current diff.

Treat this as a hard gate, not a best effort:

- Every code change that will merge to `main` must bump the iOS app `MARKETING_VERSION` in `ios/ProveIT IOS/ProveIT IOS.xcodeproj/project.pbxproj`, because `main` merges can trigger App Store submission. Run `node ./scripts/check-ios-marketing-version-bumped.mjs origin/main` before publishing.
- If Android files or the Android CI workflow are touched, run the same command path the workflow runs and require success before publishing:
  - `./scripts/android-test.sh --clean --assemble`
  - `cd android && ./gradlew lintDebug`
- If backend files or the backend CI workflow are touched, run the backend equivalents before publishing:
  - `cd backend && npm ci`
  - `cd backend && npx prisma generate`
  - `cd backend && npm test -- --forceExit`
  - `cd backend && npx tsc --noEmit`
  - `cd backend && npm run lint`
- If iOS files, iOS scripts, or the iOS CI workflow are touched, run:
  - `./scripts/ios-test.sh`

## Scope Matching

Map changed paths to the checks that would run in CI for those paths. If a change spans multiple areas, all corresponding local checks must pass before a PR is published.

- Any code path change intended for `main`:
  bump iOS `MARKETING_VERSION` and run `node ./scripts/check-ios-marketing-version-bumped.mjs origin/main`.
- `android/**`, `scripts/android-*.sh`, `.github/workflows/android-ci.yml`:
  run Android test, build, and lint locally.
- `ios/**`, `scripts/ios-*.sh`, `.github/workflows/ios-ci.yml`:
  run iOS tests and simulator build locally.
- `backend/**`, `.github/workflows/ci.yml`:
  run backend test, typecheck, and lint locally.
- Workflow edits:
  run the local commands implied by the edited workflow, even if no product code changed.
- `.github/workflows/ios-marketing-version.yml`, `scripts/check-ios-marketing-version-bumped.mjs`:
  run `node ./scripts/check-ios-marketing-version-bumped.mjs origin/main` locally.
- `.github/workflows/mobile-parity.yml`, `mobile-parity/**`, `scripts/check-mobile-parity.mjs`:
  run `node ./scripts/check-mobile-parity.mjs` locally.

## Blockers

If a required local check cannot be run, do not publish the PR.

- Stop and report the blocker clearly.
- Either fix the environment and run the check, or leave the work unpublished.
- Do not rely on remote CI to discover issues that should have been caught by the matching local workflow.

## Verification And Artifacts

Given a capture or verification ID, the canonical public endpoints are:

- Verification page: `https://proveit-app.com/verify/{id}`
- Verification JSON: `https://proveit-app.com/api/v1/verify/{id}`
- Original-file download: `https://proveit-app.com/download/{id}`

Use cases:

- Fetch structured verification state from `/api/v1/verify/{id}`.
- Fetch the original uploaded artifact from `/download/{id}` when you need the downloadable proof asset.
- Use the verification page for manual QA of rendered trust, C2PA, and blockchain details.

Implementation references:

- Public route mounting: [backend/src/index.ts](/Users/bencohen/Desktop/prove-it/backend/src/index.ts#L196)
- Verification and download handlers: [backend/src/routes/verify.ts](/Users/bencohen/Desktop/prove-it/backend/src/routes/verify.ts#L1)

## Editing Scope

- Keep workflow docs aligned with actual scripts.
- If you change iOS or Android testing behavior, update both `README.md` and this file.

## PR creation

GitHub connector is not authorized for this repo (returns 404). Do not use it.

Always create PRs via:
`gh pr create --draft --fill`
(fallback: add `--title` and `--body` if needed)

After creation, return only: PR URL, branch, summary, tests run.
