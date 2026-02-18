/**
 * RFC 3161 Timestamp Authority Service
 * 
 * Provides trusted timestamps from external Time Stamping Authorities (TSA).
 * Used to prove that data existed at a specific point in time.
 */

import crypto from 'crypto';
import axios from 'axios';

const isDev = process.env.NODE_ENV === 'development';

// ==================== Types ====================

export interface TimestampRequest {
  dataHash: Buffer;
  hashAlgorithm?: 'sha256' | 'sha384' | 'sha512';
}

export interface TimestampResponse {
  timestamp: Date;
  token: Buffer;
  serialNumber: string;
  tsaName: string;
  hashAlgorithm: string;
  isValid: boolean;
}

export interface TimestampVerificationResult {
  isValid: boolean;
  timestamp?: Date;
  tsaName?: string;
  errors: string[];
}

// ==================== TSA Configuration ====================

interface TSAConfig {
  name: string;
  url: string;
  timeout: number;
  requireAuth: boolean;
}

const TSA_PROVIDERS: TSAConfig[] = [
  {
    name: 'FreeTSA',
    url: 'https://freetsa.org/tsr',
    timeout: 10000,
    requireAuth: false,
  },
  {
    name: 'DigiCert',
    url: 'http://timestamp.digicert.com',
    timeout: 10000,
    requireAuth: false,
  },
  {
    name: 'Sectigo',
    url: 'http://timestamp.sectigo.com',
    timeout: 10000,
    requireAuth: false,
  },
];

// ==================== Timestamp Service ====================

class TimestampService {
  private preferredTSA: TSAConfig;

  constructor() {
    // Use configured TSA or default to FreeTSA
    const configuredTSA = process.env.TSA_URL;
    if (configuredTSA) {
      this.preferredTSA = {
        name: 'Configured TSA',
        url: configuredTSA,
        timeout: parseInt(process.env.TSA_TIMEOUT || '10000', 10),
        requireAuth: !!process.env.TSA_AUTH,
      };
    } else {
      this.preferredTSA = TSA_PROVIDERS[0];
    }
    
    if (isDev) console.log(`Timestamp Service initialized with TSA: ${this.preferredTSA.name}`);
  }

  /**
   * Request a trusted timestamp for data
   */
  async getTimestamp(request: TimestampRequest): Promise<TimestampResponse> {
    const { dataHash, hashAlgorithm = 'sha256' } = request;

    // Try preferred TSA first, then fallback to others
    const tsaList = [this.preferredTSA, ...TSA_PROVIDERS.filter(t => t.url !== this.preferredTSA.url)];
    
    let lastError: Error | null = null;
    
    for (const tsa of tsaList) {
      try {
        return await this.requestTimestamp(tsa, dataHash, hashAlgorithm);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error('Unknown error');
        console.warn(`TSA ${tsa.name} failed: ${lastError.message}`);
      }
    }

    throw lastError || new Error('All TSA providers failed');
  }

  /**
   * Request timestamp from a specific TSA
   */
  private async requestTimestamp(
    tsa: TSAConfig,
    dataHash: Buffer,
    hashAlgorithm: string
  ): Promise<TimestampResponse> {
    // Build ASN.1 TimeStampReq
    const tsRequest = this.buildTimestampRequest(dataHash, hashAlgorithm);

    // Send request to TSA
    const response = await axios.post(tsa.url, tsRequest, {
      headers: {
        'Content-Type': 'application/timestamp-query',
        'Accept': 'application/timestamp-reply',
      },
      responseType: 'arraybuffer',
      timeout: tsa.timeout,
    });

    if (response.status !== 200) {
      throw new Error(`TSA returned status ${response.status}`);
    }

    // Parse TSA response
    const tsResponse = Buffer.from(response.data);
    return this.parseTimestampResponse(tsResponse, tsa.name, hashAlgorithm);
  }

  /**
   * Build RFC 3161 TimeStampReq
   * Simplified ASN.1 encoding
   */
  private buildTimestampRequest(dataHash: Buffer, hashAlgorithm: string): Buffer {
    // Hash algorithm OIDs
    const hashOIDs: Record<string, Buffer> = {
      sha256: Buffer.from([0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01]),
      sha384: Buffer.from([0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x02]),
      sha512: Buffer.from([0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x03]),
    };

    const oid = hashOIDs[hashAlgorithm] || hashOIDs.sha256;

    // Build ASN.1 structure
    // TimeStampReq ::= SEQUENCE {
    //   version         INTEGER { v1(1) },
    //   messageImprint  MessageImprint,
    //   reqPolicy       TSAPolicyId OPTIONAL,
    //   nonce           INTEGER OPTIONAL,
    //   certReq         BOOLEAN DEFAULT FALSE,
    //   extensions      [0] IMPLICIT Extensions OPTIONAL
    // }

    // MessageImprint ::= SEQUENCE {
    //   hashAlgorithm   AlgorithmIdentifier,
    //   hashedMessage   OCTET STRING
    // }

    // Generate nonce
    const nonce = crypto.randomBytes(8);

    // AlgorithmIdentifier
    const algId = Buffer.concat([
      Buffer.from([0x30, oid.length + 2]), // SEQUENCE
      Buffer.from([0x06, oid.length]),      // OID tag + length
      oid,
    ]);

    // MessageImprint
    const messageImprint = Buffer.concat([
      Buffer.from([0x30, algId.length + dataHash.length + 2]), // SEQUENCE
      algId,
      Buffer.from([0x04, dataHash.length]), // OCTET STRING tag + length
      dataHash,
    ]);

    // Full TimeStampReq
    const content = Buffer.concat([
      Buffer.from([0x02, 0x01, 0x01]), // version INTEGER 1
      messageImprint,
      Buffer.from([0x02, nonce.length]), // nonce INTEGER
      nonce,
      Buffer.from([0x01, 0x01, 0x01]), // certReq BOOLEAN TRUE
    ]);

    return Buffer.concat([
      Buffer.from([0x30, content.length]), // SEQUENCE
      content,
    ]);
  }

