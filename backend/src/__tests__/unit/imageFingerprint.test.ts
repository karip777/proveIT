import sharp from 'sharp';
import {
  computePerceptualHash,
  hammingDistance,
  PHASH_MATCH_THRESHOLD,
} from '../../services/imageFingerprint';

async function createTestImage(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: color,
    },
  })
    .jpeg()
    .toBuffer();
}

describe('imageFingerprint', () => {
  describe('computePerceptualHash', () => {
    it('returns a 16-character hex string for a valid image', async () => {
      const buf = await createTestImage(100, 100, { r: 128, g: 64, b: 200 });
      const hash = await computePerceptualHash(buf, 'image/jpeg');
      expect(hash).toBeTruthy();
      expect(hash).toHaveLength(16);
      expect(/^[0-9a-f]{16}$/.test(hash!)).toBe(true);
    });

    it('returns the same hash for identical images', async () => {
      const buf = await createTestImage(200, 200, { r: 50, g: 100, b: 150 });
      const hash1 = await computePerceptualHash(buf, 'image/jpeg');
      const hash2 = await computePerceptualHash(buf, 'image/jpeg');
      expect(hash1).toBe(hash2);
    });

    it('returns similar hashes for resized versions of the same image', async () => {
      const large = await createTestImage(400, 400, { r: 200, g: 100, b: 50 });
      const small = await sharp(large).resize(100, 100).jpeg().toBuffer();

      const h1 = await computePerceptualHash(large, 'image/jpeg');
      const h2 = await computePerceptualHash(small, 'image/jpeg');
      expect(h1).toBeTruthy();
      expect(h2).toBeTruthy();

      const dist = hammingDistance(h1!, h2!);
      expect(dist).toBeLessThanOrEqual(PHASH_MATCH_THRESHOLD);
    });

    it('returns different hashes for visually different images', async () => {
      const black = await createTestImage(100, 100, { r: 0, g: 0, b: 0 });
      const white = await createTestImage(100, 100, { r: 255, g: 255, b: 255 });

      const h1 = await computePerceptualHash(black, 'image/jpeg');
      const h2 = await computePerceptualHash(white, 'image/jpeg');
      expect(h1).toBeTruthy();
      expect(h2).toBeTruthy();

      const dist = hammingDistance(h1!, h2!);
      expect(dist).toBeGreaterThan(0);
    });

    it('returns null for non-image mime types', async () => {
      const buf = Buffer.from('not an image');
      const hash = await computePerceptualHash(buf, 'video/mp4');
      expect(hash).toBeNull();
    });

    it('returns null for invalid image data', async () => {
      const hash = await computePerceptualHash(Buffer.from('corrupt'), 'image/jpeg');
      expect(hash).toBeNull();
    });
  });

  describe('hammingDistance', () => {
    it('returns 0 for identical hashes', () => {
      expect(hammingDistance('abcdef0123456789', 'abcdef0123456789')).toBe(0);
    });

    it('returns 64 for fully inverted hashes', () => {
      expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    });

    it('counts single bit differences', () => {
      expect(hammingDistance('0000000000000000', '0000000000000001')).toBe(1);
    });

    it('is symmetric', () => {
      const a = 'a1b2c3d4e5f60718';
      const b = 'ff00ff00ff00ff00';
      expect(hammingDistance(a, b)).toBe(hammingDistance(b, a));
    });
  });

  describe('PHASH_MATCH_THRESHOLD', () => {
    it('is set to 10', () => {
      expect(PHASH_MATCH_THRESHOLD).toBe(10);
    });
  });
});
