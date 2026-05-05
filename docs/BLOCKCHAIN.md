# ProveIT Blockchain Integration

ProveIT uses **Base L2** (an Ethereum Layer 2 by Coinbase) for immutable on-chain verification of captured media. This provides a decentralized, tamper-proof record that complements the C2PA content credentials system.

## Why Base?

- **Low Gas Costs**: ~$0.001 per transaction, making per-image registration economically viable
- **Fast Finality**: ~2 second block times for quick confirmation
- **EVM Compatible**: Standard Solidity tooling and ethers.js integration
- **Credibility**: Backed by Coinbase, widely adopted
- **Growing Ecosystem**: Strong developer support and tooling

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                         PROVEIT CAPTURE                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐       │
│  │   Device     │───▶│   Backend    │───▶│   Storage    │       │
│  │  Capture     │    │   Verify     │    │   (S3/R2)    │       │
│  └──────────────┘    └──────┬───────┘    └──────────────┘       │
│                             │                                    │
│           ┌─────────────────┴─────────────────┐                 │
│           │                                   │                  │
│           ▼                                   ▼                  │
│  ┌──────────────────┐              ┌──────────────────┐         │
│  │      C2PA        │              │    BLOCKCHAIN    │         │
│  │   (Industry)     │              │   (Base L2)      │         │
│  ├──────────────────┤              ├──────────────────┤         │
│  │ • Manifest embed │              │ • Content hash   │         │
│  │ • JUMBF format   │              │ • C2PA hash link │         │
│  │ • TSA timestamp  │              │ • Immutable log  │         │
│  │ • Cert chain     │              │ • Public verify  │         │
│  └──────────────────┘              └──────────────────┘         │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
```

## Smart Contract: ProveITRegistry

The `ProveITRegistry` contract stores capture records on-chain.

### Deployed Addresses

| Network | Address | Explorer |
|---------|---------|----------|
| Base Sepolia (Testnet) | `TBD` | [View](https://sepolia.basescan.org) |
| Base Mainnet | `TBD` | [View](https://basescan.org) |

### Contract Features

```solidity
struct CaptureRecord {
    bytes32 contentHash;      // SHA-256 of original image
    bytes32 c2paManifestHash; // Links to C2PA manifest
    address submitter;        // Backend address
    uint64 capturedAt;        // Capture timestamp
    uint64 registeredAt;      // On-chain timestamp
    bool verified;            // ProveIT verification status
    string captureId;         // External UUID
    string devicePlatform;    // ios/android
}
```

### Key Functions

| Function | Description |
|----------|-------------|
| `registerCapture()` | Register a single capture |
| `registerCaptureBatch()` | Register up to 50 captures (gas efficient) |
| `isRegistered()` | Check if content hash exists |
| `verifyCapture()` | Full verification with ID matching |
| `getRecord()` | Get full capture record |

## Configuration

### Environment Variables

Add to your `.env` file:

```bash
# Blockchain Configuration
BLOCKCHAIN_ENABLED=true
BLOCKCHAIN_NETWORK=base-sepolia          # or 'base-mainnet' for production
BLOCKCHAIN_RPC_URL=https://sepolia.base.org
BLOCKCHAIN_PRIVATE_KEY=your_private_key  # Backend signing wallet
BLOCKCHAIN_CONTRACT_ADDRESS=0x...        # Deployed contract address

# Optional: Batch registration (for high-volume)
BLOCKCHAIN_BATCH_ENABLED=false
BLOCKCHAIN_BATCH_SIZE=10
BLOCKCHAIN_BATCH_INTERVAL_MS=60000
```

### Network Configuration

| Network | Chain ID | RPC URL |
|---------|----------|---------|
| Base Sepolia | 84532 | `https://sepolia.base.org` |
| Base Mainnet | 8453 | `https://mainnet.base.org` |

## API Endpoints

### Upload with Blockchain Registration

```bash
POST /api/captures
Content-Type: multipart/form-data

# Form fields:
# - image: File
# - metadata: JSON string
# - signature: Device signature
# - enable_c2pa: "true" (default)
# - enable_blockchain: "true" (default if blockchain enabled)
```

Response includes blockchain status:

```json
{
  "capture": { ... },
  "blockchain": {
    "enabled": true,
    "status": "pending",
    "network": "base-sepolia",
    "message": "Blockchain registration in progress"
  }
}
```

### Verify Blockchain Record

```bash
GET /api/captures/:id/verify-blockchain
Authorization: Bearer <token>
```

Response:

```json
{
  "verified": true,
  "capture_id": "uuid",
  "blockchain": {
    "enabled": true,
    "status": "confirmed",
    "tx_hash": "0x...",
    "block_number": 12345678,
    "timestamp": "2024-01-15T10:30:00Z",
    "network": "base-sepolia",
    "explorer_url": "https://sepolia.basescan.org/tx/0x...",
    "on_chain_verification": {
      "exists": true,
      "verified": true,
      "registered_at": "2024-01-15T10:30:05Z",
      "submitter": "0x..."
    }
  }
}
```

### Get Blockchain Record Details

```bash
GET /api/captures/:id/blockchain-record
Authorization: Bearer <token>
```

### Get Blockchain Statistics

```bash
GET /api/captures/blockchain/stats
Authorization: Bearer <token>
```

Response:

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
    "chain_id": 84532
  },
  "local": {
    "pending": 5,
    "confirmed": 1200,
    "failed": 3
  }
}
```

### Verify Any Content Hash

```bash
POST /api/captures/verify-blockchain
Content-Type: application/json

{
  "content_hash": "sha256_hash_hex",
  "capture_id": "optional_capture_id",
  "max_age_seconds": 86400
}
```

### Retry Failed Registration

```bash
POST /api/captures/:id/retry-blockchain
Authorization: Bearer <token>
```

## Deployment

### 1. Install Contract Dependencies

```bash
cd contracts
npm install
```

### 2. Configure Environment

Create `contracts/.env` for local deployment commands, or export the same
values from your secret store before running Hardhat:

```bash
BASE_MAINNET_RPC_URL=https://base-mainnet.g.alchemy.com/v2/...
MAINNET_DEPLOYER_PRIVATE_KEY=your_deployer_private_key
MAINNET_DEPLOYER_ADDRESS=0x...
MAINNET_BACKEND_SUBMITTER_ADDRESS=0x...
BASESCAN_API_KEY=your_basescan_api_key  # For verification
```

For Sepolia, use `BASE_SEPOLIA_RPC_URL` and either
`BASE_SEPOLIA_DEPLOYER_PRIVATE_KEY` or `BLOCKCHAIN_PRIVATE_KEY`.

### 3. Check Mainnet Readiness

After funding the deployer and backend submitter wallets on Base mainnet:

```bash
cd contracts
npm run check:base-mainnet
```

This confirms:
- the configured RPC is Base mainnet (`chainId` 8453)
- deployer and backend submitter addresses are valid
- any provided private keys derive the expected addresses
- both wallets have nonzero Base ETH
- if `BLOCKCHAIN_CONTRACT_ADDRESS` is already set, the contract exists and the backend submitter is authorized

### 4. Deploy to Testnet

```bash
# Deploy to Base Sepolia
npm run deploy:base-sepolia

# Verify contract (optional)
npm run verify:base-sepolia <CONTRACT_ADDRESS>
```

### 5. Deploy to Mainnet

```bash
# Deploy to Base mainnet.
# If MAINNET_BACKEND_SUBMITTER_ADDRESS is set, the deploy script authorizes it automatically.
npm run deploy:base-mainnet

# Verify contract on Basescan
npm run verify:base-mainnet <CONTRACT_ADDRESS>
```

### 6. Authorize Backend Wallet

After deployment, authorize your backend wallet to submit records:

```bash
npm run authorize:base-mainnet
```

Or manually:

```bash
npx hardhat console --network base-mainnet

