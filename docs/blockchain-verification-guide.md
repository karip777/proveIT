# ProveIT Verification Guide

## Overview

ProveIT uses a multi-layered verification system to prove that photos are authentic and untampered:

1. **SHA-256 Hashing** — A unique cryptographic fingerprint of every photo (exact match)
2. **Perceptual Hashing (pHash)** — A visual fingerprint that survives compression, screenshots, and resizing (fuzzy match)
3. **Base L2 Blockchain** — An immutable public record that nobody can alter or delete
4. **C2PA Content Credentials** — Industry-standard provenance metadata embedded in the image
5. **Three-Word Code** — A human-readable lookup code generated server-side from the SHA-256 hash and current word-set version (e.g., "time·new·good")

Together, these allow anyone — journalists, editors, courts, the public — to independently verify that a photo is real, unmodified, and was captured at a specific time, without trusting ProveIT.

---

## Architecture

### Components

| Component | Role |
|---|---|
| **ProveIT iOS App** | Captures the photo, computes SHA-256 hash on-device, signs with device key |
| **ProveIT Backend** | Verifies the device signature, computes pHash, embeds C2PA credentials, registers hash on blockchain |
| **ProveITRegistry Smart Contract** | Solidity contract deployed on Base Sepolia for testing and Base mainnet for production. Stores hashes and metadata permanently |
| **Base L2 Blockchain** | Ethereum Layer 2 network by Coinbase. Public, decentralized, immutable ledger |
| **Basescan** | Public block explorer where anyone can read on-chain data |

### Contract Details

| Field | Value |
|---|---|
| **Network** | Base Sepolia (testnet) |
| **Chain ID** | 84532 |
| **Contract Address** | `0x97943baFE7C2800cE3A57C54ab60bF92d060619f` |
| **Explorer** | https://sepolia.basescan.org/address/0x97943baFE7C2800cE3A57C54ab60bF92d060619f |
| **Deployer Wallet** | `0xFfa16c3819C0a14b61D1e590b67269FCe922Ba6B` |

---

## How It Works: End-to-End Flow

### Step 1: Photo Capture (iOS App)

When a user takes a photo with the ProveIT app:

- The camera captures the raw image
- The app computes the **SHA-256 hash** of the image bytes on-device
- The app signs the hash with the device's cryptographic key (Secure Enclave)
- The signed image, hash, and metadata are uploaded to the ProveIT backend

### Step 2: Server-Side Verification (Backend)

When the backend receives the upload:

1. **Recomputes SHA-256** of the received file to verify integrity
2. **Computes a Perceptual Hash (pHash)** — a 64-bit visual fingerprint using DCT-based analysis. Unlike SHA-256, pHash produces similar values for visually similar images, surviving compression, screenshots, and resizing
3. **Validates the device signature** to confirm the photo came from a real device
4. **Embeds C2PA Content Credentials** into the image (a separate industry-standard provenance layer)
5. **Stores the original file** alongside the C2PA-signed version (so the original can be downloaded for hash verification)
6. **Saves the capture record** in the database with status `blockchainStatus: PENDING`

### Step 3: Blockchain Registration (Batch Worker)

A background batch worker runs every 60 seconds:

1. Queries the database for captures with `blockchainStatus: PENDING`
2. Collects up to 10 captures per batch
3. Marks them as `SUBMITTED`
4. Calls the `registerCaptureBatch()` function on the smart contract, sending:
   - **SHA-256 content hash** (bytes32)
   - **C2PA manifest hash** (bytes32, if available)
   - **Capture timestamp** (uint64, unix seconds)
   - **Verification status** (bool)
   - **Capture ID** (string, UUID)
   - **Device platform** (string, "ios")
5. Waits for transaction confirmation (1 block)
6. Updates the database with `blockchainStatus: CONFIRMED`, the transaction hash, and block number

### Step 4: Permanent On-Chain Record

Once confirmed, the smart contract stores an immutable record:

```
CaptureRecord {
    contentHash:      0xbba14660...    // SHA-256 of the original photo
    c2paManifestHash: 0xd8630f52...    // C2PA manifest hash (if available)
    submitter:        0xFfa16c38...    // ProveIT's wallet address
    capturedAt:       1773753769       // When the photo was taken (unix timestamp)
    registeredAt:     1773754480       // When it was written to the blockchain
    verified:         true             // ProveIT's verification passed
    captureId:        "967bd45d-..."   // The capture's UUID
    devicePlatform:   "ios"            // Device type
}
```

