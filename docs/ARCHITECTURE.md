# ProveIT — Complete Technical Reference

## What ProveIT Is

ProveIT is a mobile camera app that cryptographically proves when and where a photo or video was taken, making it impossible to fabricate or tamper with after the fact. It targets journalists, legal professionals, insurance adjusters, and anyone who needs trustworthy visual evidence.

The core value proposition: **"This photo is real, unaltered, and was taken at the claimed time and place — and here's the math to prove it."**

## How It Works (Non-Technical Summary)

1. User opens ProveIT and takes a photo
2. The iPhone's hardware security chip (Secure Enclave) immediately signs the photo along with its timestamp and GPS location
3. The photo is stored locally on the device
4. When the user taps "Verify & Share", the signed photo is uploaded to the ProveIT server
5. The server independently verifies the signature, hash, device identity, and timestamp
6. The photo's cryptographic fingerprint is permanently recorded on the Base blockchain
7. Industry-standard C2PA Content Credentials are embedded into the file
8. Anyone can verify the photo via a public web link (e.g. `proveit-app.com/verify/{id}`)

## User Flow (Detailed)

### First Launch
1. User sees `WelcomeView` — can sign up with email, log in, or continue anonymously
2. On signup, email confirmation is required (`EmailConfirmationPendingView`)
3. Anonymous users get a local-only experience; they can upgrade later via `UpgradeAccountView`
4. On first authenticated login, the app:
   - Generates an ECDSA P-256 key pair in the Secure Enclave (`CaptureSigningService`)
   - Creates a persistent device ID in the Keychain (`DeviceService`)
   - Registers the device + public key with the server (`POST /api/v1/auth/device`)
   - Optionally sets up Apple App Attest for hardware attestation

### Taking a Photo
1. User navigates to Camera tab (`CameraView` → `CameraManager`)
2. `CameraManager` configures `AVCaptureSession` with best available camera
3. Supports front/back switching, tap-to-focus, pinch-to-zoom, flash toggle
4. GPS location is captured via `LocationService` (with 10-second timeout)
5. On shutter press:
   - Raw JPEG data is captured via `AVCapturePhotoOutput`
   - Front camera photos are mirrored using lossless CGImage orientation transform
   - `CaptureSigningService.signCapture()` computes SHA-256 of the raw bytes, bundles metadata (capture ID, timestamp, device ID, GPS, image hash), and signs it with the Secure Enclave
   - Photo + metadata saved locally via `LocalCaptureStore` with `NSFileProtectionComplete`
   - Thumbnail generated and cached for the gallery grid

### Viewing Captures
1. Gallery tab (`GalleryView`) shows a grid of local captures with status badges
2. Three states: `.local` (not yet verified), `.verifying` (upload in progress), `.verified`
3. Tapping a capture opens `LocalCaptureDetailView` with full metadata
4. Three-word codes (e.g. "matte·bare·lithograph") generated from the SHA-256 hash via `HashWordMapper`

### Verify & Share
1. User taps "Verify & Share" on a `.local` capture
2. `VerificationService.verifyCapture()` orchestrates the flow:
   - Loads file data, computes local hash
   - Signs the capture with `CaptureSigningService`
   - Optionally generates App Attest assertion
   - Uploads file + signed metadata to `POST /api/v1/captures`
3. Server runs 5 verification checks (detailed below)
4. On success, the capture is stored in Supabase Storage, C2PA manifest is embedded, and the hash is queued for blockchain registration
5. The iOS app updates local status to `.verified` with the server-assigned verification ID
6. Share sheet offers watermarked image + verification URL

### Public Verification
1. Anyone with the link visits `proveit-app.com/verify/{id}`
2. Server-rendered HTML page shows: photo, verification status, three-word code, SHA-256 hash, C2PA credentials, blockchain proof (tx hash linked to Basescan), capture date, and approximate location
3. JSON API at `/api/v1/verify/{id}` returns structured data including live on-chain verification
4. Original file can be downloaded for independent hash verification

### Profile & Settings
- `ProfileView`: avatar, username, member since date, capture/verification stats
- `AccountSettingsView`: email, password change, username (read-only after set)
- `PrivacySettingsView`: attribution toggle (show name on public verification pages)
- `AppearanceSettingsView`: dark/light/system theme
- Account deletion: password-confirmed, deletes unverified captures, anonymizes verified ones, wipes PII, deletes Supabase auth user

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                     iOS App (Swift/SwiftUI)              │
│                                                         │
│  Secure Enclave ──► ECDSA P-256 Signing                 │
│  AVFoundation ────► Camera Capture                      │
│  CoreLocation ───► GPS                                  │
│  CryptoKit ──────► SHA-256 Hashing                      │
│  DeviceCheck ────► App Attest                           │
│  LocalCaptureStore ► Encrypted local storage            │
└──────────────────────┬──────────────────────────────────┘
                       │ HTTPS (cert pinned)
                       ▼
