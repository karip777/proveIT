import crypto from 'crypto';
import { prismaMock } from '../helpers/mocks';
import { verifyCapture, generateNonce } from '../../services/verification';

function makeImageBuffer(content = 'test-image-data') {
  return Buffer.from(content);
}

function hashOf(buf: Buffer) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeMetadata(overrides: Record<string, unknown> = {}) {
  const buf = makeImageBuffer();
  return {
    capture_id: 'cap-1',
    timestamp: Date.now() - 5000,
    device_id: 'dev-1',
    app_version: '1.0.0',
    image_hash: hashOf(buf),
    ...overrides,
  };
}

describe('verification service', () => {
  describe('verifyCapture', () => {
    it('passes all checks when data is valid and device has no public key', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata();

      prismaMock.device.findFirst.mockResolvedValue({
        id: 'db-dev-1',
        userId: 'user-1',
        deviceId: 'dev-1',
        publicKey: null,
      });
      prismaMock.device.update.mockResolvedValue({});
      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'any-sig',
        userId: 'user-1',
      });

      expect(result.passed).toBe(true);
      expect(result.checks.timestampValid).toBe(true);
      expect(result.checks.hashMatch).toBe(true);
      expect(result.checks.deviceRegistered).toBe(true);
      expect(result.checks.signatureValid).toBe(true);
      expect(result.checks.notDuplicate).toBe(true);
      expect(result.failureReasons).toHaveLength(0);
    });

    it('fails when timestamp is in the future', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata({
        timestamp: Date.now() + 600_000,
      });

      prismaMock.device.findFirst.mockResolvedValue({
        id: 'db-dev-1', publicKey: null,
      });
      prismaMock.device.update.mockResolvedValue({});
      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.checks.timestampValid).toBe(false);
      expect(result.failureReasons).toContainEqual(
        expect.stringContaining('future'),
      );
    });

    it('fails when image hash does not match', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata({ image_hash: 'badhash' });

      prismaMock.device.findFirst.mockResolvedValue({
        id: 'db-dev-1', publicKey: null,
      });
      prismaMock.device.update.mockResolvedValue({});
      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.checks.hashMatch).toBe(false);
      expect(result.failureReasons).toContainEqual(
        expect.stringContaining('hash mismatch'),
      );
    });

    it('returns deviceRegistered false when device is unknown', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata();

      prismaMock.device.findFirst.mockResolvedValue(null);
      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.checks.deviceRegistered).toBe(false);
      expect(result.failureReasons).toContainEqual(
        expect.stringContaining('not registered'),
      );
    });

    it('fails when no device_id is provided', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata({ device_id: '' });

      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.checks.deviceRegistered).toBe(false);
      expect(result.failureReasons).toContainEqual(
        expect.stringContaining('No device ID'),
      );
    });

    it('detects duplicate capture IDs', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata();

      prismaMock.device.findFirst.mockResolvedValue({
        id: 'db-dev-1', publicKey: null,
      });
      prismaMock.device.update.mockResolvedValue({});
      prismaMock.capture.findFirst.mockResolvedValue({ id: 'cap-1' });

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.checks.notDuplicate).toBe(false);
      expect(result.failureReasons).toContainEqual(
        expect.stringContaining('Duplicate'),
      );
    });

    it('overall passed is false when any check fails', async () => {
      const buf = makeImageBuffer();
      const metadata = makeMetadata({ image_hash: 'wrong' });

      prismaMock.device.findFirst.mockResolvedValue({
        id: 'db-dev-1', publicKey: null,
      });
      prismaMock.device.update.mockResolvedValue({});
      prismaMock.capture.findFirst.mockResolvedValue(null);

      const result = await verifyCapture({
        imageBuffer: buf,
        metadata,
        signature: 'sig',
        userId: 'user-1',
      });

      expect(result.passed).toBe(false);
    });
  });

  describe('generateNonce', () => {
    it('returns a base64 string of 32 bytes', () => {
      const nonce = generateNonce();
      const decoded = Buffer.from(nonce, 'base64');
      expect(decoded).toHaveLength(32);
    });

    it('produces different nonces each call', () => {
      expect(generateNonce()).not.toBe(generateNonce());
    });
  });
});