This record **cannot be modified or deleted** by anyone — not even ProveIT.

---

## How to Verify a Photo

### Level 1: File Integrity (SHA-256 Hash Match)

**What it proves:** The downloaded file is bit-for-bit identical to what was originally captured. No cropping, editing, filtering, or AI manipulation has occurred.

**Tools needed:** A terminal (macOS, Linux, or Windows)

**Steps:**

1. Go to the ProveIT verification page (e.g., `https://proveit-app.com/verify/{capture-id}`)
2. Note the **SHA-256** hash displayed on the page
3. Click **"Download Original Photo"** to download the file
4. Open a terminal and run:

   **macOS / Linux:**
   ```bash
   shasum -a 256 ~/Downloads/ProveIT-word-code.jpg
   ```

   **Windows (PowerShell):**
   ```powershell
   Get-FileHash .\ProveIT-word-code.jpg -Algorithm SHA256
   ```

5. Compare the output hash to the one on the website

**If they match:** The file is authentic and unmodified.
**If they don't match:** The file has been tampered with.

---

### Level 2: Blockchain Existence Check

**What it proves:** The photo's hash was registered on a public, immutable blockchain at a specific time. This is a permanent record that ProveIT cannot alter after the fact.

**Tools needed:** A web browser

**Steps:**

1. Go to the ProveIT contract on Basescan:
   https://sepolia.basescan.org/address/0x97943baFE7C2800cE3A57C54ab60bF92d060619f
2. Click the **"Contract"** tab, then **"Read Contract"**
3. Find the function **`isRegistered`**
4. In the `contentHash` field, enter the SHA-256 hash with a `0x` prefix:
   ```
   0xbba146601ff759b3e4ba9253ce503423d21b705fe86f06825381fd7ce8cfef16
   ```
5. Click **"Query"**

**Expected result:**
```
exists:   true
verified: true
```

This confirms the photo's hash exists on the blockchain and passed ProveIT's verification. No trust in ProveIT is required — you are reading directly from the public blockchain.

> **Note:** The "Read Contract" tab is only visible after the contract source code has been verified on Basescan. Until then, you can still verify programmatically (see Level 3 Advanced).

---

### Level 3: Full On-Chain Record

**What it proves:** Complete provenance — who submitted it, when it was captured, when it was registered, what device was used, and the verification status.

**Tools needed:** A web browser

**Steps:**

1. On the same Basescan "Read Contract" page, find the function **`getRecord`**
2. Enter the same `0x`-prefixed SHA-256 hash
3. Click **"Query"**

**Expected result:**
```
c2paManifestHash: 0xd8630f5278356c2cc6267e75bfbab4a51e0d4f71d23abaab3e1ddd6d6d7f81e5
submitter:        0xFfa16c3819C0a14b61D1e590b67269FCe922Ba6B
capturedAt:       1773753769  (= March 17, 2026 1:22 PM UTC)
registeredAt:     1773754480  (= March 17, 2026 1:34 PM UTC)
verified:         true
captureId:        967bd45d-3bb9-4455-8219-67c11a99e131
devicePlatform:   ios
```

You can also use **`verifyCapture`** for a single-call verification:

1. Find the function **`verifyCapture`**
2. Enter:
   - `contentHash`: `0xbba146601ff759b3e4ba9253ce503423d21b705fe86f06825381fd7ce8cfef16` (the SHA-256 with 0x prefix)
   - `expectedCaptureId`: `967bd45d-3bb9-4455-8219-67c11a99e131`
   - `maxAge`: `0` (no age limit)
3. Click **"Query"**

**Expected result:**
```
valid:  true
reason: (empty — verification passed)
```

---

### Level 3 Advanced: Programmatic Verification

For developers or automated systems, you can verify directly using ethers.js or any Ethereum library:

