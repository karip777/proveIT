/**
 * C2PA (Coalition for Content Provenance and Authenticity) Service
 *
 * Uses the official @contentauth/c2pa-node SDK to create and verify
 * Content Credentials, ensuring interoperability with Adobe Content
 * Authenticity tools, Photoshop, and any C2PA-compliant viewer.
 *
 * @see https://c2pa.org/specifications/
 * @see https://github.com/contentauth/c2pa-node
 */

import fs from 'fs';
import path from 'path';
import { Builder, LocalSigner, Reader, createVerifySettings } from '@contentauth/c2pa-node';
import type { Manifest } from '@contentauth/c2pa-types';
import { config } from '../config';

// ==================== Types ====================

export interface C2PASigningOptions {
  /** Raw image bytes (JPEG) */
  imageBuffer: Buffer;
  /** MIME type (e.g. "image/jpeg") */
  mimeType: string;
  /** Unique capture ID */
  captureId: string;
  /** When the capture was taken */
  timestamp: Date;
  /** Device that took the capture */
  deviceInfo?: {
    deviceName?: string;
    platform?: string;
    appVersion?: string;
  };
  /** GPS location at capture time */
  location?: {
    latitude: number;
    longitude: number;
  };
  /** The pre-computed SHA-256 hash of the original file */
  fileHash: string;
}

export interface C2PASigningResult {
  /** The signed image buffer (JPEG with embedded C2PA manifest) */
  signedBuffer: Buffer;
  /** SHA-256 hash of the C2PA manifest itself */
  manifestHash: string;
  /** Claim generator string */
  claimGenerator: string;
  /** Certificate issuer CN */
  certIssuer: string;
  /** Timestamp when the manifest was signed */
  signedAt: Date;
}

export interface C2PAVerificationResult {
  /** Whether the manifest is valid */
  valid: boolean;
  /** The active manifest label */
  activeLabel?: string;
  /** Parsed manifest data */
  manifest?: Manifest;
  /** Human-readable summary */
  summary: string;
  /** Error message if verification failed */
  error?: string;
}

// ==================== Certificate Management ====================

/** Paths to the signing certificate and private key */
interface SigningCredentials {
  certificate: Buffer;
  privateKey: Buffer;
}

let cachedCredentials: SigningCredentials | null = null;

/**
 * Load signing credentials from (in order of priority):
 *   1. Base64-encoded content in env vars (C2PA_CERTIFICATE_BASE64, C2PA_PRIVATE_KEY_BASE64)
 *   2. File paths (C2PA_CERTIFICATE_PATH, C2PA_PRIVATE_KEY_PATH)
 *   3. Default dev cert files in /certs
 */
function loadCredentials(): SigningCredentials {
  if (cachedCredentials) return cachedCredentials;

  const certBase64 = process.env.C2PA_CERTIFICATE_BASE64;
  const keyBase64 = process.env.C2PA_PRIVATE_KEY_BASE64;

  if (certBase64 && keyBase64) {
    cachedCredentials = {
      certificate: Buffer.from(certBase64, 'base64'),
      privateKey: Buffer.from(keyBase64, 'base64'),
    };
    if (config.nodeEnv === 'development') {
      console.log('C2PA credentials loaded from environment variables');
    }
    return cachedCredentials;
  }

  const certPath =
    config.c2pa.certificatePath ||
    path.resolve(__dirname, '../../certs/c2pa-dev.pem');
  const keyPath =
    config.c2pa.privateKeyPath ||
    path.resolve(__dirname, '../../certs/c2pa-dev.key');

  if (!fs.existsSync(certPath)) {
    throw new Error(
      `C2PA certificate not found. Set C2PA_CERTIFICATE_BASE64 env var or place cert at ${certPath}.`,
    );
  }
  if (!fs.existsSync(keyPath)) {
    throw new Error(
      `C2PA private key not found. Set C2PA_PRIVATE_KEY_BASE64 env var or place key at ${keyPath}.`,
    );
  }

  cachedCredentials = {
    certificate: fs.readFileSync(certPath),
    privateKey: fs.readFileSync(keyPath),
  };

  if (config.nodeEnv === 'development') {
    console.log(`C2PA credentials loaded from ${certPath}`);
  }
  return cachedCredentials;
}

// ==================== Signer Factory ====================

/**
 * Create a LocalSigner backed by the configured certificate and key.
 * Optionally attaches an RFC 3161 TSA URL for trusted timestamps.
 */
function createSigner(): LocalSigner {
  const creds = loadCredentials();
  const tsaUrl = config.tsa?.url || undefined;

  return LocalSigner.newSigner(
    creds.certificate,
    creds.privateKey,
    'es256', // ECDSA P-256 / SHA-256 — required by the generated cert
    tsaUrl,
  );
}

// ==================== Public API ====================

/**
 * Sign an image with a C2PA manifest.
 *
 * This creates a Content Credential containing:
 * - Creative work assertion (author = "ProveIT")
 * - Action assertion (c2pa.created)
 * - EXIF-like metadata (capture time, GPS, device)
 * - Hash binding to the original file
 *
 * The manifest is embedded directly into the returned JPEG buffer.
 * Only images (JPEG) are supported — video C2PA is not yet mature.
 */
