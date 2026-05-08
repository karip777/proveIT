# ProveIT Security Model

## Overview

ProveIT ensures that uploaded photos are authentic by implementing multiple layers of verification. The core principle is that **only photos captured within the app can be uploaded** - no gallery access, no imported photos.

---

## Security Layers

### 1. Client-Side Security

#### No Gallery Access
- The app does NOT include any image picker or gallery access
- Only the custom camera interface is available
- Users cannot select existing photos

#### Cryptographic Signing
- Every capture is signed immediately after taking the photo
- Signature includes:
  - SHA-256 hash of the image data
  - Timestamp of capture
  - Unique capture ID
  - Device ID
  - App version
  - Optional: GPS coordinates

#### Device-Bound Keys
- **iOS**: Keys stored in Secure Enclave via Keychain
- **Android**: Keys stored in Android Keystore (hardware-backed when available)
- Keys are unique per device and persist across app reinstalls

### 2. Server-Side Verification

Every upload goes through multiple verification checks:

| Check | Description | Failure Reason |
|-------|-------------|----------------|
| **Signature Valid** | Cryptographic signature matches device's public key | Tampered metadata or wrong device |
| **Timestamp Valid** | Capture timestamp within 5 minutes of upload | Pre-captured or replayed photo |
| **Hash Match** | Image hash in metadata matches actual uploaded image | Image modified after signing |
| **Device Registered** | Device ID registered to the uploading user | Unknown or stolen device |
| **Not Duplicate** | Capture ID hasn't been used before | Replay attack |

### 3. Device Attestation

#### iOS
- Uses Apple's DeviceCheck API
- Verifies device integrity
- Detects jailbroken devices

#### Android
- Uses Google Play Integrity API
- Verifies device integrity
- Detects rooted devices and emulators

---

## Attack Vectors & Mitigations

### Attack: Upload from Gallery
**Mitigation**: No image picker in app. Custom camera only.

### Attack: Modify Photo Before Upload
**Mitigation**: SHA-256 hash computed at capture time and included in signature. Any modification invalidates the signature.

### Attack: Replay Old Captures
**Mitigation**: 
- Server-side timestamp validation (5-minute window)
- Unique capture IDs checked for duplicates

### Attack: Use Another User's Device
**Mitigation**: Device must be registered to the user account. Signature verification uses device-specific keys.

### Attack: Man-in-the-Middle
**Mitigation**: 
- HTTPS only (HSTS)
- Certificate pinning (optional, recommended for high-security deployments)

### Attack: Jailbroken/Rooted Devices
**Mitigation**: 
- Device attestation APIs detect compromised devices
- Server can reject uploads from untrusted devices

### Attack: Screenshot/Screen Recording
**Mitigation**: 
- EXIF metadata analysis
- Liveness detection (future feature)
- ML-based screenshot detection (future feature)

### Attack: Reverse Engineering
**Mitigation**: 
- Code obfuscation
- Runtime integrity checks
- Signing keys stored in secure hardware

---

## Signature Flow

```
┌──────────────────────────────────────────────────────────────┐
│                        CLIENT SIDE                           │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  1. User takes photo                                         │
│            │                                                 │
│            ▼                                                 │
│  2. Compute SHA-256 hash of image                           │
│            │                                                 │
│            ▼                                                 │
│  3. Create metadata object:                                  │
│     {                                                        │
│       capture_id: "uuid",                                    │
│       timestamp: 1704067200000,                              │
│       device_id: "device-uuid",                              │
│       app_version: "1.0.0",                                  │
│       image_hash: "sha256...",                               │
│       latitude: 37.7749,                                     │
│       longitude: -122.4194                                   │
│     }                                                        │
│            │                                                 │
│            ▼                                                 │
│  4. Sign metadata with device private key                    │
│     signature = ECDSA(SHA256(metadata), privateKey)          │
│            │                                                 │
│            ▼                                                 │
│  5. Upload image + metadata + signature                      │
│                                                              │
└────────────────────────┬─────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────────────┐
│                        SERVER SIDE                           │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│  1. Receive upload                                           │
│            │                                                 │
│            ▼                                                 │
│  2. Verify timestamp (within 5 min)                          │
│            │                                                 │
│            ▼                                                 │
│  3. Compute SHA-256 of received image                        │
│            │                                                 │
│            ▼                                                 │
│  4. Compare hash with metadata.image_hash                    │
│            │                                                 │
│            ▼                                                 │
│  5. Look up device's public key                              │
│            │                                                 │
│            ▼                                                 │
│  6. Verify signature using public key                        │
│     ECDSA.verify(signature, SHA256(metadata), publicKey)     │
│            │                                                 │
│            ▼                                                 │
│  7. Check capture_id not already used                        │
│            │                                                 │
│            ▼                                                 │
│  8. Store capture with verification result                   │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

---

## Key Management

### Device Key Generation

**iOS (CryptoKit):**
```swift
let privateKey = P256.Signing.PrivateKey()
let publicKey = privateKey.publicKey
```

**Android (KeyStore):**
```kotlin
val keyPairGenerator = KeyPairGenerator.getInstance(
    KeyProperties.KEY_ALGORITHM_EC,
    "AndroidKeyStore"
)
keyPairGenerator.initialize(
    KeyGenParameterSpec.Builder(KEY_ALIAS, ...)
        .setDigests(KeyProperties.DIGEST_SHA256)
        .build()
)
```

### Key Registration
- Public key is sent to server during device registration
- Server stores public key associated with (user_id, device_id)
- Private key never leaves the device

### Key Rotation
- Keys can be regenerated if compromised
- Old captures remain valid with old key
- New captures use new key

---

## Data Protection

### At Rest
- Database: AES-256 encryption
- File storage: Server-side encryption (S3/R2)
- Mobile: iOS Data Protection / Android encrypted storage

### In Transit
- TLS 1.3 for all API communication
- Certificate pinning (optional)
- No sensitive data in URLs

### Sensitive Data Handling
- Passwords: bcrypt with cost factor 12
- Tokens: JWT with short expiry (15 min access, 7 day refresh)
- Keys: Hardware-backed secure storage

---

## Compliance Considerations

### GDPR
- User data export available
- Account deletion removes all data
- Location data is optional and consent-based

### Privacy
- Minimal data collection
- Location only stored if user opts in
- Public web/product analytics use PostHog only when `PUBLIC_POSTHOG_KEY` is configured; session replay and ad pixels are not included.

---

## Future Enhancements

1. **Liveness Detection**: Ensure a real person is taking the photo
2. **ML-Based Verification**: Detect screenshots, edited photos
3. **Blockchain Anchoring**: Immutable proof of capture time
4. **Zero-Knowledge Proofs**: Verify without revealing content
