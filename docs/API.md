# ProveIT API Documentation

Base URL: `https://api.proveit.app/api/v1`

## Features

- **In-App Camera Only**: No gallery uploads allowed
- **Cryptographic Verification**: Device-signed captures
- **C2PA Content Credentials**: Industry-standard provenance
- **Blockchain Verification**: Immutable on-chain records (Base L2)
- **Trusted Timestamps**: RFC 3161 timestamp authority

## Authentication

All authenticated endpoints require a Bearer token in the Authorization header:

```
Authorization: Bearer <access_token>
```

---

## Auth Endpoints

### Sign Up

```http
POST /auth/signup
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "securepassword123",
  "displayName": "John Doe"  // optional
}
```

**Response (201 Created):**
```json
{
  "user": {
    "id": "uuid",
    "email": "user@example.com",
    "display_name": "John Doe",
    "avatar_url": null,
    "created_at": "2024-01-01T00:00:00.000Z",
    "updated_at": "2024-01-01T00:00:00.000Z"
  },
  "access_token": "eyJhbGciOiJIUzI1NiIs...",
  "refresh_token": "eyJhbGciOiJIUzI1NiIs...",
  "expires_in": 900
}
```

### Login

```http
POST /auth/login
Content-Type: application/json

{
  "email": "user@example.com",
  "password": "securepassword123"
}
```

**Response (200 OK):**
```json
{
  "user": { ... },
  "access_token": "...",
  "refresh_token": "...",
  "expires_in": 900
}
```

### Refresh Token

```http
POST /auth/refresh
Content-Type: application/json

{
  "refreshToken": "eyJhbGciOiJIUzI1NiIs..."
}
```

**Response (200 OK):**
```json
{
  "access_token": "...",
  "expires_in": 900
}
```

### Logout

```http
DELETE /auth/logout
Authorization: Bearer <access_token>
```

**Response (204 No Content)**

### Register Device

```http
POST /auth/device
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "deviceId": "unique-device-uuid",
  "platform": "ios",  // or "android"
  "deviceName": "iPhone 15 Pro",
  "deviceModel": "iPhone16,1",
  "osVersion": "17.0",
  "appVersion": "1.0.0",
  "buildNumber": "1",
  "publicKey": "base64-encoded-public-key"  // optional
}
```

**Response (204 No Content)**

---

## User Endpoints

### Get Profile

```http
GET /users/me
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "id": "uuid",
  "email": "user@example.com",
  "display_name": "John Doe",
  "avatar_url": null,
  "created_at": "2024-01-01T00:00:00.000Z",
  "updated_at": "2024-01-01T00:00:00.000Z"
}
```

### Update Profile

```http
PATCH /users/me
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "displayName": "Jane Doe",
  "avatarUrl": "https://example.com/avatar.jpg"
}
```

**Response (200 OK):**
```json
{
  "id": "uuid",
  "email": "user@example.com",
  "display_name": "Jane Doe",
  ...
}
```

### Delete Account

```http
DELETE /users/me
Authorization: Bearer <access_token>
```

**Response (204 No Content)**

### Get User Stats

```http
GET /users/me/stats
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "total_captures": 42,
  "verified_captures": 40
}
```

---

## Capture Endpoints

### Upload Capture

```http
POST /captures
Authorization: Bearer <access_token>
Content-Type: multipart/form-data

image: <binary file data>
metadata: {
  "capture_id": "uuid",
  "timestamp": 1704067200000,
  "device_id": "device-uuid",
  "app_version": "1.0.0",
  "image_hash": "sha256-hash-of-image",
  "latitude": 37.7749,
  "longitude": -122.4194
}
signature: "base64-encoded-signature"
signatureAlgorithm: "SHA256withECDSA"
enable_c2pa: true        # Optional, defaults to true
enable_blockchain: true  # Optional, defaults to true if enabled on server
```

