/**
 * C2PA (Coalition for Content Provenance and Authenticity) Service
 * 
 * Implements Content Credentials for verifiable media provenance.
 * https://c2pa.org/specifications/
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config';

// ==================== Types ====================

export interface C2PAAssertion {
  label: string;
  data: Record<string, unknown>;
}

export interface C2PAAction {
  action: string;
  when?: string;
  softwareAgent?: string;
  parameters?: Record<string, unknown>;
}

export interface C2PAManifestData {
  claimGenerator: string;
  title?: string;
  format: string;
  instanceId: string;
  assertions: C2PAAssertion[];
  signature?: string;
  signatureInfo?: {
    issuer: string;
    time: string;
    certificateChain?: string[];
  };
}

export interface C2PASigningOptions {
  imageBuffer: Buffer;
  mimeType: string;
  captureId: string;
  timestamp: Date;
  deviceInfo: {
    deviceId: string;
    deviceName?: string;
    platform: string;
    appVersion: string;
  };
  location?: {
    latitude: number;
    longitude: number;
  };
  userInfo?: {
    id: string;
    displayName?: string;
  };
}

export interface C2PASignedResult {
  signedImageBuffer: Buffer;
  manifestHash: string;
  manifestData: C2PAManifestData;
  timestamp: Date;
}

export interface C2PAVerificationResult {
  isValid: boolean;
  manifestData?: C2PAManifestData;
  errors: string[];
  warnings: string[];
  trustChain?: {
    issuer: string;
    validFrom: Date;
    validTo: Date;
    isTrusted: boolean;
  };
}

// ==================== C2PA Service ====================

class C2PAService {
  private readonly claimGenerator: string;
  private privateKey: crypto.KeyObject | null = null;
  private certificate: string | null = null;
  private certificateChain: string[] = [];

  constructor() {
    this.claimGenerator = `ProveIT/${config.appVersion || '1.0.0'}`;
    this.loadSigningCredentials();
  }

  /**
   * Load or generate signing credentials
   */
  private loadSigningCredentials(): void {
    const certPath = process.env.C2PA_CERTIFICATE_PATH;
    const keyPath = process.env.C2PA_PRIVATE_KEY_PATH;

    if (certPath && keyPath && fs.existsSync(certPath) && fs.existsSync(keyPath)) {
      // Load existing credentials
      this.certificate = fs.readFileSync(certPath, 'utf-8');
      const keyPem = fs.readFileSync(keyPath, 'utf-8');
      this.privateKey = crypto.createPrivateKey(keyPem);
      
      // Load certificate chain if available
      const chainPath = process.env.C2PA_CERTIFICATE_CHAIN_PATH;
      if (chainPath && fs.existsSync(chainPath)) {
        const chainContent = fs.readFileSync(chainPath, 'utf-8');
        this.certificateChain = this.parseCertificateChain(chainContent);
      }
      
      console.log('✅ C2PA signing credentials loaded');
    } else {
      // Generate self-signed credentials for development
      console.log('⚠️ C2PA credentials not found, generating self-signed certificate for development');
      this.generateSelfSignedCredentials();
    }
  }

  /**
   * Generate self-signed credentials for development/testing
   */
  private generateSelfSignedCredentials(): void {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'P-256',
    });

    this.privateKey = privateKey;

    // Create a simple self-signed certificate representation
    // In production, use proper X.509 certificates from a CA
    const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
    const publicKeyHash = crypto.createHash('sha256').update(publicKeyDer).digest('hex');
    
    this.certificate = `-----BEGIN CERTIFICATE-----
PROVEIT-SELF-SIGNED-DEV-CERT
Issuer: CN=ProveIT Development CA
Subject: CN=ProveIT Capture Signer
PublicKeyHash: ${publicKeyHash}
NotBefore: ${new Date().toISOString()}
NotAfter: ${new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString()}
-----END CERTIFICATE-----`;

    this.certificateChain = [this.certificate];
  }

  /**
   * Parse PEM certificate chain
   */
  private parseCertificateChain(pem: string): string[] {
    const certs: string[] = [];
    const regex = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;
    let match;
    while ((match = regex.exec(pem)) !== null) {
      certs.push(match[0]);
    }
    return certs;
  }

  /**
   * Create and sign a C2PA manifest for an image
   */
  async signImage(options: C2PASigningOptions): Promise<C2PASignedResult> {
    const {
      imageBuffer,
      mimeType,
      captureId,
      timestamp,
      deviceInfo,
      location,
      userInfo,
    } = options;

    // Generate unique instance ID
    const instanceId = `urn:uuid:${captureId}`;

    // Build assertions
    const assertions: C2PAAssertion[] = [];

    // 1. Creative Work assertion (who created it)
    assertions.push({
      label: 'stds.schema-org.CreativeWork',
      data: {
        '@context': 'https://schema.org/',
        '@type': 'Photograph',
        author: userInfo ? [{
          '@type': 'Person',
          identifier: userInfo.id,
          name: userInfo.displayName || 'ProveIT User',
        }] : undefined,
        dateCreated: timestamp.toISOString(),
      },
    });

    // 2. Actions assertion (what was done)
    const actions: C2PAAction[] = [
      {
        action: 'c2pa.created',
        when: timestamp.toISOString(),
        softwareAgent: this.claimGenerator,
        parameters: {
          description: 'Photo captured in ProveIT app',
        },
      },
    ];

    assertions.push({
      label: 'c2pa.actions',
      data: { actions },
    });

    // 3. EXIF assertion (technical metadata)
    const exifData: Record<string, unknown> = {
      'exif:DateTimeOriginal': timestamp.toISOString(),
      'tiff:Make': 'ProveIT',
      'tiff:Model': deviceInfo.deviceName || deviceInfo.platform,
      'tiff:Software': this.claimGenerator,
    };

    if (location) {
      exifData['exif:GPSLatitude'] = this.formatGPSCoordinate(location.latitude, true);
      exifData['exif:GPSLongitude'] = this.formatGPSCoordinate(location.longitude, false);
      exifData['exif:GPSLatitudeRef'] = location.latitude >= 0 ? 'N' : 'S';
      exifData['exif:GPSLongitudeRef'] = location.longitude >= 0 ? 'E' : 'W';
    }

    assertions.push({
      label: 'stds.exif',
      data: exifData,
    });

    // 4. Device info assertion (ProveIT specific)
    assertions.push({
      label: 'proveit.device',
      data: {
        deviceId: deviceInfo.deviceId,
        platform: deviceInfo.platform,
        appVersion: deviceInfo.appVersion,
        capturedInApp: true,
        verificationMethod: 'cryptographic-signature',
      },
    });

    // 5. Hash binding assertion
    const imageHash = crypto.createHash('sha256').update(imageBuffer).digest();
    assertions.push({
      label: 'c2pa.hash.data',
      data: {
        exclusions: [],
        alg: 'sha256',
        hash: imageHash.toString('base64'),
        name: 'jumbf manifest',
      },
    });

    // Build manifest
    const manifestData: C2PAManifestData = {
      claimGenerator: this.claimGenerator,
      title: `ProveIT Capture ${captureId}`,
      format: mimeType,
      instanceId,
      assertions,
    };

    // Sign the manifest
    const manifestJson = JSON.stringify(manifestData, null, 2);
    const manifestBuffer = Buffer.from(manifestJson, 'utf-8');
    
    const signature = this.signData(manifestBuffer);
    const signatureTime = new Date();

    manifestData.signature = signature;
    manifestData.signatureInfo = {
      issuer: this.getIssuerName(),
      time: signatureTime.toISOString(),
      certificateChain: this.certificateChain,
    };

    // Create signed image with embedded manifest
    // In a full implementation, this would embed JUMBF data into the image
    // For now, we create a sidecar manifest approach
    const signedImageBuffer = await this.embedManifest(imageBuffer, manifestData, mimeType);

    // Calculate manifest hash
    const manifestHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(manifestData))
      .digest('hex');

    return {
      signedImageBuffer,
      manifestHash,
      manifestData,
      timestamp: signatureTime,
    };
  }

  /**
   * Verify a C2PA signed image
   */
  async verifyImage(imageBuffer: Buffer): Promise<C2PAVerificationResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      // Extract manifest from image
      const manifestData = await this.extractManifest(imageBuffer);
      
      if (!manifestData) {
        return {
          isValid: false,
          errors: ['No C2PA manifest found in image'],
          warnings: [],
        };
      }

      // Verify signature
      if (!manifestData.signature || !manifestData.signatureInfo) {
        errors.push('Missing signature in manifest');
      } else {
        const isSignatureValid = this.verifySignature(manifestData);
        if (!isSignatureValid) {
          errors.push('Invalid signature');
        }
      }

      // Verify hash binding
      const hashAssertion = manifestData.assertions.find(
        (a) => a.label === 'c2pa.hash.data'
      );
      
      if (hashAssertion) {
        const expectedHash = (hashAssertion.data as { hash: string }).hash;
        const imageWithoutManifest = await this.stripManifest(imageBuffer);
        const actualHash = crypto
          .createHash('sha256')
          .update(imageWithoutManifest)
          .digest('base64');
        
        if (expectedHash !== actualHash) {
          errors.push('Image content has been modified');
        }
      } else {
        warnings.push('No hash binding assertion found');
      }

      // Check for required assertions
      const hasActions = manifestData.assertions.some((a) => a.label === 'c2pa.actions');
      if (!hasActions) {
        warnings.push('Missing actions assertion');
      }

      // Verify timestamp
      if (manifestData.signatureInfo?.time) {
        const signTime = new Date(manifestData.signatureInfo.time);
        const now = new Date();
        const ageHours = (now.getTime() - signTime.getTime()) / (1000 * 60 * 60);
        
        if (ageHours > 24 * 365) {
          warnings.push('Signature is more than 1 year old');
        }
      }

      // Build trust chain info
      const trustChain = manifestData.signatureInfo ? {
        issuer: manifestData.signatureInfo.issuer,
        validFrom: new Date(manifestData.signatureInfo.time),
        validTo: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // Placeholder
        isTrusted: this.isTrustedIssuer(manifestData.signatureInfo.issuer),
      } : undefined;

      return {
        isValid: errors.length === 0,
        manifestData,
        errors,
        warnings,
        trustChain,
      };
    } catch (error) {
      return {
        isValid: false,
        errors: [`Verification failed: ${error instanceof Error ? error.message : 'Unknown error'}`],
        warnings: [],
      };
    }
  }

  /**
   * Sign data with private key
   */
  private signData(data: Buffer): string {
    if (!this.privateKey) {
      throw new Error('No private key available for signing');
    }

    const sign = crypto.createSign('SHA256');
    sign.update(data);
    return sign.sign(this.privateKey, 'base64');
  }

  /**
   * Verify manifest signature
   */
  private verifySignature(manifestData: C2PAManifestData): boolean {
    if (!manifestData.signature || !this.privateKey) {
      return false;
    }

    try {
      // Reconstruct the data that was signed (manifest without signature)
      const dataToVerify = { ...manifestData };
      delete dataToVerify.signature;
      delete dataToVerify.signatureInfo;
      
      const dataBuffer = Buffer.from(JSON.stringify(dataToVerify, null, 2), 'utf-8');
      
      // Get public key from private key for verification
      const publicKey = crypto.createPublicKey(this.privateKey);
      
      const verify = crypto.createVerify('SHA256');
      verify.update(dataBuffer);
      
      return verify.verify(publicKey, manifestData.signature, 'base64');
    } catch {
      return false;
    }
  }

  /**
   * Embed manifest into image (simplified JUMBF-like approach)
   * In production, use proper JUMBF embedding per C2PA spec
   */
  private async embedManifest(
    imageBuffer: Buffer,
    manifestData: C2PAManifestData,
    mimeType: string
  ): Promise<Buffer> {
    // For JPEG images, we can embed in APP11 marker
    // For now, we'll append the manifest as a custom segment
    
    const manifestJson = JSON.stringify(manifestData);
    const manifestBuffer = Buffer.from(manifestJson, 'utf-8');
    
    // Create C2PA box header
    const c2paMarker = Buffer.from('C2PA');
    const lengthBuffer = Buffer.alloc(4);
    lengthBuffer.writeUInt32BE(manifestBuffer.length, 0);
    
    if (mimeType === 'image/jpeg') {
      // Find the end of image marker (FFD9) and insert before it
      const eoiIndex = this.findJpegEOI(imageBuffer);
      if (eoiIndex > 0) {
        const beforeEOI = imageBuffer.subarray(0, eoiIndex);
        const eoi = imageBuffer.subarray(eoiIndex);
        
        // APP11 marker for C2PA: FF EB
        const appMarker = Buffer.from([0xFF, 0xEB]);
        const segmentLength = Buffer.alloc(2);
        segmentLength.writeUInt16BE(2 + 4 + 4 + manifestBuffer.length, 0);
        
        return Buffer.concat([
          beforeEOI,
          appMarker,
          segmentLength,
          c2paMarker,
          lengthBuffer,
          manifestBuffer,
          eoi,
        ]);
      }
    }
    
    // Fallback: append manifest data
    return Buffer.concat([
      imageBuffer,
      c2paMarker,
      lengthBuffer,
      manifestBuffer,
    ]);
  }

  /**
   * Extract manifest from image
   */
  private async extractManifest(imageBuffer: Buffer): Promise<C2PAManifestData | null> {
    // Look for C2PA marker
    const c2paMarker = Buffer.from('C2PA');
    const markerIndex = imageBuffer.indexOf(c2paMarker);
    
    if (markerIndex === -1) {
      return null;
    }
    
    try {
      // Read length (4 bytes after marker)
      const lengthOffset = markerIndex + 4;
      const length = imageBuffer.readUInt32BE(lengthOffset);
      
      // Read manifest data
      const dataOffset = lengthOffset + 4;
      const manifestBuffer = imageBuffer.subarray(dataOffset, dataOffset + length);
      const manifestJson = manifestBuffer.toString('utf-8');
      
      return JSON.parse(manifestJson) as C2PAManifestData;
    } catch {
      return null;
    }
  }

  /**
   * Strip manifest from image (for hash verification)
   */
  private async stripManifest(imageBuffer: Buffer): Promise<Buffer> {
    const c2paMarker = Buffer.from('C2PA');
    const markerIndex = imageBuffer.indexOf(c2paMarker);
    
    if (markerIndex === -1) {
      return imageBuffer;
    }
    
    // For JPEG, look for APP11 marker before C2PA
    if (markerIndex >= 4) {
      const possibleApp11 = imageBuffer.subarray(markerIndex - 4, markerIndex);
      if (possibleApp11[0] === 0xFF && possibleApp11[1] === 0xEB) {
        const segmentLength = possibleApp11.readUInt16BE(2);
        const segmentStart = markerIndex - 4;
        return Buffer.concat([
          imageBuffer.subarray(0, segmentStart),
          imageBuffer.subarray(segmentStart + 2 + segmentLength),
        ]);
      }
    }
    
    // Fallback: remove from C2PA marker to end
    const lengthOffset = markerIndex + 4;
    const length = imageBuffer.readUInt32BE(lengthOffset);
    const totalC2PALength = 4 + 4 + length;
    
    return Buffer.concat([
      imageBuffer.subarray(0, markerIndex),
      imageBuffer.subarray(markerIndex + totalC2PALength),
    ]);
  }

  /**
   * Find JPEG End Of Image marker
   */
  private findJpegEOI(buffer: Buffer): number {
    for (let i = buffer.length - 2; i >= 0; i--) {
      if (buffer[i] === 0xFF && buffer[i + 1] === 0xD9) {
        return i;
      }
    }
    return -1;
  }

  /**
   * Format GPS coordinate for EXIF
   */
  private formatGPSCoordinate(decimal: number, isLatitude: boolean): string {
    const absolute = Math.abs(decimal);
    const degrees = Math.floor(absolute);
    const minutesDecimal = (absolute - degrees) * 60;
    const minutes = Math.floor(minutesDecimal);
    const seconds = (minutesDecimal - minutes) * 60;
    
    return `${degrees},${minutes},${seconds.toFixed(2)}`;
  }

  /**
   * Get issuer name from certificate
   */
  private getIssuerName(): string {
    if (this.certificate) {
      const issuerMatch = this.certificate.match(/Issuer:\s*(.+)/);
      if (issuerMatch) {
        return issuerMatch[1].trim();
      }
    }
    return 'CN=ProveIT Signing CA';
  }

  /**
   * Check if issuer is in trusted list
   */
  private isTrustedIssuer(issuer: string): boolean {
    const trustedIssuers = [
      'CN=ProveIT Production CA',
      'CN=ProveIT Signing CA',
      'CN=Adobe Content Authenticity Initiative',
      'CN=Microsoft Content Integrity',
    ];
    
    return trustedIssuers.some((trusted) => issuer.includes(trusted));
  }

  /**
   * Get public manifest data (safe to share)
   */
  getPublicManifestData(manifestData: C2PAManifestData): Partial<C2PAManifestData> {
    return {
      claimGenerator: manifestData.claimGenerator,
      title: manifestData.title,
      format: manifestData.format,
      instanceId: manifestData.instanceId,
      assertions: manifestData.assertions.filter(
        (a) => !a.label.startsWith('proveit.') // Hide internal assertions
      ),
      signatureInfo: manifestData.signatureInfo ? {
        issuer: manifestData.signatureInfo.issuer,
        time: manifestData.signatureInfo.time,
      } : undefined,
    };
  }
}

// Export singleton instance
export const c2paService = new C2PAService();

// Export types
export type { C2PAService };

