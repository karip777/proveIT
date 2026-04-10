# iOS Export Compliance

Keep `ITSAppUsesNonExemptEncryption = NO`.

Current App Store Connect answer:

- `None of the algorithms mentioned above`

Why this is accurate for the current iOS app:

- the shipped iOS binary uses Apple platform crypto only: `CryptoKit`, `DeviceCheck`, `Security`/Keychain, `CommonCrypto`, system TLS, and iOS Data Protection
- the backend does more cryptography, but that is server-side and not part of the iOS app bundle
- `supabase-swift` depends on `swift-crypto`, but on Apple platforms it re-exports `CryptoKit`

Revisit this only if the iOS app starts bundling or linking non-Apple crypto on-device, such as:

- OpenSSL, BoringSSL, libsodium, or another package with its own crypto backend
- `CryptoExtras` or other non-`CryptoKit` Apple-platform crypto implementations
- custom or third-party AES, RSA, ECC, HMAC, PBKDF, VPN, tunnel, or encrypted-messaging code in the iOS app

Code references:

- `ios/ProveIT IOS/ProveIT IOS.xcodeproj/project.pbxproj`
- `ios/ProveIT IOS/ProveIT IOS/Core/Security/CaptureSigningService.swift`
- `ios/ProveIT IOS/ProveIT IOS/Core/Security/AppAttestService.swift`
- `ios/ProveIT IOS/ProveIT IOS/Core/Network/APIClient.swift`
- `backend/src/routes/captures.ts`
- `backend/src/services/appAttest.ts`
- `backend/src/services/c2pa.ts`

Sources:

- https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance
- https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption
