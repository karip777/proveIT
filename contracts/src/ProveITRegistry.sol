// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title ProveITRegistry
 * @dev On-chain registry for verified content captures on Base L2
 * 
 * This contract provides immutable proof-of-existence for media captures
 * verified by the ProveIT system. It stores cryptographic hashes and 
 * metadata that can be independently verified by any third party.
 */
contract ProveITRegistry {
    // ==================== Structs ====================
    
    struct CaptureRecord {
        bytes32 contentHash;      // SHA-256 hash of the original image
        bytes32 c2paManifestHash; // Hash of the C2PA manifest (if available)
        address submitter;        // Address that submitted the record
        uint64 capturedAt;        // Unix timestamp of capture
        uint64 registeredAt;      // Unix timestamp of blockchain registration
        bool verified;            // Whether ProveIT verification passed
        string captureId;         // External capture ID (UUID)
        string devicePlatform;    // 'ios' or 'android'
    }
    
    struct BatchSubmission {
        bytes32 contentHash;
        bytes32 c2paManifestHash;
        uint64 capturedAt;
        bool verified;
        string captureId;
        string devicePlatform;
    }
    
    // ==================== State ====================
    
    // Mapping from content hash to capture record
    mapping(bytes32 => CaptureRecord) public records;
    
    // Mapping from captureId to content hash (for lookups)
    mapping(string => bytes32) public captureIdToHash;
    
    // Indexed mapping for enumeration (replaces unbounded array)
    mapping(uint256 => bytes32) public hashByIndex;
    
    // Authorized submitters (ProveIT backend addresses)
    mapping(address => bool) public authorizedSubmitters;
    
    // Contract owner
    address public owner;
    
    // Stats
    uint256 public totalRecords;
    uint256 public verifiedRecords;
    
    // ==================== Events ====================
    
    event CaptureRegistered(
        bytes32 indexed contentHash,
        string captureId,
        address indexed submitter,
        uint64 capturedAt,
        uint64 registeredAt,
        bool verified
    );
    
    event CaptureVerificationUpdated(
        bytes32 indexed contentHash,
        bool verified
    );
    
    event SubmitterAuthorized(address indexed submitter);
    event SubmitterRevoked(address indexed submitter);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    
    // ==================== Modifiers ====================
    
    modifier onlyOwner() {
        require(msg.sender == owner, "ProveIT: caller is not owner");
        _;
    }
    
    modifier onlyAuthorized() {
        require(
            authorizedSubmitters[msg.sender] || msg.sender == owner,
            "ProveIT: caller is not authorized"
        );
        _;
    }
    
    // ==================== Constructor ====================
    
    constructor() {
        owner = msg.sender;
        authorizedSubmitters[msg.sender] = true;
        emit SubmitterAuthorized(msg.sender);
    }
    
    // ==================== Admin Functions ====================
    
    /**
     * @notice Transfer contract ownership
     * @param newOwner New owner address
     */
    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ProveIT: new owner is zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
    
    /**
     * @notice Authorize a new submitter address
     * @param submitter Address to authorize
     */
    function authorizeSubmitter(address submitter) external onlyOwner {
        require(submitter != address(0), "ProveIT: zero address");
        authorizedSubmitters[submitter] = true;
        emit SubmitterAuthorized(submitter);
    }
    
    /**
     * @notice Revoke a submitter's authorization
     * @param submitter Address to revoke
     */
    function revokeSubmitter(address submitter) external onlyOwner {
        authorizedSubmitters[submitter] = false;
        emit SubmitterRevoked(submitter);
    }
    
    // ==================== Core Functions ====================
    
    /**
     * @notice Register a single capture on-chain
     * @param contentHash SHA-256 hash of the image content
     * @param c2paManifestHash Hash of the C2PA manifest
     * @param capturedAt Unix timestamp when the image was captured
     * @param verified Whether ProveIT verification passed
     * @param captureId External capture ID
     * @param devicePlatform Device platform ('ios' or 'android')
     */
    function registerCapture(
        bytes32 contentHash,
        bytes32 c2paManifestHash,
        uint64 capturedAt,
        bool verified,
        string calldata captureId,
        string calldata devicePlatform
    ) external onlyAuthorized {
        require(contentHash != bytes32(0), "ProveIT: empty content hash");
        require(bytes(captureId).length > 0, "ProveIT: empty capture ID");
        require(records[contentHash].registeredAt == 0, "ProveIT: already registered");
        require(captureIdToHash[captureId] == bytes32(0), "ProveIT: captureId already used");
        
        uint64 registeredAt = uint64(block.timestamp);
        
        records[contentHash] = CaptureRecord({
            contentHash: contentHash,
            c2paManifestHash: c2paManifestHash,
            submitter: msg.sender,
            capturedAt: capturedAt,
            registeredAt: registeredAt,
            verified: verified,
            captureId: captureId,
            devicePlatform: devicePlatform
        });
        
        captureIdToHash[captureId] = contentHash;
        hashByIndex[totalRecords] = contentHash;
        totalRecords++;
        
        if (verified) {
            verifiedRecords++;
        }
        
        emit CaptureRegistered(
            contentHash,
            captureId,
            msg.sender,
            capturedAt,
            registeredAt,
            verified
        );
    }
    
    /**
     * @notice Register multiple captures in a single transaction (gas efficient)
     * @param submissions Array of capture submissions
     */
    function registerCaptureBatch(BatchSubmission[] calldata submissions) external onlyAuthorized {
        require(submissions.length > 0, "ProveIT: empty batch");
        require(submissions.length <= 50, "ProveIT: batch too large");
        
        uint64 registeredAt = uint64(block.timestamp);
        
        for (uint256 i = 0; i < submissions.length; i++) {
            BatchSubmission calldata sub = submissions[i];
            
            require(sub.contentHash != bytes32(0), "ProveIT: empty content hash");
            require(bytes(sub.captureId).length > 0, "ProveIT: empty capture ID");
            
            // Skip if content hash or captureId already registered
            if (records[sub.contentHash].registeredAt != 0 || captureIdToHash[sub.captureId] != bytes32(0)) {
                continue;
            }
            
            records[sub.contentHash] = CaptureRecord({
                contentHash: sub.contentHash,
                c2paManifestHash: sub.c2paManifestHash,
                submitter: msg.sender,
                capturedAt: sub.capturedAt,
                registeredAt: registeredAt,
                verified: sub.verified,
                captureId: sub.captureId,
                devicePlatform: sub.devicePlatform
            });
            
            captureIdToHash[sub.captureId] = sub.contentHash;
            hashByIndex[totalRecords] = sub.contentHash;
            totalRecords++;
            
            if (sub.verified) {
                verifiedRecords++;
            }
            
            emit CaptureRegistered(
                sub.contentHash,
                sub.captureId,
                msg.sender,
                sub.capturedAt,
                registeredAt,
                sub.verified
            );
        }
    }
    
    /**
     * @notice Update verification status of a capture
     * @param contentHash Hash of the capture to update
     * @param verified New verification status
     */
    function updateVerification(bytes32 contentHash, bool verified) external onlyAuthorized {
        require(records[contentHash].registeredAt != 0, "ProveIT: not registered");
        
        bool wasVerified = records[contentHash].verified;
        records[contentHash].verified = verified;
        
        // Update stats
        if (verified && !wasVerified) {
            verifiedRecords++;
        } else if (!verified && wasVerified) {
            verifiedRecords--;
        }
        
        emit CaptureVerificationUpdated(contentHash, verified);
    }
    
    // ==================== View Functions ====================
    
    /**
     * @notice Check if a content hash is registered
     * @param contentHash Hash to check
     * @return exists Whether the hash exists
     * @return verified Whether the capture is verified
     */
    function isRegistered(bytes32 contentHash) external view returns (bool exists, bool verified) {
        CaptureRecord storage record = records[contentHash];
        exists = record.registeredAt != 0;
        verified = record.verified;
    }
    
    /**
     * @notice Get full record for a content hash
     * @param contentHash Hash to look up
     */
    function getRecord(bytes32 contentHash) external view returns (
        bytes32 c2paManifestHash,
        address submitter,
        uint64 capturedAt,
        uint64 registeredAt,
        bool verified,
        string memory captureId,
        string memory devicePlatform
    ) {
        CaptureRecord storage record = records[contentHash];
        require(record.registeredAt != 0, "ProveIT: not registered");
        
        return (
            record.c2paManifestHash,
            record.submitter,
            record.capturedAt,
            record.registeredAt,
            record.verified,
            record.captureId,
            record.devicePlatform
        );
    }
    
    /**
     * @notice Get record by capture ID
     * @param captureId External capture ID
     */
    function getRecordByCaptureId(string calldata captureId) external view returns (
        bytes32 contentHash,
        bytes32 c2paManifestHash,
        address submitter,
        uint64 capturedAt,
        uint64 registeredAt,
        bool verified,
        string memory devicePlatform
    ) {
        bytes32 hash = captureIdToHash[captureId];
        require(hash != bytes32(0), "ProveIT: capture ID not found");
        
        CaptureRecord storage record = records[hash];
        return (
            hash,
            record.c2paManifestHash,
            record.submitter,
            record.capturedAt,
            record.registeredAt,
            record.verified,
            record.devicePlatform
        );
    }
    
    /**
     * @notice Verify a content hash exists and matches expected values
     * @param contentHash Hash to verify
     * @param expectedCaptureId Expected capture ID
     * @param maxAge Maximum age in seconds (0 for no limit)
     * @return valid Whether verification passed
     * @return reason Failure reason if invalid
     */
    function verifyCapture(
        bytes32 contentHash,
        string calldata expectedCaptureId,
        uint256 maxAge
    ) external view returns (bool valid, string memory reason) {
        CaptureRecord storage record = records[contentHash];
        
        // Check if registered
        if (record.registeredAt == 0) {
            return (false, "Not registered on blockchain");
        }
        
        // Check ProveIT verification status
        if (!record.verified) {
            return (false, "Failed ProveIT verification");
        }
        
        // Check capture ID matches
        if (keccak256(bytes(record.captureId)) != keccak256(bytes(expectedCaptureId))) {
            return (false, "Capture ID mismatch");
        }
        
        // Check age if specified
        if (maxAge > 0) {
            uint256 age = block.timestamp - record.capturedAt;
            if (age > maxAge) {
                return (false, "Capture too old");
            }
        }
        
        return (true, "");
    }
    
    /**
     * @notice Get total number of registered captures
     */
    function getTotalRecords() external view returns (uint256) {
        return totalRecords;
    }
    
    /**
     * @notice Get number of verified captures
     */
    function getVerifiedRecords() external view returns (uint256) {
        return verifiedRecords;
    }
    
    /**
     * @notice Get hash at index (for enumeration)
     * @param index Zero-based index (must be < totalRecords)
     */
    function getHashAtIndex(uint256 index) external view returns (bytes32) {
        require(index < totalRecords, "ProveIT: index out of bounds");
        return hashByIndex[index];
    }
}

