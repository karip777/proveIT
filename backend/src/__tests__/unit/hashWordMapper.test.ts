import { threeWordCode, threeWords } from '../../lib/hashWordMapper';

describe('hashWordMapper', () => {
  describe('threeWordCode', () => {
    it('returns a dot-separated three-word string', () => {
      const hash = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
      const result = threeWordCode(hash);
      const parts = result.split('·');
      expect(parts).toHaveLength(3);
      parts.forEach((word) => {
        expect(word.length).toBeGreaterThan(0);
        expect(word).toMatch(/^[a-z]+$/i);
      });
    });

    it('is deterministic — same hash always produces same code', () => {
      const hash = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
      expect(threeWordCode(hash)).toBe(threeWordCode(hash));
    });

    it('produces different codes for different hashes', () => {
      const hash1 = '0000000000000000000000000000000000000000000000000000000000000000';
      const hash2 = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
      expect(threeWordCode(hash1)).not.toBe(threeWordCode(hash2));
    });

    it('only uses the first 6 bytes of the hash', () => {
      const prefix = 'a1b2c3d4e5f6';
      const hash1 = prefix + '0000000000000000000000000000000000000000000000000000';
      const hash2 = prefix + 'ffffffffffffffffffffffffffffffffffffffffffffffffffff';
      expect(threeWordCode(hash1)).toBe(threeWordCode(hash2));
    });
  });

  describe('threeWords', () => {
    it('returns an array of exactly 3 strings', () => {
      const hash = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
      const result = threeWords(hash);
      expect(result).toHaveLength(3);
    });

    it('returns error words for an empty hash', () => {
      expect(threeWords('')).toEqual(['unknown', 'hash', 'error']);
    });

    it('returns error words for a hash shorter than 6 bytes', () => {
      expect(threeWords('abcd')).toEqual(['unknown', 'hash', 'error']);
    });

    it('handles all-zero hash', () => {
      const hash = '0'.repeat(64);
      const [w1, w2, w3] = threeWords(hash);
      expect(typeof w1).toBe('string');
      expect(typeof w2).toBe('string');
      expect(typeof w3).toBe('string');
      // Index 0 % WORD_LIST.length = 0, so all three words should be the first word
      expect(w1).toBe(w2);
      expect(w2).toBe(w3);
    });

    it('handles uppercase hex', () => {
      const lower = 'a1b2c3d4e5f6' + '0'.repeat(52);
      const upper = 'A1B2C3D4E5F6' + '0'.repeat(52);
      expect(threeWords(lower)).toEqual(threeWords(upper));
    });
  });
});
