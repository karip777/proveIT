import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { config } from '../config';

interface CaptureMetadata {
  capture_id: string;
  timestamp: number;
  device_id: string;
  app_version: string;
  image_hash: string;
  latitude?: number;
  longitude?: number;
}

interface VerificationInput {
  imageBuffer: Buffer;
  metadata: CaptureMetadata;
  signature: string;
  userId: string;
}

interface VerificationResult {
  passed: boolean;
  checks: {
    signatureValid: boolean;
    timestampValid: boolean;
    hashMatch: boolean;
    deviceRegistered: boolean;
    notDuplicate: boolean;
  };
  failureReasons: string[];
}

/**
 * Verify a capture's authenticity.
 */
export async function verifyCapture(input: VerificationInput): Promise<VerificationResult> {
  const { imageBuffer, metadata, userId } = input;
  
  const checks = {
    signatureValid: false,
    timestampValid: false,
    hashMatch: false,
    deviceRegistered: false,
    notDuplicate: false,
  };
  
  const failureReasons: string[] = [];
  
  // 1. Verify timestamp is not in the future (past timestamps are legitimate
  //    because users capture first and verify later; authenticity comes from
  //    the ECDSA signature and device attestation, not the timestamp age).
  const captureTime = new Date(metadata.timestamp);
  const now = Date.now();
  const futureToleranceMs = config.captureTimestampFutureToleranceSeconds * 1000;
  checks.timestampValid = captureTime.getTime() <= now + futureToleranceMs;
  if (!checks.timestampValid) {
    const driftSeconds = Math.round((captureTime.getTime() - now) / 1000);
    failureReasons.push(
      `Timestamp is ${driftSeconds}s in the future (max ${config.captureTimestampFutureToleranceSeconds}s)`
    );
  }
  
  // 2. Verify image hash matches
  const computedHash = crypto
    .createHash('sha256')
    .update(imageBuffer)
    .digest('hex');
  
  checks.hashMatch = computedHash === metadata.image_hash;
  if (!checks.hashMatch) {
    failureReasons.push('Image hash mismatch - image may have been modified');
  }
  
  // 3. Verify device is registered to user
  if (metadata.device_id) {
    const device = await prisma.device.findFirst({
      where: {
        userId,
        deviceId: metadata.device_id,
      },
    });
    
    checks.deviceRegistered = !!device;
    
    if (!device) {
      failureReasons.push('Device not registered to this user');
    } else {
      // 4. Verify signature if device has public key
      if (device.publicKey) {
        try {
          checks.signatureValid = verifySignature(
            metadata,
            input.signature,
            device.publicKey
          );
          
          if (!checks.signatureValid) {
            failureReasons.push('Invalid cryptographic signature');
          }
        } catch {
          failureReasons.push('Signature verification failed');
        }
      } else {
        checks.signatureValid = false;
        failureReasons.push('Device has no registered public key');
      }
      
      // Update device last active
      await prisma.device.update({
        where: { id: device.id },
        data: { lastActiveAt: new Date() },
      });
    }
  } else {
    failureReasons.push('No device ID provided');
  }
  
  // 5. Check for duplicate capture ID
  const existingCapture = await prisma.capture.findFirst({
    where: {
      id: metadata.capture_id,
      userId,
    },
  });
  
  checks.notDuplicate = !existingCapture;
  if (existingCapture) {
    failureReasons.push('Duplicate capture ID - possible replay attack');
  }
  
  // Overall result
  const passed = Object.values(checks).every(Boolean);
  
  return {
    passed,
    checks,
    failureReasons,
  };
}

/**
 * Verify ECDSA signature.
 */
function verifySignature(
  metadata: CaptureMetadata,
  signature: string,
  publicKey: string
): boolean {
  try {
    const payload = JSON.stringify({
      capture_id: metadata.capture_id,
      timestamp: metadata.timestamp,
      device_id: metadata.device_id,
      app_version: metadata.app_version,
      image_hash: metadata.image_hash,
      latitude: metadata.latitude,
      longitude: metadata.longitude,
    });
    
    const verify = crypto.createVerify('SHA256');
    verify.update(payload);
    
    const publicKeyPem = `-----BEGIN PUBLIC KEY-----\n${publicKey}\n-----END PUBLIC KEY-----`;
    
    return verify.verify(publicKeyPem, signature, 'base64');
  } catch {
    return false;
  }
}

/**
 * Generate a challenge nonce for device attestation.
 */
export function generateNonce(): string {
  return crypto.randomBytes(32).toString('base64');
}