**Response (201 Created):**
```json
{
  "capture": {
    "id": "uuid",
    "user_id": "uuid",
    "file_url": "https://captures.proveit.app/captures/user/capture.jpg",
    "file_hash": "sha256-hash",
    "file_size": 1024000,
    "mime_type": "image/jpeg",
    "captured_at": "2024-01-01T00:00:00.000Z",
    "uploaded_at": "2024-01-01T00:00:00.000Z",
    "verified": true,
    "verification_status": "verified",
    "latitude": 37.7749,
    "longitude": -122.4194,
    "device_id": "uuid",
    "device_name": "iPhone 15 Pro",
    "c2pa": {
      "enabled": true,
      "manifest_url": "https://captures.proveit.app/captures/user/capture.jpg",
      "manifest_hash": "sha256-manifest-hash",
      "claim_generator": "ProveIT/1.0.0",
      "timestamp": "2024-01-01T00:00:05.000Z",
      "cert_issuer": "CN=ProveIT Signing CA"
    },
    "blockchain": {
      "enabled": true,
      "status": "confirmed",
      "tx_hash": "0x...",
      "block_number": 12345678,
      "timestamp": "2024-01-01T00:00:10.000Z",
      "network": "base-sepolia",
      "explorer_url": "https://sepolia.basescan.org/tx/0x..."
    }
  },
  "verification_result": {
    "passed": true,
    "checks": {
      "signatureValid": true,
      "timestampValid": true,
      "hashMatch": true,
      "deviceRegistered": true,
      "notDuplicate": true
    },
    "failure_reasons": []
  },
  "c2pa": {
    "enabled": true,
    "manifest_hash": "sha256-manifest-hash",
    "claim_generator": "ProveIT/1.0.0",
    "timestamp": "2024-01-01T00:00:05.000Z",
    "cert_issuer": "CN=ProveIT Signing CA"
  },
  "blockchain": {
    "enabled": true,
    "status": "pending",
    "network": "base-sepolia",
    "message": "Blockchain registration in progress. Check capture details for confirmation."
  }
}
```

### Get Captures

```http
GET /captures?page=1&limit=30
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "captures": [
    {
      "id": "uuid",
      "user_id": "uuid",
      "file_url": "...",
      "file_hash": "...",
      "file_size": 1024000,
      "mime_type": "image/jpeg",
      "captured_at": "2024-01-01T00:00:00.000Z",
      "uploaded_at": "2024-01-01T00:00:00.000Z",
      "verified": true,
      "verification_status": "verified",
      "latitude": 37.7749,
      "longitude": -122.4194,
      "device_id": "uuid",
      "device_name": "iPhone 15 Pro"
    }
  ],
  "total": 42,
  "page": 1,
  "limit": 30,
  "has_more": true
}
```

### Get Single Capture

```http
GET /captures/:id
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "capture": { ... }
}
```

### Delete Capture

```http
DELETE /captures/:id
Authorization: Bearer <access_token>
```

**Response (204 No Content)**

---

## C2PA Endpoints

### Verify Any Image's C2PA Credentials

```http
POST /captures/verify-c2pa
Content-Type: multipart/form-data

image: <file with C2PA manifest>
```

**Response (200 OK):**
```json
{
  "is_valid": true,
  "manifest": {
    "claimGenerator": "ProveIT/1.0.0",
    "title": "ProveIT Capture",
    "format": "image/jpeg",
    "assertions": [
      {
        "label": "c2pa.actions",
        "data": { "actions": [...] }
      }
    ],
    "signatureInfo": {
      "issuer": "CN=ProveIT Signing CA",
      "time": "2024-01-01T00:00:05.000Z"
    }
  },
  "errors": [],
  "warnings": [],
  "trust_chain": {
    "issuer": "CN=ProveIT Signing CA",
    "valid_from": "2024-01-01T00:00:00.000Z",
    "valid_to": "2025-01-01T00:00:00.000Z",
    "is_trusted": true
  }
}
```

### Get Capture's C2PA Manifest

```http
GET /captures/:id/c2pa-manifest
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "capture_id": "uuid",
  "c2pa": {
    "claim_generator": "ProveIT/1.0.0",
    "manifest_hash": "sha256...",
    "manifest_url": "https://...",
    "timestamp": "2024-01-01T00:00:05.000Z",
    "cert_issuer": "CN=ProveIT Signing CA",
    "assertions": [
      { "label": "c2pa.actions", "summary": "Photo captured in ProveIT app" },
      { "label": "stds.schema-org.CreativeWork", "summary": "Created by John Doe" },
      { "label": "stds.exif", "summary": "Captured on 2024-01-01T00:00:00Z" }
    ]
  }
}
```

### Verify Specific Capture's C2PA

```http
GET /captures/:id/verify-c2pa
Authorization: Bearer <access_token>
```

---

## Blockchain Endpoints

### Verify Capture on Blockchain

