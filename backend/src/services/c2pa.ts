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
import type { Ingredient, Manifest, ManifestStore } from '@contentauth/c2pa-types';
import { config } from '../config';

// ==================== Types ====================

export interface C2PASigningOptions {
  /** Raw asset bytes */
  assetBuffer: Buffer;
  /** MIME type (e.g. "image/jpeg" or "video/mp4") */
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
  /** The signed asset buffer with embedded C2PA manifest */
  signedBuffer: Buffer;
  /** SHA-256 hash of the C2PA manifest itself */
  manifestHash: string;
  /** Claim generator string */
  claimGenerator: string;
  /** Certificate issuer CN */
  certIssuer: string;
  /** Timestamp when the manifest was signed */
  signedAt: Date;
  /** Active manifest label after signing */
  activeLabel?: string;
  /** Parsed active manifest after signing */
  activeManifest?: Manifest;
  /** Ingredient list extracted from the active manifest */
  ingredients?: Ingredient[];
}

export interface C2PAVerificationResult {
  /** Whether the manifest is valid */
  valid: boolean;
  /** The active manifest label */
  activeLabel?: string;
  /** Parsed manifest data */
  manifest?: Manifest;
  /** Parsed manifest store */
  manifestStore?: ManifestStore;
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
    'es256',
    tsaUrl,
  );
}

// ==================== Public API ====================

/**
 * Sign a supported media asset with a C2PA manifest.
 *
 * This creates a Content Credential containing:
 * - Creative work assertion (author = "ProveIT")
 * - Action assertion (c2pa.created)
 * - Capture metadata (capture time, GPS, device)
 * - Hash binding to the original file
 *
 * The manifest is embedded directly into the returned asset buffer.
 */
export async function signAsset(
  options: C2PASigningOptions,
): Promise<C2PASigningResult> {
  const {
    assetBuffer,
    mimeType,
    captureId,
    timestamp,
    deviceInfo,
    location,
    fileHash,
  } = options;

  if (!mimeType.startsWith('image/') && !mimeType.startsWith('video/')) {
    throw new Error(`C2PA signing does not support media type: ${mimeType}`);
  }

  const claimGenerator = `${config.c2pa.claimGenerator}/${config.appVersion}`;
  const signedAt = new Date();
  const isImage = mimeType.startsWith('image/');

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
      {
        label: 'proveit.capture_metadata',
        data: {
          capturedAt: timestamp.toISOString(),
          ...(location && {
            location: {
              latitude: location.latitude,
              longitude: location.longitude,
            },
          }),
          ...(deviceInfo && {
            device: {
              name: deviceInfo.deviceName || null,
              platform: deviceInfo.platform || null,
              appVersion: deviceInfo.appVersion || null,
            },
          }),
        },
      },
      {
        label: 'proveit.verification',
        data: {
          originalFileHash: fileHash,
          hashAlgorithm: 'SHA-256',
          captureId,
          verifiedAt: signedAt.toISOString(),
        },
      },
    ],
  };

  if (isImage) {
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
  }

  const settings = createSigningSettings();
  const builder = Builder.withJson(manifestDefinition, settings);
  const signer = createSigner();
  const outputAsset = { buffer: null as Buffer | null };

  const manifestBytes = builder.sign(
    signer,
    { buffer: assetBuffer, mimeType },
    outputAsset,
  );

  const signedBuffer = outputAsset.buffer;
  if (!signedBuffer || signedBuffer.length === 0) {
    throw new Error('C2PA signing produced an empty output');
  }
  if (!manifestBytes || manifestBytes.length === 0) {
    throw new Error('C2PA signing did not return manifest data');
  }

  const crypto = await import('crypto');
  const manifestHash = crypto
    .createHash('sha256')
    .update(manifestBytes)
    .digest('hex');

  const certIssuer = extractIssuerCN(loadCredentials().certificate);

  let activeLabel: string | undefined;
  let activeManifest: Manifest | undefined;
  let ingredients: Ingredient[] | undefined;
  try {
    const reader = await Reader.fromAsset({ buffer: signedBuffer, mimeType }, settings);
    if (reader) {
      activeLabel = reader.activeLabel() || undefined;
      activeManifest = reader.getActive() || undefined;
      ingredients = activeManifest?.ingredients;
    }
  } catch (error) {
    if (config.nodeEnv === 'development') {
      console.warn('Failed to read freshly signed C2PA manifest:', error);
    }
  }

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
    activeLabel,
    activeManifest,
    ingredients,
  };
}

/**
 * Read and verify a C2PA manifest from a supported media asset.
 */
export async function verifyAsset(
  assetBuffer: Buffer,
  mimeType: string,
): Promise<C2PAVerificationResult> {
  try {
    const readSettings = createReaderSettings();
    const reader = await Reader.fromAsset(
      { buffer: assetBuffer, mimeType },
      readSettings,
    );

    if (!reader) {
      return {
        valid: false,
        summary: 'No C2PA manifest found in this asset',
      };
    }

    const activeLabel = reader.activeLabel();
    const activeManifest = reader.getActive();
    const manifestStore = reader.json();

    return {
      valid: true,
      activeLabel: activeLabel || undefined,
      manifest: activeManifest || undefined,
      manifestStore,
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

export const signImage = signAsset;
export const verifyImage = verifyAsset;

// ==================== Helpers ====================

function createSigningSettings(): ReturnType<typeof createVerifySettings> | undefined {
  if (config.nodeEnv !== 'development') return undefined;
  return createVerifySettings({
    verifyAfterReading: false,
    verifyAfterSign: false,
    verifyTrust: false,
    verifyTimestampTrust: false,
    ocspFetch: false,
    remoteManifestFetch: false,
    skipIngredientConflictResolution: true,
    strictV1Validation: false,
  });
}

function createReaderSettings(): ReturnType<typeof createVerifySettings> | undefined {
  if (config.nodeEnv !== 'development') return undefined;
  return createVerifySettings({
    verifyAfterReading: true,
    verifyAfterSign: false,
    verifyTrust: false,
    verifyTimestampTrust: false,
    ocspFetch: false,
    remoteManifestFetch: false,
    skipIngredientConflictResolution: true,
    strictV1Validation: false,
  });
}

/**
 * Extract the Common Name (CN) from a PEM certificate's subject line.
 * Falls back to "Unknown" if parsing fails.
 */
function extractIssuerCN(certPem: Buffer): string {
  const text = certPem.toString('utf-8');
  const match = text.match(/subject.*?CN\s*=\s*([^\n/,]+)/i);
  if (match) return match[1].trim();

  const subjectMatch = text.match(/CN=([^\n/,]+)/);
  return subjectMatch ? subjectMatch[1].trim() : 'ProveIT';
}