```javascript
import { ethers } from 'ethers';

const provider = new ethers.JsonRpcProvider('https://sepolia.base.org');
const contract = new ethers.Contract(
  '0x97943baFE7C2800cE3A57C54ab60bF92d060619f',
  [
    'function isRegistered(bytes32) view returns (bool exists, bool verified)',
    'function getRecord(bytes32) view returns (bytes32, address, uint64, uint64, bool, string, string)',
    'function verifyCapture(bytes32, string, uint256) view returns (bool valid, string reason)',
  ],
  provider
);

const hash = '0xbba146601ff759b3e4ba9253ce503423d21b705fe86f06825381fd7ce8cfef16';

// Level 2: Existence check
const [exists, verified] = await contract.isRegistered(hash);
console.log(`Exists: ${exists}, Verified: ${verified}`);

// Level 3: Full record
const record = await contract.getRecord(hash);
console.log(`Capture ID: ${record[5]}, Device: ${record[6]}`);

// Level 3: Single-call verification
const [valid, reason] = await contract.verifyCapture(
  hash, '967bd45d-3bb9-4455-8219-67c11a99e131', 0
);
console.log(`Valid: ${valid}, Reason: ${reason || 'passed'}`);
```

No API key, no account, no authentication required. The blockchain is public.

---

## Reverse Image Lookup (pHash)

### What It Is

Perceptual hashing (pHash) computes a compact 64-bit visual fingerprint of an image. Unlike SHA-256 (which changes completely if a single pixel is altered), pHash produces *similar* values for *visually similar* images.

This means you can find a ProveIT-verified original even if the image has been:
- Compressed (e.g., saved as lower-quality JPEG)
- Resized or cropped
- Screenshotted from social media
- Slightly color-adjusted

### How It Works

1. The image is resized to 32×32 grayscale (normalizes resolution)
2. A 2D Discrete Cosine Transform (DCT) extracts dominant visual frequencies
3. The top-left 8×8 block (lowest frequencies = overall structure) is thresholded against the median
4. The result is a 64-bit hash encoded as a 16-character hex string

### Comparing Images

Two pHash values are compared using **Hamming distance** — the number of bits that differ:

| Distance | Meaning |
|---|---|
| 0 | Identical or nearly identical images |
| 1–10 | Visually similar (likely the same photo, different compression/size) |
| 11–20 | Some visual similarity |
| 21+ | Different images |

ProveIT uses a threshold of **≤10 bits** to consider two images a match.

### API: Search by Image

```bash
curl -X POST https://proveit-app.com/api/v1/search/by-image \
  -F "image=@suspicious-photo.jpg"
```

**Response:**
```json
{
  "query_hash": "a3b1c9d4e7f20815",
  "match_count": 1,
  "threshold": 10,
  "matches": [
    {
      "id": "db2b494c-ec84-4aa5-96ba-e653c8bbb49b",
      "distance": 2,
      "word_code": "time·new·good",
      "word_code_version": 1,
      "file_hash": "a43f150afb87e052...",
      "captured_at": "2026-03-14T16:03:00.000Z",
      "verified": true,
      "verification_url": "https://proveit-app.com/verify/db2b494c-..."
    }
  ]
}
```

Upload any image to find matching verified captures, even if the uploaded copy has been compressed or resized.

### Privacy Note

pHash encodes visual structure and is partially reversible (a blurry approximation of the image could be reconstructed). For this reason, pHash is **not computed or stored** for private/password-protected captures in future subscription tiers.

---

## What's Stored On-Chain vs Off-Chain

| Data | Stored On-Chain | Stored Off-Chain (ProveIT DB) |
|---|---|---|
| SHA-256 hash | Yes | Yes |
| Perceptual hash (pHash) | No | Yes |
| C2PA manifest hash | Yes | Yes |
| Capture timestamp | Yes | Yes |
| Registration timestamp | Yes | Yes |
| Verification status | Yes | Yes |
| Capture ID (UUID) | Yes | Yes |
| Device platform | Yes | Yes |
| Submitter wallet address | Yes | No |
| Three-word code | No | Yes (server-generated from SHA-256) |
| **The actual photo** | **No** | **Yes (Supabase Storage)** |
| User identity | No | Yes |
| GPS location | No | Yes |
| File size | No | Yes |

The photo itself is never stored on the blockchain — only its cryptographic fingerprint. This keeps gas costs low while still providing full verification capability. The pHash is stored off-chain only, as a lookup mechanism — not a cryptographic proof.

---

## Trust Model

