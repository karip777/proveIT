# ProveIT

**Authentic media capture with cryptographic verification.**

ProveIT is a native mobile application that ensures uploaded photos and videos are authentic, captured in real-time within the app—not from a gallery or edited beforehand.

---

## 🎯 Core Concept

- **Camera-Only Capture**: Users can only upload media taken within the app
- **Cryptographic Signing**: Every capture is signed at the moment of creation
- **Server Verification**: Backend validates authenticity before accepting uploads
- **Tamper-Evident**: Any modification to captured media invalidates the signature
- **Dual Verification**: Both C2PA industry standard and blockchain immutability

---

## 📁 Project Structure

```
ProveIT/
├── ios/                    # Native iOS App (Swift + SwiftUI)
├── android/                # Native Android App (Kotlin + Compose)
├── backend/                # API Server (TypeScript + Express)
├── contracts/              # Smart Contracts (Solidity/Hardhat)
├── docs/                   # Documentation & API Contracts
└── shared/                 # Shared types and contracts
```

---

## 🍎 iOS App

**Tech Stack:**
- Swift 5.9+
- SwiftUI
- AVFoundation (Camera)
- CryptoKit (Signing)
- Combine (Reactive)

**Architecture:** Clean Architecture with MVVM

```bash
cd ios
open ProveIT.xcodeproj
```

---

## 🤖 Android App

**Tech Stack:**
- Kotlin 1.9+
- Jetpack Compose
- CameraX
- Android Keystore (Signing)
- Kotlin Coroutines + Flow

**Architecture:** Clean Architecture with MVI

```bash
cd android
./gradlew assembleDebug
```

---

## 🖥️ Backend

**Tech Stack:**
- Node.js 20+
- TypeScript
- Fastify (HTTP Server)
- Prisma (ORM)
- PostgreSQL
- AWS S3 / Cloudflare R2 (Storage)

```bash
cd backend
npm install
npm run dev
```

---

## 🔐 Security Model

### Capture Flow
```
1. User opens camera
2. App generates unique capture ID
3. User takes photo
4. App immediately:
   - Computes SHA-256 hash of image
   - Creates metadata (timestamp, device ID, location)
   - Signs hash + metadata with device key
5. Signed capture stored locally
6. On upload, server verifies:
   - Signature validity
   - Timestamp within acceptable range
   - Device registered to user
   - Hash matches uploaded image
   - No duplicate capture IDs
7. Dual verification applied:
   - C2PA: Industry-standard manifest embedded
   - Blockchain: Hash registered on Base L2
```

### What This Prevents
- ❌ Uploading existing gallery photos
- ❌ Uploading edited/photoshopped images
- ❌ Replaying old captures
- ❌ Using captures from other devices
- ❌ Man-in-the-middle attacks

---

## 🔗 Dual Verification System

ProveIT uses a unique dual approach combining **industry standards** with **blockchain immutability**:

```
┌─────────────────────────────────────────────────────────────────┐
│                     PROVEIT VERIFICATION                         │
├────────────────────────────┬────────────────────────────────────┤
│         C2PA               │          BLOCKCHAIN                │
│    (Industry Standard)     │          (Base L2)                 │
├────────────────────────────┼────────────────────────────────────┤
│ • Adobe/Microsoft/etc.     │ • Ethereum ecosystem               │
│ • Embedded in image        │ • On-chain record                  │
│ • TSA trusted timestamp    │ • Block timestamp                  │
│ • Certificate chain        │ • Decentralized verification       │
│ • Offline verification     │ • Tamper-proof public ledger       │
└────────────────────────────┴────────────────────────────────────┘
```

### C2PA Content Credentials

ProveIT implements the **C2PA (Coalition for Content Provenance and Authenticity)** standard, making captures verifiable by:
- Adobe Photoshop / Lightroom
- Microsoft applications
- Any C2PA-compliant tool
- [contentauthenticity.org/verify](https://contentauthenticity.org/verify)

See [docs/C2PA.md](docs/C2PA.md) for full details.

### Blockchain Verification (Base L2)

ProveIT registers content hashes on **Base**, an Ethereum Layer 2:
- **Immutable record** of capture authenticity
- **Public verification** - anyone can verify
- **Low cost** - ~$0.001 per registration
- **Fast finality** - ~2 second block times
- **Verifiable on** [basescan.org](https://basescan.org)

See [docs/BLOCKCHAIN.md](docs/BLOCKCHAIN.md) for full details.

---

## 🚀 Getting Started

### Prerequisites
- Xcode 15+ (for iOS)
- Android Studio Hedgehog+ (for Android)
- Node.js 20+
- PostgreSQL 15+
- pnpm (recommended) or npm

### Environment Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/yourusername/ProveIT.git
   cd ProveIT
   ```

2. **Set up the backend**
   ```bash
   cd backend
   cp .env.example .env
   # Edit .env with your database and S3 credentials
   npm install
   npm run db:migrate
   npm run dev
   ```

3. **Run iOS app**
   ```bash
   cd ios
   open ProveIT.xcodeproj
   # Build and run in Xcode
   ```

4. **Run Android app**
   ```bash
   cd android
   ./gradlew installDebug
   ```

---

## 📱 Features

### MVP (v1.0)
- [x] User authentication (email/password)
- [x] Custom camera interface (no gallery access)
- [x] Photo capture with cryptographic signing
- [x] Secure upload with verification
- [x] Personal gallery of verified captures
- [x] Basic profile management
- [x] C2PA Content Credentials
- [x] Blockchain registration (Base L2)

### Roadmap (v2.0+)
- [ ] Video capture support
- [ ] Liveness detection
- [ ] Social sharing with verification badges
- [ ] Organization/team accounts
- [ ] Webhook integrations
- [ ] Public verification API
- [ ] NFT minting for verified captures
- [ ] Cross-chain verification

---

## 🧪 Testing

```bash
# Backend tests
cd backend && npm test

# iOS tests
cd ios && xcodebuild test -scheme ProveIT

# Android tests
cd android && ./gradlew test
```

---

## 📄 License

MIT License - see [LICENSE](LICENSE) for details.

---

## 🤝 Contributing

Contributions are welcome! Please read our [Contributing Guide](docs/CONTRIBUTING.md) first.

# proveIT
