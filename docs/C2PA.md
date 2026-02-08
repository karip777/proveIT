# C2PA Content Credentials in ProveIT

ProveIT implements **C2PA (Coalition for Content Provenance and Authenticity)** to provide industry-standard content credentials for all captured photos.

---

## What is C2PA?

C2PA is an open technical standard developed by Adobe, Microsoft, Intel, BBC, and others to combat misinformation by providing a way to:

- **Prove origin**: Who created the content and with what device
- **Track history**: What edits or transformations were made
- **Verify authenticity**: Cryptographically verify the content hasn't been tampered with

Learn more at [c2pa.org](https://c2pa.org)

---

## How ProveIT Uses C2PA

### Automatic Credential Generation

When you capture a photo in ProveIT:

```
1. Photo is captured in-app
2. Device signs the capture metadata
3. Server verifies authenticity
4. C2PA manifest is generated with:
   - Creator information
   - Capture timestamp (trusted TSA)
   - Device information
   - GPS location (if enabled)
   - Cryptographic signature
5. Manifest is embedded in the JPEG file
6. Image is stored with provenance data
```

### What's Included in the Manifest

```json
{
  "claimGenerator": "ProveIT/1.0.0",
  "title": "ProveIT Capture abc123",
  "format": "image/jpeg",
  "instanceId": "urn:uuid:abc123...",
  "assertions": [
    {
      "label": "c2pa.actions",
      "data": {
        "actions": [{
          "action": "c2pa.created",
          "when": "2024-01-15T10:30:00Z",
          "softwareAgent": "ProveIT/1.0.0"
        }]
      }
    },
    {
      "label": "stds.schema-org.CreativeWork",
      "data": {
        "@type": "Photograph",
        "author": [{
          "@type": "Person",
          "identifier": "user_123",
          "name": "John Doe"
        }],
        "dateCreated": "2024-01-15T10:30:00Z"
      }
    },
    {
      "label": "stds.exif",
      "data": {
        "exif:DateTimeOriginal": "2024-01-15T10:30:00Z",
        "tiff:Make": "ProveIT",
        "tiff:Model": "iPhone 15 Pro",
        "exif:GPSLatitude": "37,46,29.64",
        "exif:GPSLongitude": "122,25,9.84"
      }
    },
    {
      "label": "proveit.device",
      "data": {
        "deviceId": "device_abc",
        "platform": "ios",
        "appVersion": "1.0.0",
        "capturedInApp": true
      }
    }
  ],
  "signatureInfo": {
    "issuer": "CN=ProveIT Signing CA",
    "time": "2024-01-15T10:30:05Z"
  }
}
```

---

## API Endpoints

### Upload with C2PA (Default)

```http
POST /api/v1/captures
Content-Type: multipart/form-data

image: <file>
metadata: {"capture_id": "...", "timestamp": ..., ...}
signature: "..."
enable_c2pa: true  # Optional, defaults to true
```

**Response includes C2PA data:**
```json
{
  "capture": { ... },
  "verification_result": { ... },
  "c2pa": {
    "enabled": true,
    "manifest_hash": "sha256...",
    "claim_generator": "ProveIT/1.0.0",
    "timestamp": "2024-01-15T10:30:05Z",
    "cert_issuer": "CN=ProveIT Signing CA"
  }
}
```

### Verify C2PA Credentials

```http
POST /api/v1/captures/verify-c2pa
Content-Type: multipart/form-data

image: <file with C2PA manifest>
```

**Response:**
```json
{
  "is_valid": true,
  "manifest": {
    "claimGenerator": "ProveIT/1.0.0",
    "assertions": [...],
    "signatureInfo": {
      "issuer": "CN=ProveIT Signing CA",
      "time": "2024-01-15T10:30:05Z"
    }
  },
  "errors": [],
  "warnings": [],
  "trust_chain": {
    "issuer": "CN=ProveIT Signing CA",
    "valid_from": "2024-01-01T00:00:00Z",
    "valid_to": "2025-01-01T00:00:00Z",
    "is_trusted": true
  }
}
```

### Get Capture's C2PA Manifest

```http
GET /api/v1/captures/:id/c2pa-manifest
Authorization: Bearer <token>
```

### Verify Specific Capture

```http
GET /api/v1/captures/:id/verify-c2pa
Authorization: Bearer <token>
```

---

## Trusted Timestamps (RFC 3161)

ProveIT uses **Timestamp Authority (TSA)** services to provide trusted timestamps that prove when content was created.

### How It Works

```
1. C2PA manifest is generated
2. Hash of manifest sent to TSA
3. TSA returns signed timestamp token
4. Timestamp embedded in capture record
```

### Supported TSA Providers

| Provider | URL | Notes |
|----------|-----|-------|
| FreeTSA | freetsa.org | Default, free |
| DigiCert | timestamp.digicert.com | Enterprise |
| Sectigo | timestamp.sectigo.com | Enterprise |

### Configuration

```env
TSA_URL=https://freetsa.org/tsr
TSA_TIMEOUT=10000
```

---

## Certificate Management

### Development (Self-Signed)

ProveIT automatically generates self-signed certificates for development:

```
⚠️ C2PA credentials not found, generating self-signed certificate for development
```

These are **NOT trusted** by external verifiers but work for testing.

### Production

For production, you need proper X.509 certificates:

1. **Get a Code Signing Certificate** from a CA (DigiCert, Sectigo, etc.)
2. **Configure paths:**

```env
C2PA_CERTIFICATE_PATH=/path/to/certificate.pem
C2PA_PRIVATE_KEY_PATH=/path/to/private-key.pem
C2PA_CERTIFICATE_CHAIN_PATH=/path/to/chain.pem
```

3. **Join the C2PA Trust List** (optional, for full interoperability)

### Certificate Requirements

- **Algorithm**: ECDSA P-256 or RSA 2048+
- **Key Usage**: Digital Signature
- **Extended Key Usage**: Code Signing (1.3.6.1.5.5.7.3.3)

---

## Verification with External Tools

ProveIT C2PA credentials can be verified with:

### Adobe Content Authenticity Initiative

1. Go to [contentauthenticity.org/verify](https://contentauthenticity.org/verify)
2. Upload your ProveIT capture
3. View the full provenance chain

### Adobe Photoshop / Lightroom

1. Open the image
2. Go to Window > Content Credentials
3. View capture details and authenticity

### C2PA Tool (CLI)

```bash
# Install
npm install -g c2patool

# Verify
c2patool verify capture.jpg

# View manifest
c2patool manifest capture.jpg
```

---

## Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                     ProveIT C2PA Flow                           │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌─────────────┐                                               │
│  │   Mobile    │                                               │
│  │    App      │                                               │
│  │             │                                               │
│  │  1. Capture │                                               │
│  │  2. Sign    │                                               │
│  └──────┬──────┘                                               │
│         │                                                       │
│         │ Upload (image + metadata + signature)                │
│         ▼                                                       │
│  ┌─────────────────────────────────────────────┐               │
│  │              ProveIT Backend                 │               │
│  │                                              │               │
│  │  3. Verify device signature                  │               │
│  │  4. Generate C2PA manifest                   │               │
│  │  5. Get trusted timestamp ──────────────────┼──► TSA        │
│  │  6. Sign manifest with CA cert              │               │
│  │  7. Embed manifest in JPEG                  │               │
│  │  8. Upload to storage                       │               │
│  └─────────────────────────────────────────────┘               │
│         │                                                       │
│         │ Store                                                 │
│         ▼                                                       │
│  ┌─────────────┐                                               │
│  │   Storage   │  Image with embedded C2PA manifest            │
│  │   (S3/R2)   │                                               │
│  └─────────────┘                                               │
│         │                                                       │
│         │ Download / Share                                      │
│         ▼                                                       │
│  ┌─────────────────────────────────────────────┐               │
│  │         External Verifiers                   │               │
│  │                                              │               │
│  │  • Adobe CAI                                 │               │
│  │  • Microsoft                                 │               │
│  │  • c2patool                                  │               │
│  │  • Any C2PA-compliant app                   │               │
│  └─────────────────────────────────────────────┘               │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

---

## Compliance & Standards

ProveIT's C2PA implementation follows:

| Standard | Status |
|----------|--------|
| C2PA Specification 1.3 | ✅ Implemented |
| JUMBF (ISO/IEC 19566-5) | ✅ Simplified |
| RFC 3161 (Timestamps) | ✅ Implemented |
| X.509 Certificates | ✅ Supported |
| EXIF Metadata | ✅ Included |
| Schema.org CreativeWork | ✅ Included |

---

## Limitations

### Current Implementation

1. **Simplified JUMBF**: Uses a custom embedding format instead of full JUMBF
2. **Self-signed certs in dev**: Not trusted by external verifiers
3. **No edit tracking**: Only captures "created" action, not edits
4. **No ingredient support**: Doesn't track if image is derived from others

### Roadmap

- [ ] Full JUMBF compliance
- [ ] Certificate Authority integration
- [ ] Edit history tracking
- [ ] Ingredient/derivative support
- [ ] Hardware attestation binding

---

## Configuration Reference

```env
# Enable/disable C2PA (default: true)
C2PA_ENABLED=true

# Signing certificate (production)
C2PA_CERTIFICATE_PATH=/etc/proveit/certs/signing.pem
C2PA_PRIVATE_KEY_PATH=/etc/proveit/certs/signing-key.pem
C2PA_CERTIFICATE_CHAIN_PATH=/etc/proveit/certs/chain.pem

# Claim generator string
C2PA_CLAIM_GENERATOR=ProveIT

# Timestamp Authority
TSA_URL=https://freetsa.org/tsr
TSA_TIMEOUT=10000
```

---

## Resources

- [C2PA Specification](https://c2pa.org/specifications/specifications/1.3/specs/C2PA_Specification.html)
- [Content Authenticity Initiative](https://contentauthenticity.org/)
- [c2pa-node Library](https://github.com/contentauth/c2pa-node)
- [RFC 3161 - Time-Stamp Protocol](https://datatracker.ietf.org/doc/html/rfc3161)

