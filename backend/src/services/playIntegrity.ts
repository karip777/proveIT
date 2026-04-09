import crypto from 'crypto';
import { config } from '../config';

export interface PlayIntegrityVerificationResult {
  valid: boolean;
  detail: string;
}

interface GoogleAccessTokenCache {
  accessToken: string;
  expiresAtMs: number;
}

interface PlayIntegrityDecodeResponse {
  tokenPayloadExternal?: {
    requestDetails?: {
      requestHash?: string;
    };
    appIntegrity?: {
      appRecognitionVerdict?: string;
    };
    deviceIntegrity?: {
      deviceRecognitionVerdict?: string[];
    };
  };
}

let accessTokenCache: GoogleAccessTokenCache | null = null;

export function buildAndroidRegistrationRequestHash(
  deviceId: string,
  publicKey: string,
): string {
  return sha256Hex(`proveit:android-register:${deviceId}:${publicKey}`);
}

export function buildAndroidUploadRequestHash(metadataRaw: string): string {
  return sha256Hex(`proveit:android-upload:${metadataRaw}`);
}

export async function verifyPlayIntegrityToken(input: {
  integrityToken: string;
  expectedRequestHash: string;
}): Promise<PlayIntegrityVerificationResult> {
  if (!config.playIntegrity.enabled) {
    return {
      valid: false,
      detail: 'Play Integrity is not enabled on the server',
    };
  }

  try {
    const decoded = await decodeIntegrityToken(input.integrityToken);
    const payload = decoded.tokenPayloadExternal;
    if (!payload) {
      return { valid: false, detail: 'Missing token payload' };
    }

    const actualRequestHash = payload.requestDetails?.requestHash;
    if (!actualRequestHash || actualRequestHash !== input.expectedRequestHash) {
      return { valid: false, detail: 'Play Integrity request hash mismatch' };
    }

    const appVerdict = payload.appIntegrity?.appRecognitionVerdict;
    if (appVerdict !== 'PLAY_RECOGNIZED') {
      return {
        valid: false,
        detail: `Unexpected app verdict: ${appVerdict || 'missing'}`,
      };
    }

    const deviceVerdicts = payload.deviceIntegrity?.deviceRecognitionVerdict || [];
    const deviceRecognized = deviceVerdicts.includes('MEETS_STRONG_INTEGRITY')
      || deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY');
    if (!deviceRecognized) {
      return {
        valid: false,
        detail: `Unexpected device verdict: ${deviceVerdicts.join(', ') || 'missing'}`,
      };
    }

    return {
      valid: true,
      detail: 'Play Integrity verdict verified',
    };
  } catch (error) {
    return {
      valid: false,
      detail: error instanceof Error ? error.message : 'Play Integrity verification failed',
    };
  }
}

async function decodeIntegrityToken(
  integrityToken: string,
): Promise<PlayIntegrityDecodeResponse> {
  const accessToken = await getGoogleAccessToken();
  const response = await fetch(
    `https://playintegrity.googleapis.com/v1/${config.playIntegrity.packageName}:decodeIntegrityToken`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        integrity_token: integrityToken,
      }),
    },
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Play Integrity decode failed (${response.status}): ${errorText}`);
  }

  return response.json() as Promise<PlayIntegrityDecodeResponse>;
}

async function getGoogleAccessToken(): Promise<string> {
  const now = Date.now();
  if (accessTokenCache && accessTokenCache.expiresAtMs > now + 60_000) {
    return accessTokenCache.accessToken;
  }

  const jwt = createServiceAccountJwt();
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to obtain Google access token (${response.status}): ${errorText}`);
  }

  const payload = await response.json() as {
    access_token: string;
    expires_in: number;
  };

  accessTokenCache = {
    accessToken: payload.access_token,
    expiresAtMs: now + (payload.expires_in * 1000),
  };

  return payload.access_token;
}

function createServiceAccountJwt(): string {
  const serviceAccountEmail = config.playIntegrity.serviceAccountEmail;
  const privateKey = config.playIntegrity.privateKey;

  if (!serviceAccountEmail || !privateKey) {
    throw new Error('Missing Google service account credentials for Play Integrity');
  }

  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + 3600;

  const header = base64UrlEncode(JSON.stringify({
    alg: 'RS256',
    typ: 'JWT',
  }));
  const claimSet = base64UrlEncode(JSON.stringify({
    iss: serviceAccountEmail,
    scope: 'https://www.googleapis.com/auth/playintegrity',
    aud: 'https://oauth2.googleapis.com/token',
    exp: expiresAt,
    iat: issuedAt,
  }));
  const signingInput = `${header}.${claimSet}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();

  const signature = signer.sign(privateKey);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

function base64UrlEncode(value: string | Buffer): string {
  const buffer = typeof value === 'string'
    ? Buffer.from(value, 'utf8')
    : value;

  return buffer.toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