export async function signImage(
  options: C2PASigningOptions,
): Promise<C2PASigningResult> {
  const {
    imageBuffer,
    mimeType,
    captureId,
    timestamp,
    deviceInfo,
    location,
    fileHash,
  } = options;

  if (!mimeType.startsWith('image/')) {
    throw new Error('C2PA signing currently only supports images');
  }

  const claimGenerator = `${config.c2pa.claimGenerator}/${config.appVersion}`;
  const signedAt = new Date();

  // Build the C2PA manifest definition
  const manifestDefinition: Manifest = {
    claim_generator: claimGenerator,
    title: `ProveIT Capture ${captureId}`,
    format: mimeType,
    instance_id: `xmp:iid:${captureId}`,
    assertions: [
      {
        label: 'stds.schema-org.CreativeWork',
        data: {
          '@context': 'https://schema.org',
          '@type': 'CreativeWork',
          author: [
            {
              '@type': 'Organization',
              name: 'ProveIT',
            },
          ],
          dateCreated: timestamp.toISOString(),
        },
      },
      {
        label: 'c2pa.actions',
        data: {
          actions: [
            {
              action: 'c2pa.created',
              when: timestamp.toISOString(),
              softwareAgent: claimGenerator,
              ...(deviceInfo && {
                parameters: {
                  'proveit:device': deviceInfo.deviceName || 'Unknown',
                  'proveit:platform': deviceInfo.platform || 'Unknown',
                },
              }),
            },
          ],
        },
      },
    ],
  };

  // Add EXIF assertion with location and capture time
  const exifData: Record<string, unknown> = {
    'exif:DateTimeOriginal': timestamp.toISOString(),
  };
  if (location) {
    exifData['exif:GPSLatitude'] = location.latitude;
    exifData['exif:GPSLongitude'] = location.longitude;
  }
  manifestDefinition.assertions!.push({
    label: 'stds.exif',
    data: exifData,
  });

  // Add ProveIT-specific assertion with the original file hash
  manifestDefinition.assertions!.push({
    label: 'proveit.verification',
    data: {
      originalFileHash: fileHash,
      hashAlgorithm: 'SHA-256',
      captureId,
      verifiedAt: signedAt.toISOString(),
    },
  });

  // Build settings – in development, allow self-signed certificates
  const isDev = config.nodeEnv === 'development';
  const settings = isDev
    ? createVerifySettings({
        verifyAfterReading: false,
        verifyAfterSign: false,
        verifyTrust: false,
        verifyTimestampTrust: false,
        ocspFetch: false,
        remoteManifestFetch: false,
        skipIngredientConflictResolution: true,
        strictV1Validation: false,
      })
    : undefined;

  // Create builder from the manifest definition
  const builder = Builder.withJson(manifestDefinition, settings);

  // Create the signer
  const signer = createSigner();

  // Sign: input → signed output with embedded C2PA manifest
  const outputAsset = { buffer: null as Buffer | null };

  builder.sign(
    signer,
    { buffer: imageBuffer, mimeType },
    outputAsset,
  );

  const signedBuffer = outputAsset.buffer;
  if (!signedBuffer || signedBuffer.length === 0) {
    throw new Error('C2PA signing produced an empty output');
  }

  // Compute a hash of the manifest for the database record
  const crypto = await import('crypto');
  const manifestHash = crypto
    .createHash('sha256')
    .update(signedBuffer)
    .digest('hex');

  // Extract the certificate issuer from the loaded credentials
  const certIssuer = extractIssuerCN(loadCredentials().certificate);

  if (config.nodeEnv === 'development') {
    console.log(
      `C2PA manifest signed for ${captureId} (${(signedBuffer.length / 1024).toFixed(0)}KB)`,
    );
  }

  return {
    signedBuffer,
    manifestHash,
    claimGenerator,
    certIssuer,
    signedAt,
  };
}

/**
 * Read and verify a C2PA manifest from an image buffer.
 */
export async function verifyImage(
  imageBuffer: Buffer,
  mimeType: string,
): Promise<C2PAVerificationResult> {
  try {
    const isDev = config.nodeEnv === 'development';
    const readSettings = isDev
      ? createVerifySettings({
          verifyAfterReading: true,
          verifyAfterSign: false,
          verifyTrust: false,
          verifyTimestampTrust: false,
          ocspFetch: false,
          remoteManifestFetch: false,
          skipIngredientConflictResolution: true,
          strictV1Validation: false,
        })
      : undefined;

    const reader = await Reader.fromAsset(
      { buffer: imageBuffer, mimeType },
      readSettings,
    );

    if (!reader) {
      return {
        valid: false,
        summary: 'No C2PA manifest found in this image',
      };
    }

    const activeLabel = reader.activeLabel();
    const activeManifest = reader.getActive();

    return {
      valid: true,
      activeLabel: activeLabel || undefined,
      manifest: activeManifest || undefined,
      summary: activeManifest
        ? `Valid C2PA manifest: ${activeManifest.claim_generator || 'Unknown generator'}`
        : 'Manifest store present but no active manifest',
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown verification error';
    return {
      valid: false,
      summary: `C2PA verification failed: ${message}`,
      error: message,
    };
  }
}

/**
 * Check whether C2PA signing is available (credentials exist and config is enabled).
 */
export function isC2PAEnabled(): boolean {
  if (config.c2pa.enabled === false) return false;
  try {
    loadCredentials();
    return true;
  } catch {
    return false;
  }
}

// ==================== Helpers ====================

/**
 * Extract the Common Name (CN) from a PEM certificate's subject line.
 * Falls back to "Unknown" if parsing fails.
 */
function extractIssuerCN(certPem: Buffer): string {
  const text = certPem.toString('utf-8');
  // Quick regex to pull CN from the subject of a PEM cert
  // This avoids importing a full X.509 parser just for a display name.
  const match = text.match(/subject.*?CN\s*=\s*([^\n/,]+)/i);
  if (match) return match[1].trim();

  // Fallback: try to parse with openssl-style "Subject:" line
  const subjectMatch = text.match(/CN=([^\n/,]+)/);
  return subjectMatch ? subjectMatch[1].trim() : 'ProveIT';
}