| Verification Level | What You Trust | Use Case |
|---|---|---|
| **No verification** | You trust whoever sent you the photo | — |
| **Reverse lookup (pHash)** | You trust ProveIT's database (fuzzy visual match) | "Is there a verified version of this image?" |
| **Level 1 (SHA-256)** | You trust math (SHA-256 is a one-way function — if the hash matches, the file is identical) | "Is this the exact unmodified original?" |
| **Level 2 (Blockchain exists)** | You trust math + a public decentralized ledger that no single entity controls | "Was this hash permanently recorded on a public blockchain?" |
| **Level 3 (Full record)** | Same as Level 2, plus you can verify the exact capture time, device, and verification status | "When was this captured, and on what device?" |

A journalist can state: *"I independently verified this photo's SHA-256 hash matches the hash registered on the Base blockchain at block 38,993,096, timestamped March 17, 2026 at 1:34 PM UTC. The transaction is publicly auditable at [sepolia.basescan.org/tx/0xb04aa8c4...](https://sepolia.basescan.org/tx/0xb04aa8c452aa7e31761a81ffb2a5f2a320a56ce6e67199fe076fc8b4fe0608bc)."*

---

## Smart Contract Functions Reference

### Write Functions (Authorized Only)

| Function | Description |
|---|---|
| `registerCapture(...)` | Register a single capture on-chain |
| `registerCaptureBatch(...)` | Register up to 50 captures in one transaction |
| `updateVerification(hash, bool)` | Update a capture's verification status |

### Read Functions (Anyone Can Call)

| Function | Input | Returns |
|---|---|---|
| `isRegistered(contentHash)` | SHA-256 hash (bytes32) | `exists`, `verified` |
| `getRecord(contentHash)` | SHA-256 hash (bytes32) | Full record (hash, submitter, timestamps, captureId, device, verified) |
| `getRecordByCaptureId(captureId)` | Capture UUID (string) | Full record |
| `verifyCapture(hash, captureId, maxAge)` | Hash + expected ID + max age | `valid`, `reason` |
| `getTotalRecords()` | None | Total registered captures |
| `getVerifiedRecords()` | None | Total verified captures |
| `getHashAtIndex(index)` | Numeric index | Content hash at that position |

### Admin Functions (Owner Only)

| Function | Description |
|---|---|
| `authorizeSubmitter(address)` | Allow an address to submit records |
| `revokeSubmitter(address)` | Revoke submission rights |
| `transferOwnership(address)` | Transfer contract ownership |

---

## Batch Processing Configuration

| Setting | Value | Description |
|---|---|---|
| `BLOCKCHAIN_BATCH_ENABLED` | `true` | Use batch mode (vs immediate per-capture) |
| `BLOCKCHAIN_BATCH_SIZE` | `10` | Max captures per batch transaction |
| `BLOCKCHAIN_BATCH_INTERVAL_MS` | `60000` | Worker polls every 60 seconds |

### Capture Lifecycle States

```
DISABLED → (blockchain not enabled for this capture)
PENDING  → SUBMITTED → CONFIRMED
                     → FAILED
```

---

## Network Information

### Base Sepolia (Testing)

| Field | Value |
|---|---|
| Chain ID | 84532 |
| RPC URL | https://sepolia.base.org |
| Block Explorer | https://sepolia.basescan.org |
| Currency | ETH (testnet, no real value) |

### Base Mainnet (Production)

| Field | Value |
|---|---|
| Chain ID | 8453 |
| RPC URL | Use a production provider endpoint, for example Alchemy Base mainnet |
| Block Explorer | https://basescan.org |
| Currency | ETH (real value, very low transaction fees on L2) |

Migrating from Sepolia to Mainnet requires:
1. Deploying the same contract to Base Mainnet
2. Funding the wallet with real ETH (Base L2 fees are typically $0.001–$0.01 per transaction)
3. Authorizing the production backend submitter wallet on the mainnet contract
4. Updating `BLOCKCHAIN_NETWORK`, `BLOCKCHAIN_RPC_URL`, `BLOCKCHAIN_PRIVATE_KEY`, and `BLOCKCHAIN_CONTRACT_ADDRESS` in production secrets
5. Enabling batch mode in production with `BLOCKCHAIN_BATCH_ENABLED=true`