```http
GET /captures/:id/verify-blockchain
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "verified": true,
  "capture_id": "uuid",
  "blockchain": {
    "enabled": true,
    "status": "confirmed",
    "tx_hash": "0x...",
    "block_number": 12345678,
    "timestamp": "2024-01-01T00:00:10.000Z",
    "network": "base-sepolia",
    "explorer_url": "https://sepolia.basescan.org/tx/0x...",
    "on_chain_verification": {
      "exists": true,
      "verified": true,
      "registered_at": "2024-01-01T00:00:10.000Z",
      "submitter": "0x..."
    }
  }
}
```

### Get Blockchain Record

```http
GET /captures/:id/blockchain-record
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "capture_id": "uuid",
  "content_hash": "sha256...",
  "blockchain": {
    "enabled": true,
    "status": "confirmed",
    "network": "base-sepolia",
    "tx_hash": "0x...",
    "block_number": 12345678,
    "timestamp": "2024-01-01T00:00:10.000Z",
    "explorer_url": "https://sepolia.basescan.org/tx/0x..."
  },
  "on_chain_record": {
    "content_hash": "sha256...",
    "c2pa_manifest_hash": "sha256...",
    "captured_at": "2024-01-01T00:00:00.000Z",
    "registered_at": "2024-01-01T00:00:10.000Z",
    "verified": true,
    "submitter": "0x...",
    "device_platform": "ios"
  },
  "verification_logs": [...]
}
```

### Get Blockchain Statistics

```http
GET /captures/blockchain/stats
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "service": {
    "enabled": true,
    "initialized": true,
    "write_enabled": true,
    "wallet_address": "0x..."
  },
  "on_chain": {
    "total_records": 1234,
    "verified_records": 1200,
    "contract_address": "0x...",
    "network": "base-sepolia",
    "chain_id": 84532,
    "explorer_url": "https://sepolia.basescan.org/address/0x..."
  },
  "local": {
    "pending": 5,
    "submitted": 2,
    "confirmed": 1200,
    "failed": 3,
    "disabled": 50
  }
}
```

### Verify Any Content Hash

Public endpoint to verify if a content hash exists on blockchain:

```http
POST /captures/verify-blockchain
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "content_hash": "sha256-hex-hash",
  "capture_id": "optional-capture-uuid",
  "max_age_seconds": 86400
}
```

**Response (200 OK):**
```json
{
  "exists": true,
  "verified": true,
  "verification_passed": true,
  "verification_reason": "",
  "record": {
    "content_hash": "sha256...",
    "c2pa_manifest_hash": "sha256...",
    "captured_at": "2024-01-01T00:00:00.000Z",
    "registered_at": "2024-01-01T00:00:10.000Z",
    "device_platform": "ios",
    "submitter": "0x..."
  },
  "explorer_url": "https://sepolia.basescan.org/address/0x..."
}
```

### Retry Failed Blockchain Registration

```http
POST /captures/:id/retry-blockchain
Authorization: Bearer <access_token>
```

**Response (200 OK):**
```json
{
  "success": true,
  "tx_hash": "0x...",
  "block_number": 12345680,
  "explorer_url": "https://sepolia.basescan.org/tx/0x..."
}
```

---

## Verification Status

| Status | Description |
|--------|-------------|
| `pending` | Verification in progress |
| `verified` | All checks passed |
| `failed` | One or more checks failed |
| `expired` | Verification expired |

## Blockchain Status

| Status | Description |
|--------|-------------|
| `pending` | Not yet submitted to blockchain |
| `submitted` | Transaction sent, awaiting confirmation |
| `confirmed` | Transaction confirmed on-chain |
| `failed` | Transaction failed |
| `disabled` | Blockchain registration disabled for this capture |

---

## Error Responses

### Validation Error (422)

```json
{
  "error": "Validation failed",
  "errors": {
    "body.email": ["Invalid email format"],
    "body.password": ["Password must be at least 8 characters"]
  }
}
```

### Unauthorized (401)

```json
{
  "error": "Authentication required"
}
```

### Not Found (404)

```json
{
  "error": "Capture not found"
}
```

### Rate Limited (429)

```json
{
  "error": "Too many requests, please try again later."
}
```

---

## Rate Limits

- Default: 100 requests per minute per IP
- Uploads: 10 uploads per minute per user

---

## Webhooks (Coming Soon)

Configure webhooks to receive notifications when:
- New capture uploaded
- Verification complete
- Account events