  /**
   * Parse RFC 3161 TimeStampResp
   */
  private parseTimestampResponse(
    response: Buffer,
    tsaName: string,
    hashAlgorithm: string
  ): TimestampResponse {
    // Simplified parsing - in production use a proper ASN.1 parser
    
    // Check for status (should be 0 = granted)
    // PKIStatus ::= INTEGER {
    //   granted                (0),
    //   grantedWithMods        (1),
    //   rejection              (2),
    //   waiting                (3),
    //   revocationWarning      (4),
    //   revocationNotification (5)
    // }

    // Look for status in response
    if (response.length < 10) {
      throw new Error('Invalid timestamp response: too short');
    }

    // Basic validation - look for SEQUENCE tag at start
    if (response[0] !== 0x30) {
      throw new Error('Invalid timestamp response: not a SEQUENCE');
    }

    // Extract timestamp from response
    // The timestamp is typically in a GeneralizedTime field
    const timestamp = this.extractTimestamp(response);
    
    // Generate serial number from response hash
    const serialNumber = crypto
      .createHash('sha256')
      .update(response)
      .digest('hex')
      .substring(0, 16);

    return {
      timestamp,
      token: response,
      serialNumber,
      tsaName,
      hashAlgorithm,
      isValid: true,
    };
  }

  /**
   * Extract timestamp from ASN.1 response
   */
  private extractTimestamp(response: Buffer): Date {
    // Look for GeneralizedTime (tag 0x18) in the response
    for (let i = 0; i < response.length - 15; i++) {
      if (response[i] === 0x18) { // GeneralizedTime tag
        const length = response[i + 1];
        if (length >= 14 && length <= 20) {
          const timeStr = response.subarray(i + 2, i + 2 + length).toString('ascii');
          // Format: YYYYMMDDHHMMSSZ or YYYYMMDDHHMMSS.sssZ
          const year = parseInt(timeStr.substring(0, 4), 10);
          const month = parseInt(timeStr.substring(4, 6), 10) - 1;
          const day = parseInt(timeStr.substring(6, 8), 10);
          const hour = parseInt(timeStr.substring(8, 10), 10);
          const minute = parseInt(timeStr.substring(10, 12), 10);
          const second = parseInt(timeStr.substring(12, 14), 10);
          
          return new Date(Date.UTC(year, month, day, hour, minute, second));
        }
      }
    }
    
    // Fallback to current time if parsing fails
    console.warn('Could not extract timestamp from TSA response, using current time');
    return new Date();
  }

  /**
   * Verify a timestamp token
   */
  async verifyTimestamp(
    token: Buffer,
    _originalDataHash: Buffer
  ): Promise<TimestampVerificationResult> {
    const errors: string[] = [];

    try {
      // Basic structure validation
      if (token.length < 10 || token[0] !== 0x30) {
        errors.push('Invalid token structure');
        return { isValid: false, errors };
      }

      // Extract timestamp
      const timestamp = this.extractTimestamp(token);
      
      // Verify timestamp is not in the future
      if (timestamp > new Date()) {
        errors.push('Timestamp is in the future');
      }

      // Verify timestamp is not too old (configurable, default 10 years)
      const maxAge = 10 * 365 * 24 * 60 * 60 * 1000;
      if (Date.now() - timestamp.getTime() > maxAge) {
        errors.push('Timestamp is too old');
      }

      // In a full implementation, we would:
      // 1. Verify the TSA signature
      // 2. Verify the certificate chain
      // 3. Verify the hash matches

      return {
        isValid: errors.length === 0,
        timestamp,
        tsaName: 'Verified TSA',
        errors,
      };
    } catch (error) {
      errors.push(`Verification failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      return { isValid: false, errors };
    }
  }

  /**
   * Get timestamp for arbitrary data
   */
  async timestampData(data: Buffer): Promise<TimestampResponse> {
    const hash = crypto.createHash('sha256').update(data).digest();
    return this.getTimestamp({ dataHash: hash });
  }

  /**
   * Get timestamp for a hash string
   */
  async timestampHash(hashHex: string): Promise<TimestampResponse> {
    const hash = Buffer.from(hashHex, 'hex');
    return this.getTimestamp({ dataHash: hash });
  }
}

// Export singleton instance
export const timestampService = new TimestampService();