┌─────────────────────────────────────────────────────────┐
│              Backend (TypeScript/Express)                │
│                                                         │
│  Verification Engine ► 5-check pipeline                 │
│  C2PA Service ───────► Content Credentials              │
│  Blockchain Service ─► Base L2 registration             │
│  Batch Worker ───────► Async on-chain writes            │
│  Monitoring ─────────► CloudWatch metrics               │
│  Admin Dashboard ────► Server-rendered moderation UI    │
└──────────┬───────────────────┬──────────────────────────┘
           │                   │
           ▼                   ▼
┌──────────────────┐  ┌───────────────────┐
│   Supabase       │  │  Base L2 Blockchain│
│  - PostgreSQL    │  │  (Sepolia/Mainnet) │
│  - Auth          │  │                   │
│  - Storage       │  │  ProveITRegistry  │
│                  │  │  Smart Contract   │
└──────────────────┘  └───────────────────┘
```

### Infrastructure
- **Hosting**: AWS ECS Fargate (ARM64 Graviton), behind ALB + CloudFront CDN
- **Container**: Multi-stage Docker build, node:20-slim, non-root user, pinned digest
- **Database**: Supabase PostgreSQL with PgBouncer connection pooling (Transaction mode, port 6543)
- **Storage**: Supabase Storage (S3-backed) for capture files
- **Auth**: Supabase Auth (email/password, PKCE flow)
- **Secrets**: AWS Secrets Manager (never in env vars or code)
- **Monitoring**: CloudWatch custom metrics (wallet balance, blockchain queue, capture/user counts) + 8 alarms via SNS
- **CI/CD**: GitHub Actions — test + lint + typecheck on PR; build + deploy on push to main
- **DNS/SSL**: CloudFront with ACM certificate for `proveit-app.com`

---

## Verification Layers — Complete Breakdown

ProveIT uses 7 independent verification layers. Each layer addresses a different class of attack and they work together to form a chain of trust rooted in hardware.

### Layer 1 — Secure Enclave Key Generation (Hardware Root of Trust)

**What it is:** When ProveIT first launches on an iPhone, it generates an ECDSA P-256 cryptographic key pair inside the Secure Enclave — a dedicated hardware security chip physically isolated from the main processor.

**How it works:**
- The **private key** is created and permanently stored inside the Secure Enclave chip. It can never be read, exported, copied, or accessed by any software — not even the operating system. The Secure Enclave will only use the key to sign data when asked by the app.
- The **public key** (the mathematical counterpart) is exported and sent to the ProveIT server during device registration. Anyone with the public key can verify that a signature was made by the corresponding private key, but cannot forge new signatures.
- On simulators or devices without a Secure Enclave, a software key is used as a fallback (development only).

**What it proves:** Any data signed by this key was signed on that specific physical iPhone. Not on a computer, not by a script, not by a different phone.

**What it prevents:**
- Fabricating photos on a computer and uploading them as "real"
- Transferring signing capability from one device to another
- Extracting the key even from a jailbroken device

**Code path:** `CaptureSigningService.swift` — `loadOrGenerateKey()` checks `SecureEnclave.isAvailable`, creates `SecureEnclave.P256.Signing.PrivateKey()`, stores its `dataRepresentation` in the Keychain for reloading across app launches.

### Layer 2 — Device Registration (Binding Key to Identity)

**What it is:** When a user logs in, the app registers the device with the server, sending the Secure Enclave's public key along with device metadata.

**How it works:**
- `DeviceService.getDeviceInfo()` collects: device ID (persisted in Keychain across reinstalls), platform, model, OS version, app version, and the ECDSA public key in DER format
- This is sent to `POST /api/v1/auth/device`
- The server stores the public key in the `Device` table, linked to the user's profile
- Each user can have multiple registered devices; each device has its own unique key pair

**What it proves:** This specific public key belongs to this specific device, owned by this specific authenticated user.

**What it prevents:**
- Using a stolen signing key with a different user account
- Registering a device without being authenticated
- Claiming someone else's photo (the device ID and user ID are bound together)

**Code path:**
- iOS: `DeviceService.swift` → `getDeviceInfo()`, called from `AuthManager.swift` during login flow
- Backend: `routes/auth.ts` → `POST /device` endpoint stores device record with `publicKey` field

### Layer 3 — ECDSA Signature Over Capture Metadata (Tamper-Proof Binding)

**What it is:** At the moment of capture, the iPhone signs a bundle of metadata (including the photo's hash) using the Secure Enclave's private key. This is the core cryptographic proof.

**How it works:**
1. `CaptureSigningService.signCapture()` computes `SHA-256(rawPhotoBytes)` to get the image hash
2. It constructs a `CaptureMetadata` struct containing: `captureId`, `timestamp`, `deviceId`, `appVersion`, `imageHash`, `latitude`, `longitude`
3. This struct is JSON-encoded with deterministic key ordering (`sortedKeys`)
4. The entire JSON byte sequence is signed by the Secure Enclave: `enclaveKey.signature(for: metadataData)`
5. The signature (DER-encoded, base64) is attached to the upload alongside the raw signed metadata bytes

**What it proves:**
- The photo hash, timestamp, GPS coordinates, and device ID are all cryptographically bound together in a single atomic unit
- This bundle was signed by the Secure Enclave on the registered device
- No value can be changed after signing without invalidating the signature

**What it prevents:**
- Changing the timestamp after capture (the signed timestamp won't match)
- Swapping the photo for a different one (the signed hash won't match)
- Faking the GPS location (the signed coordinates won't match)
- Forging the metadata on a server or computer (no access to the private key)

**Code path:**
- iOS: `CaptureSigningService.swift` → `signCapture()` → returns `SignedCapture` with `.signature` and `.metadata`
- Uploaded as `signature`, `signed_metadata`, and `signature_algorithm` fields in the multipart upload

### Layer 4 — Server-Side Verification (5 Independent Checks)

**What it is:** When the server receives a capture upload, it runs 5 independent verification checks before accepting it as verified.

**Check 4a — Hash Integrity:**
- Server computes `SHA-256(uploaded_file_bytes)` independently
- Compares to the `client_hash` sent by the app
- If they differ, the file was corrupted or tampered with during network transit
- Hard failure: returns HTTP 422

**Check 4b — ECDSA Signature Verification:**
- Server looks up the device's registered public key from the `Device` table
- Uses `crypto.verify('sha256', signedMetadataBytes, publicKey, signatureBytes)` to verify the signature
- This confirms the metadata was signed by the registered Secure Enclave
- Then parses the signed metadata JSON and checks `signedMeta.imageHash === serverComputedHash`
- This "signature-hash binding" check confirms the signed metadata refers to the actual uploaded file, preventing an attack where valid signed metadata is paired with a different photo

**Check 4c — App Attest Assertion (when enabled):**
- Apple's DeviceCheck framework provides hardware-level attestation that the request came from a genuine, unmodified copy of ProveIT running on a real Apple device
- The app generates an assertion over the upload metadata using `DCAppAttestService`
- The server verifies the assertion using CBOR decoding and Apple's certificate chain
- This is a second, independent hardware attestation (Apple's, not ProveIT's)

**Check 4d — Timestamp Validation:**
- Server rejects any capture with a timestamp more than 5 minutes in the future
- Past timestamps are allowed because the capture-then-verify model means users may verify hours or days after capture
- Authenticity of the timestamp is guaranteed by the ECDSA signature (Layer 3), not by the server clock

**Check 4e — Duplicate Detection:**
- Server checks if the capture ID already exists in the database
- Prevents replay attacks where someone re-submits a previously valid signed capture

**What the 5 checks prove together:** The uploaded file is the exact file that was captured on a registered device, signed by its Secure Enclave, with valid metadata that hasn't been tampered with, from a genuine app installation, within a reasonable time window, and is not a replay of a previous submission.

**Code path:** `backend/src/routes/captures.ts` — the `POST /` handler runs all checks sequentially, recording each result in a `checks[]` array that becomes the `VerificationLog` entries in the database.

### Layer 5 — C2PA Content Credentials (Industry-Standard Provenance)

**What it is:** After verification, the server embeds a C2PA (Coalition for Content Provenance and Authenticity) manifest directly into the JPEG file. C2PA is an industry standard backed by Adobe, Microsoft, Intel, BBC, and others.

**How it works:**
- Uses Adobe's official `@contentauth/c2pa-node` SDK
- Creates a manifest with: claim generator (ProveIT version), signing certificate, timestamp, and assertions about the capture
- The manifest is cryptographically signed and embedded into the JPEG's metadata
- The original (pre-C2PA) file is also preserved in storage for hash verification

**What it proves:** The photo has been verified by ProveIT and carries machine-readable provenance metadata that any C2PA-compliant tool can read.

**What it prevents:**
- Stripping provenance metadata without detection (the C2PA manifest includes integrity hashes)
- Claiming a photo has no provenance history

**Why it matters:** This makes ProveIT captures interoperable with the broader content authenticity ecosystem. A ProveIT photo opened in Photoshop, Lightroom, or any C2PA viewer will show its verification status and origin — without requiring the user to visit ProveIT's website.

**Code path:** `backend/src/services/c2pa.ts` — `signImage()` builds and signs the manifest; called from `captures.ts` after all verification checks pass.

### Layer 6 — Blockchain Registration (Immutable Public Record)

**What it is:** The capture's SHA-256 hash, C2PA manifest hash, capture ID, timestamp, and verification status are permanently recorded on the Base L2 blockchain (Ethereum layer 2).

**How it works:**
- After upload, the capture is created with `blockchainStatus: PENDING`
- A batch worker runs every 60 seconds, claiming pending captures using atomic `FOR UPDATE SKIP LOCKED` queries
- The worker calls `registerCaptureBatch()` on the `ProveITRegistry` smart contract
- The transaction is confirmed on-chain and the capture is updated to `CONFIRMED` with the transaction hash and block number
- Failed transactions are retried up to 3 times; stuck submissions are automatically recovered

**What it proves:**
- The capture's hash existed at the time the blockchain transaction was confirmed
- The record is publicly auditable — anyone can query the contract
- The record is immutable — not even ProveIT can alter or delete it after registration

**What it prevents:**
- ProveIT retroactively modifying or deleting a verification record
- Disputes about when a capture was verified (the blockchain timestamp is authoritative)
- Backdating captures (the on-chain `registeredAt` timestamp is set by the blockchain, not by ProveIT)

**Code path:**
- Worker: `backend/src/services/blockchainBatchWorker.ts` — `processBatch()` claims and submits
- Contract interaction: `backend/src/services/blockchain.ts` — `registerCaptureBatch()` via ethers.js v6
- Contract: `contracts/src/ProveITRegistry.sol` — stores records on-chain

### Layer 7 — Perceptual Hashing (Visual Fingerprint for Reverse Lookup)

**What it is:** A compact visual fingerprint of each photo that remains stable even after compression, resizing, screenshots, or minor edits.

**How it works:**
- The image is resized to 32x32 grayscale using `sharp`
- A DCT (Discrete Cosine Transform) is applied
- The low-frequency components are extracted into a 64-bit hash
- Two images are "visually similar" if their Hamming distance (number of differing bits) is below a threshold of 10

**What it proves:** Whether a given image is visually the same as a previously verified capture, even if it has been re-compressed, screenshotted, or resized.

**What it prevents:**
- Claiming a screenshot or re-upload of a verified photo as new/original content
- Unknowingly sharing an unverified version of a verified capture

**Code path:** `backend/src/services/imageFingerprint.ts` — `computePerceptualHash()` and `hammingDistance()`; used in `captures.ts` at upload time and `search.ts` for reverse lookup.

### How the Layers Work Together

```
LAYER 1: Secure Enclave generates hardware-bound key pair
    │
