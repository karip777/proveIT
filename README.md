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
- **Database**: A Supabase project (free tier works)

### 1. Set up the backend

```bash
cd backend
cp .env.example .env
# Edit .env with your Supabase credentials (URL, anon key, service role key, database URL)
npm install
npx prisma migrate dev
npm run dev
```

The server starts at `http://localhost:3000`.

#### Local HTTPS (for iPhone Safari live camera preview)

Safari requires a secure context for live `getUserMedia` camera preview. For LAN testing on iPhone:

```bash
cd backend
npm run https:setup   # generates trusted certs with mkcert
npm run dev:https
```

Then open the printed `https://<your-lan-ip>:3000` URL on iPhone.

If Safari says it can't connect:

1. Ensure iPhone and Mac are on the same Wi-Fi network.
2. Re-run `npm run https:setup` after network changes (new Wi-Fi usually means new LAN IP).
3. Use one of the URLs printed by the script (IP or `<LocalHostName>.local`).

If iPhone shows an untrusted certificate warning, install and trust mkcert's root CA on iPhone:

1. Copy `$(mkcert -CAROOT)/rootCA.pem` to iPhone (AirDrop/Files/email).
2. Install the profile on iPhone.
3. Enable full trust at `Settings > General > About > Certificate Trust Settings`.

### 2. Run the iOS app

```bash
cd ios
open "ProveIT IOS/ProveIT IOS.xcodeproj"
```

Copy `ios/ProveIT IOS/Secrets.xcconfig.example` to `ios/ProveIT IOS/Secrets.xcconfig`, then set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and any optional local overrides before building. In `.xcconfig`, write URLs as `http:$(PROVEIT_URL_SLASH)$(PROVEIT_URL_SLASH)host:port` so `//` is not parsed as a comment. The app will normalize host-only API values to `/api/v1`. If you need personal signing settings, set `PROVEIT_DEVELOPMENT_TEAM` and `PROVEIT_BUNDLE_IDENTIFIER` in the same file.

### Environment Variables

See `backend/.env.example` for all available configuration. Key variables:

| Variable | Description |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (server-side only) |
| `DATABASE_URL` | Pooled Prisma connection string |
| `C2PA_ENABLED` | Enable C2PA content credential signing |
| `BLOCKCHAIN_ENABLED` | Enable Base L2 hash registration |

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

Every verified capture is assigned a unique three-word code derived from its SHA-256 hash (e.g., `ocean·bright·summit`). Anyone can verify a capture by entering the three words at [proveit-app.com/verify](https://proveit-app.com/verify).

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

# Open Prisma Studio (visual database browser)
cd backend && npx prisma studio

# Deploy to AWS ECS
cd backend && bash deploy.sh

# Run database migrations
cd backend && npx prisma migrate dev

# Build for production
cd backend && npm run build && npm start
```

### Browser E2E Fixtures (Local Only)

E2E media fixtures are generated locally and are not committed to Git.

```bash
cd backend
npm run e2e:fixtures     # writes .tmp/e2e-fixtures/test-image.jpg + test-video.mp4
npm run test:e2e         # auto-runs e2e:fixtures before Playwright
```

---

## Documentation

- [API Reference](docs/API.md)
- [C2PA Integration](docs/C2PA.md)
- [Blockchain Details](docs/BLOCKCHAIN.md)
- [Security Model](docs/SECURITY.md)
- [Setup Guide](docs/SETUP.md)

---

## License

MIT License — see [LICENSE](LICENSE) for details.