> const registry = await ethers.getContractAt("ProveITRegistry", "CONTRACT_ADDRESS")
> await registry.authorizeSubmitter("BACKEND_WALLET_ADDRESS")
```

### 7. Update Backend Config

For production, store these values in the ECS-backed AWS Secrets Manager
secret, not in source-controlled files:

```bash
BLOCKCHAIN_ENABLED=true
BLOCKCHAIN_NETWORK=base-mainnet
BLOCKCHAIN_RPC_URL=https://base-mainnet.g.alchemy.com/v2/...
BLOCKCHAIN_PRIVATE_KEY=<backend submitter private key>
BLOCKCHAIN_CONTRACT_ADDRESS=<mainnet ProveITRegistry address>
BLOCKCHAIN_BATCH_ENABLED=true
BLOCKCHAIN_BATCH_SIZE=10
BLOCKCHAIN_BATCH_INTERVAL_MS=60000
```

## Gas Costs (Estimated)

| Operation | Gas Used | Cost (ETH) | Cost (USD)* |
|-----------|----------|------------|-------------|
| Deploy Contract | ~2,500,000 | ~0.0025 | ~$5.00 |
| Register Single | ~120,000 | ~0.00012 | ~$0.24 |
| Register Batch (10) | ~400,000 | ~0.0004 | ~$0.80 |
| Register Batch (50) | ~1,500,000 | ~0.0015 | ~$3.00 |

*Assumes $2000/ETH and 1 gwei gas price on Base

## Security Considerations

### Wallet Security

- **Never commit private keys** - Use environment variables
- Use **hardware wallets** for mainnet deployment
- Implement **key rotation** procedures
- Consider **multi-sig** for contract ownership

### Access Control

- Only authorized addresses can register captures
- Contract owner can add/remove submitters
- All state changes emit events for auditing

### Best Practices

1. **Test on Sepolia first** before mainnet deployment
2. **Monitor gas costs** - set up alerts for unusual activity
3. **Back up wallet** - keep secure recovery phrase
4. **Audit contract** before mainnet launch

## Verification Flow

When third parties want to verify a ProveIT capture:

```
1. Get image from user
2. Calculate SHA-256 hash of image
3. Query blockchain:
   - Call verifyCapture(hash, captureId, maxAge)
   - Or call isRegistered(hash) for simple check
4. Verify response:
   - exists: true = hash is registered
   - verified: true = passed ProveIT verification
5. Optional: Check C2PA manifest for additional claims
```

## Troubleshooting

### Transaction Failed

```
Error: execution reverted: ProveIT: already registered
```

The content hash is already on-chain. This is expected for duplicate submissions.

### Wallet Not Authorized

```
Error: execution reverted: ProveIT: caller is not authorized
```

The backend wallet needs to be authorized. Ask the contract owner to call `authorizeSubmitter(address)`.

### Insufficient Gas

```
Error: insufficient funds for gas * price + value
```

Fund the backend wallet with ETH. On Base Sepolia, use the [Base Faucet](https://docs.base.org/tools/faucets).

## Integration with C2PA

ProveIT's dual approach combines:

| Aspect | C2PA | Blockchain |
|--------|------|------------|
| Standard | Industry (Adobe, Microsoft, etc.) | Open/Decentralized |
| Data Location | Embedded in image | On-chain |
| Verification | C2PA tools, browser extensions | Any blockchain node |
| Timestamp | TSA (trusted third-party) | Block timestamp (consensus) |
| Immutability | Cryptographic | Consensus-based |
| Interoperability | CAI ecosystem | Any EVM chain |

Both systems reference the same content hash, creating cross-verification:

```
Image Hash (SHA-256)
    │
    ├── C2PA Manifest
    │   └── Embedded in image
    │   └── c2pa.hash.data assertion
    │
    └── Blockchain Record
        └── CaptureRecord.contentHash
        └── CaptureRecord.c2paManifestHash (links both)
```

## Future Enhancements

- [ ] EAS (Ethereum Attestation Service) integration
- [ ] Cross-chain verification (Optimism, Arbitrum)
- [ ] NFT minting for verified captures
- [ ] DAO governance for trust anchors
- [ ] Zero-knowledge proofs for privacy-preserving verification