LAYER 2: Public key registered with server, bound to user + device
    │
LAYER 3: Photo hash + metadata signed by Secure Enclave at capture time
    │
LAYER 4: Server independently verifies:
    ├── 4a. Hash integrity (file wasn't altered in transit)
    ├── 4b. ECDSA signature (metadata was signed by registered device)
    │       └── Signature-hash binding (signed hash matches actual file)
    ├── 4c. App Attest (genuine app on real hardware)
    ├── 4d. Timestamp (not in the future)
    └── 4e. Duplicate check (not a replay)
    │
LAYER 5: C2PA manifest embedded (industry-standard credentials)
    │
LAYER 6: Hash registered on blockchain (permanent, immutable)
    │
LAYER 7: Perceptual hash computed (visual fingerprint for lookup)
```

### What Each Layer Defends Against

| Attack Vector | Layer(s) That Stop It |
|---------------|----------------------|
| Photoshopping an image and uploading it as real | 1, 3, 4b — no valid Secure Enclave signature |
| Intercepting and swapping the photo during upload | 4a — server-computed hash won't match |
| Forging metadata (fake timestamp, fake GPS) | 3, 4b — ECDSA signature over metadata becomes invalid |
| Physically stealing/extracting the signing key | 1 — Secure Enclave keys are non-exportable by hardware design |
| Building a modified app that skips verification | 4c — App Attest proves genuine unmodified app |
| Replaying a previously valid signed capture | 4e — duplicate capture ID detection |
| ProveIT altering or deleting a record after the fact | 6 — blockchain record is immutable |
| Backdating a capture to claim it was taken earlier | 6 — on-chain `registeredAt` is set by the blockchain |
| Sharing a screenshot and claiming it's verified | 7 — perceptual hash finds the original verified capture |
| Stripping provenance from the file | 5 — C2PA manifest includes integrity hashes |
| Claiming a capture wasn't verified by ProveIT | 5, 6 — C2PA manifest and blockchain both contain public proof |

### Trust Model — Where Does Trust Actually Come From?

The system is designed so that trust does **not** rest on trusting ProveIT:

- **Layers 1-3** (Secure Enclave + signature): Trust is rooted in **Apple's hardware**. The signing key lives in a chip that has never been successfully extracted. This is the same technology that protects Face ID, Apple Pay, and device encryption.

- **Layer 4c** (App Attest): Trust is rooted in **Apple's attestation service**. Apple independently certifies that the app is genuine.

- **Layer 5** (C2PA): Trust is rooted in the **C2PA standard and certificate chain**. Any compliant tool can independently verify the credentials.

- **Layer 6** (Blockchain): Trust is rooted in **Ethereum consensus**. The record exists on a decentralized public ledger that no single party controls.

- **ProveIT's role** is to orchestrate these layers and run the verification pipeline. But the core cryptographic guarantees come from hardware (Apple), standards (C2PA), and decentralized consensus (blockchain) — not from ProveIT itself.

---

## Server-Side Verification Pipeline (Code-Level Detail)

When a capture is uploaded to `POST /api/v1/captures`, the server runs the Layer 4 checks described above. Here is the precise code flow:

1. **Magic-byte validation** — Before any verification, the server checks the first bytes of the file match the claimed MIME type (JPEG starts with `FF D8 FF`, PNG with `89 50 4E 47`, etc.). Prevents MIME spoofing.

2. **Metadata parsing** — The `metadata` JSON field is parsed and validated against a Zod schema (`captureMetadataSchema`). Invalid metadata is rejected with HTTP 400.

3. **SHA-256 computation** — `crypto.createHash('sha256').update(fileBuffer).digest('hex')` produces the server-side hash.

4. **Verification checks** — All 5 checks run sequentially (4a through 4e as described in Layer 4). Each check records its result in a `checks[]` array.

5. **File storage** — The original file is uploaded to Supabase Storage at `captures/{userId}/{captureId}.{ext}`.

6. **Perceptual hash** — For images (not videos), `computePerceptualHash()` generates the visual fingerprint.

7. **C2PA signing** — For JPEG images, `c2paService.signImage()` embeds a Content Credentials manifest. The original (unsigned) file is preserved at a separate path for hash verification.

8. **Database record** — A `Capture` row is created with all verification results, file metadata, blockchain status `PENDING`, and a unique three-word code.

9. **Verification log** — Each check result is written as a `VerificationLog` entry linked to the capture.

### Post-Verification Processing
After the capture record is created:
- The blockchain batch worker picks it up within 60 seconds and registers the hash on-chain
- The verification page at `/verify/{id}` becomes accessible
- The JSON API at `/api/v1/verify/{id}` returns full verification data including live on-chain status

---

## Blockchain System

### Smart Contract (`ProveITRegistry.sol`)
- **Network**: Base L2 (Sepolia testnet, with mainnet config ready)
- **Solidity**: 0.8.20 with optimizer (200 runs)
- **Storage**: `mapping(bytes32 => CaptureRecord)` keyed by content hash
- **CaptureRecord**: contentHash, c2paManifestHash, submitter, capturedAt, registeredAt, verified, captureId, devicePlatform
- **Lookups**: by content hash, by capture ID, by index (for enumeration)
- **Access control**: `onlyAuthorized` modifier — only whitelisted submitter addresses
- **Batch support**: `registerCaptureBatch()` handles up to 50 captures in one transaction, silently skips duplicates
- **Stats**: `totalRecords`, `verifiedRecords` counters
- **Verification**: `verifyCapture()` checks existence, verified flag, capture ID match, and optional max age

### Batch Worker (`blockchainBatchWorker.ts`)
- Runs on a 60-second interval inside each ECS task
- Random 0-15s jitter on startup to stagger multiple ECS tasks
- Atomic batch claiming via `UPDATE ... FOR UPDATE SKIP LOCKED RETURNING ...` — prevents two workers from processing the same captures
- On success: marks captures `CONFIRMED` with tx hash and block number
- On failure: increments retry counter, reverts to `PENDING` (or `FAILED` after 3 retries)
- Stuck submission recovery: any capture in `SUBMITTED` state for >5 minutes is reset to `PENDING` (runs every cycle)

### Verification Page Integration
- HTML page at `/verify/:id` shows blockchain proof section with tx hash (linked to Basescan), block number, network, and registration timestamp
- JSON API at `/api/v1/verify/:id` includes `blockchain` object with status, tx_hash, block_number, explorer_url, and live `on_chain_verified` boolean (calls the smart contract's read function in real-time)

---

## C2PA (Content Credentials)

The server embeds a C2PA manifest into verified JPEG files using Adobe's official `@contentauth/c2pa-node` SDK. This creates interoperability with the broader content authenticity ecosystem — the photo can be verified in Photoshop, Adobe Content Authenticity tools, or any C2PA-compliant viewer.

The manifest includes:
- Claim generator (ProveIT version)
- Certificate issuer
- Signing timestamp
- Assertions: capture metadata, hash bindings

---

## Perceptual Hashing (Reverse Image Lookup)

`imageFingerprint.ts` computes a perceptual hash (pHash) of each photo using:
1. Resize to 32x32 grayscale via `sharp`
2. Apply DCT (Discrete Cosine Transform)
3. Extract low-frequency components into a 64-bit hash

This hash survives compression, resizing, and screenshots. The `POST /api/v1/search/by-image` endpoint accepts an image upload and finds visually similar captures using Hamming distance (threshold: 10 bits).

---

## iOS Code Structure

```
ios/ProveIT IOS/ProveIT IOS/
├── App/
│   ├── ProveITApp.swift          — @main entry, RootView routing, LaunchScreen
│   ├── AppState.swift            — Global observable state (theme, errors, alerts)
│   └── AppConfiguration.swift    — Environment config, Supabase URLs, feature flags
├── Core/
│   ├── Models/
│   │   ├── Capture.swift         — Server capture model, verification status enum
│   │   └── User.swift            — User profile model
│   ├── Network/
│   │   ├── APIClient.swift       — HTTP client with cert pinning, auth headers, upload
│   │   ├── APIEndpoint.swift     — Typed endpoint definitions (path, method, body)
│   │   └── APIError.swift        — Error types and response parsing
│   ├── Security/
│   │   ├── CaptureSigningService.swift  — ECDSA P-256 signing via Secure Enclave
│   │   ├── AppAttestService.swift       — Apple App Attest key generation + assertions
│   │   └── KeychainService.swift        — Keychain CRUD wrapper
│   └── Services/
│       ├── DeviceService.swift           — Device ID, device info, attest integration
│       ├── VerificationService.swift     — "Verify & Share" orchestration
│       ├── LocalCaptureStore.swift       — Encrypted local file storage + metadata
│       ├── LocationService.swift         — CoreLocation with 10s timeout
│       ├── ImageCache.swift              — NSCache + disk cache for remote images
│       ├── HashWordMapper.swift          — SHA-256 → three-word code (mirrors backend)
│       ├── WatermarkRenderer.swift       — Burns shield + word code onto photos
│       └── VideoWatermarkRenderer.swift  — AVAssetExportSession video watermarking
├── Features/
│   ├── Auth/
│   │   ├── AuthManager.swift             — Supabase auth, session management, profile sync
│   │   ├── ViewModels/                   — LoginViewModel, SignUpViewModel
│   │   └── Views/                        — WelcomeView, AuthenticationFlow, UpgradeAccountView
│   ├── Camera/
│   │   ├── CameraManager.swift           — AVCaptureSession, photo/video, mirror, focus
│   │   └── Views/                        — CameraView, CameraPreviewView, CaptureReviewView
│   ├── Gallery/
│   │   ├── ViewModels/GalleryViewModel.swift
│   │   └── Views/                        — GalleryView (grid + detail), CaptureDetailView
│   ├── Main/MainTabView.swift            — Tab bar (Camera, Gallery, Profile)
│   ├── Profile/Views/ProfileView.swift   — Profile, settings, account deletion, help/FAQ
│   └── Report/Views/ReportView.swift     — Content reporting UI
└── UI/Theme/Theme.swift                  — Colors, fonts, reusable components
```

### Key iOS Patterns
- **SwiftUI + MVVM**: Views observe `@StateObject` or `@EnvironmentObject` ViewModels
- **Singletons**: Core services (`CaptureSigningService.shared`, `LocalCaptureStore.shared`, etc.)
- **Secure Enclave**: Private key generated in hardware, never exportable; falls back to software key on simulator
- **Certificate Pinning**: `CertificatePinningDelegate` implements `URLSessionDelegate` with SPKI pinning
- **Data Protection**: `NSFileProtectionComplete` on all local capture files
- **Capture-then-verify**: Photos are always saved locally first; upload is a separate user-initiated action

### Dependencies
- `supabase-swift` 2.40.0 (Auth, Storage, PostgREST, Realtime)
- Apple frameworks: CryptoKit, DeviceCheck, AVFoundation, CoreLocation, UniformTypeIdentifiers

---

## Backend Code Structure

```
backend/src/
├── index.ts                — Express app setup, middleware chain, server start, shutdown
├── config.ts               — Environment config with production validation
├── routes/
│   ├── auth.ts             — Username check, profile sync, device registration, App Attest
│   ├── users.ts            — Profile CRUD, password change, account deletion
│   ├── captures.ts         — Upload (with 5-check verification), list, detail, delete
│   ├── feed.ts             — Public verified capture feed (paginated)
│   ├── verify.ts           — HTML verification page + JSON API + file download
│   ├── search.ts           — Reverse image search by perceptual hash
│   ├── report.ts           — Content reporting (authenticated + public web)
│   ├── admin.ts            — Moderation API (queue, user management, stats)
│   ├── adminDashboard.ts   — Server-rendered admin UI with cookie auth
│   ├── author.ts           — Public author profile pages
│   └── website.ts          — Landing page, privacy policy, terms, lookup, auth pages
├── services/
│   ├── verification.ts     — Capture authenticity checks (signature, hash, timestamp)
│   ├── blockchain.ts       — Ethers.js v6 contract interaction (register, verify, stats)
│   ├── blockchainBatchWorker.ts — Async batch registration with atomic claiming
│   ├── c2pa.ts             — C2PA manifest signing via @contentauth/c2pa-node
│   ├── appAttest.ts        — Apple App Attest CBOR verification
│   ├── imageFingerprint.ts — Perceptual hash computation (sharp + DCT)
│   ├── monitoring.ts       — CloudWatch custom metrics publisher
│   └── timestamp.ts        — RFC 3161 trusted timestamp client
├── middleware/
│   ├── auth.ts             — JWT verification, profile lookup, role-based access
│   ├── errorHandler.ts     — Central error handler (sanitizes in production)
│   ├── validation.ts       — Zod schema validation middleware
│   └── requestLogger.ts    — Request logging (no sensitive data)
└── lib/
    ├── prisma.ts           — Prisma client singleton
    ├── supabase.ts         — Admin/anon/user Supabase clients
    ├── storage.ts          — Supabase Storage helpers (upload, signed URLs, delete)
    ├── errors.ts           — ApiError class with HTTP status helpers
    ├── email.ts            — Nodemailer transporter and send helpers
    ├── hashWordMapper.ts   — SHA-256 → three-word code with collision resistance
    └── htmlShared.ts       — Shared HTML components for server-rendered pages
```

### Key Backend Patterns
- **Express 4.x** with TypeScript 5.4, Node.js 20+
- **Prisma ORM** for PostgreSQL (Supabase-hosted)
- **Zod** for all input validation
- **Helmet** for security headers (CSP with nonces, HSTS, CORP, COOP)
- **Rate limiting**: Global (100/min) + per-endpoint (upload 10/min, auth 20/min, etc.)
- **Multer** for multipart uploads with magic-byte validation
- **Graceful shutdown**: SIGTERM/SIGINT handlers stop workers, disconnect DB

### Dependencies
- Runtime: express, helmet, cors, express-rate-limit, @prisma/client, @supabase/supabase-js, ethers, @contentauth/c2pa-node, sharp, zod, multer, nodemailer, uuid, @aws-sdk/client-cloudwatch
- Dev: typescript, jest, ts-jest, supertest, prisma, tsx

---

## Database Schema (Prisma)

### Models

**Profile** — User profile (linked to Supabase auth.users)
- id (PK, matches Supabase auth user ID), username (unique), displayName, avatarUrl, role (user/moderator/admin), suspendedAt, deletedAt, createdAt

**Device** — Registered devices per user
- id, userId (FK→Profile), deviceId, platform, deviceName, deviceModel, osVersion, appVersion, publicKey (ECDSA P-256 DER), attested, attestKeyId, attestPublicKey, attestCounter, lastActiveAt

**Capture** — The core entity
- id, userId (FK→Profile, nullable for anonymized captures), filePath, fileHash (SHA-256), fileSize, mimeType, capturedAt, uploadedAt, verified, verificationStatus (PENDING/VERIFIED/FAILED/EXPIRED)
- Signature fields: signature, signatureAlgorithm, deviceId (FK→Device)
- Location: latitude, longitude
- C2PA: c2paEnabled, c2paClaimGenerator, c2paCertIssuer, c2paTimestamp, c2paManifestHash
- Blockchain: blockchainEnabled, blockchainTxHash, blockchainBlockNum, blockchainTimestamp, blockchainNetwork, blockchainStatus (PENDING/SUBMITTED/CONFIRMED/FAILED), blockchainRetries
- Moderation: hiddenAt, hiddenReason
- Attribution: showAttribution, wordCode (three-word code, unique)
- Reverse lookup: perceptualHash

**VerificationLog** — Individual check results per capture
- id, captureId (FK), checkName, passed, detail, checkedAt

**ModerationItem** — Content/user reports
- id, targetType (CAPTURE/USER), targetId, reporterId, reason, detail, status, resolvedBy, resolvedAt

**AdminSession** — Server-side session for admin dashboard
- id, userId, token (unique), expiresAt

### Key Indexes
- Capture: userId, capturedAt, verificationStatus, blockchainStatus, fileHash, verified+capturedAt, wordCode, perceptualHash
- Device: userId
- VerificationLog: captureId
- ModerationItem: status, targetType+targetId, reporterId

---

## Smart Contract

**File**: `contracts/src/ProveITRegistry.sol` (Solidity 0.8.20)
**Network**: Base L2 (Sepolia testnet / Mainnet ready)
**Tooling**: Hardhat with etherscan verification

### Core State
```solidity
mapping(bytes32 => CaptureRecord) public records;      // contentHash → record
mapping(string => bytes32) public captureIdToHash;      // captureId → contentHash
mapping(uint256 => bytes32) public hashByIndex;         // index → contentHash (enumeration)
mapping(address => bool) public authorizedSubmitters;   // whitelist
uint256 public totalRecords;
uint256 public verifiedRecords;
```

### Functions
- `registerCapture(contentHash, c2paManifestHash, capturedAt, verified, captureId, devicePlatform)` — single registration, reverts on duplicates
- `registerCaptureBatch(submissions[])` — batch up to 50, skips duplicates silently
- `updateVerification(contentHash, verified)` — toggle verification status
- `isRegistered(contentHash)` → (exists, verified)
- `getRecord(contentHash)` → full record
- `getRecordByCaptureId(captureId)` → full record
- `verifyCapture(contentHash, expectedCaptureId, maxAge)` → (valid, reason)

---

## Security Model

### Trust Chain
```
Apple Secure Enclave (hardware root of trust)
  → ECDSA P-256 signature (binds photo hash + metadata to device)
    → Server verification (5 independent checks)
      → Blockchain immutability (permanent, tamper-proof record)
        → C2PA interoperability (industry-standard credentials)
```

### Key Security Features
- **Secure Enclave signing**: Private key never leaves hardware; non-exportable
- **Certificate pinning**: SPKI pinning for intermediate/root CAs on all API calls
- **App Transport Security**: Only `NSAllowsLocalNetworking` for dev; no broad exceptions
- **Data at rest**: `NSFileProtectionComplete` on local captures; Keychain for keys/tokens
- **Input validation**: Zod schemas + magic-byte validation on all uploads
- **Rate limiting**: Per-endpoint with stricter limits on sensitive operations
- **CORS**: Explicit origin allowlist
- **CSP**: Nonce-based script-src, strict default-src
- **Auth**: Supabase JWT verification + profile/suspension checks on every request
- **Admin**: Cookie-based sessions with CSRF protection + role checks
- **Account deletion**: Apple-compliant — unverified captures deleted, verified captures anonymized, PII wiped

### What Each Layer Prevents
| Attack | Defense |
|--------|---------|
| Fabricating photos on a computer | Secure Enclave signature verification fails |
| Tampering with photo in transit | SHA-256 hash mismatch detected server-side |
| Forging metadata (fake time/GPS) | ECDSA signature over metadata becomes invalid |
| Extracting the signing key | Secure Enclave hardware isolation |
| Using a modified app | App Attest proves genuine app on real device |
| ProveIT altering records after the fact | Blockchain immutability |
| Replay attacks | Capture ID uniqueness check |
| MIME type spoofing | Magic-byte validation |

---

## CI/CD Pipeline

### On Pull Request / Push to main (`ci.yml`)
1. `npm ci` + `prisma generate`
2. `npm test -- --forceExit` (162 tests: 10 unit + 152 integration)
3. `npx tsc --noEmit` (type checking)
4. `npm run lint` (ESLint)

### On Push to main (`deploy.yml`)
1. Run tests (same as CI)
2. OIDC AWS credentials via role assumption
3. `docker buildx build --platform linux/arm64` → ECR push
4. Fetch current ECS task definition → update image → register new revision
5. `aws ecs update-service` with new revision → `wait services-stable`

One-time AWS/GitHub bootstrap is handled by [`infra/setup-github-actions-deploy.sh`](../infra/setup-github-actions-deploy.sh), which creates the IAM OIDC provider, deploy role, inline policy, and repo secret wiring.

### Local Deploy (`deploy.sh`)
Same flow but uses AWS CLI profile authentication instead of OIDC.

---

## Monitoring

### CloudWatch Custom Metrics (every 5 minutes)
- `WalletBalanceETH` — Blockchain transaction wallet balance
- `BlockchainPendingCaptures` — Captures awaiting on-chain registration
- `BlockchainFailedCaptures` — Captures that exceeded max retries
- `BlockchainConfirmedCaptures` — Successfully registered captures
- `TotalCaptures` — Total capture count
- `TotalUsers` — Active user count

### CloudWatch Alarms (8 total)
- Wallet balance low (<0.001 ETH)
- Blockchain failures (any permanently failed captures)
- Blockchain backlog (>100 pending captures)
- ECS CPU >80%, Memory >80%
- ALB 5xx errors
- ALB unhealthy targets
- ECS running task count drops to 0

All alarms notify via SNS topic with optional email subscription.

---

## Key Technical Decisions

1. **Capture-then-verify model**: Photos are always saved locally first. Upload/verification is a separate user action. This means the app works offline and gives users control over what gets uploaded.

2. **Secure Enclave over server-side signing**: The signing happens on the device hardware, not on the server. This means ProveIT itself cannot forge captures — only the physical device can produce valid signatures.

3. **Base L2 over Ethereum mainnet**: Base provides Ethereum security guarantees at ~100x lower gas costs. Transaction fees are fractions of a cent.

4. **Batch blockchain registration**: Instead of one transaction per capture, the batch worker groups up to 10 captures into a single transaction, reducing gas costs further.

5. **Three-word codes over UUIDs for human use**: `matte·bare·lithograph` is memorizable and shareable verbally, unlike a UUID.

6. **C2PA for interoperability**: Rather than a proprietary format, ProveIT embeds industry-standard Content Credentials that work with Adobe, Microsoft, and BBC tools.

7. **Perceptual hashing for reverse lookup**: Allows finding ProveIT-verified captures even from screenshots or compressed copies shared on social media.

8. **Supabase over custom auth**: Handles email auth, JWT tokens, storage, and real-time subscriptions. Reduces backend complexity significantly.

9. **Anonymous-to-authenticated upgrade**: Users can try the app without an account. Local captures are preserved when they later create an account.

10. **Atomic batch claiming with `FOR UPDATE SKIP LOCKED`**: Prevents race conditions when multiple ECS tasks run the blockchain batch worker simultaneously.
