import fs from 'node:fs';
import path from 'node:path';
import {
  CURRENT_WORD_SET_VERSION,
  WORD_SET_SIZE,
  getWordSet,
  threeWordCode,
  threeWords,
  threeWordsForIndexes,
  uniqueThreeWordCode,
} from '../../lib/hashWordMapper';
import { WATERMARK_WORD_SET_V1 } from '../../lib/word-sets/watermarkWordSetV1';

describe('hashWordMapper', () => {
  it('uses a fixed 2048-word current word set', () => {
    expect(CURRENT_WORD_SET_VERSION).toBe(1);
    expect(WATERMARK_WORD_SET_V1).toHaveLength(WORD_SET_SIZE);
    expect(getWordSet().words).toHaveLength(2048);
  });

  it('contains no duplicates and only short lowercase words', () => {
    const words = [...WATERMARK_WORD_SET_V1];
    expect(new Set(words).size).toBe(words.length);
    for (const word of words) {
      expect(word).toMatch(/^[a-z]+$/);
      expect(word.length).toBeLessThan(9);
    }
  });

  it('does not contain known unsafe seed terms', () => {
    const unsafe = [
      'rape', 'nazi', 'racist', 'slave', 'suicide', 'murder', 'terror', 'porn',
      'nude', 'casino', 'weapon', 'violent', 'cancer', 'disease', 'abuse',
    ];
    for (const word of unsafe) {
      expect(WATERMARK_WORD_SET_V1).not.toContain(word);
    }
  });

  it('returns exactly three unique words', () => {
    const words = threeWords('0'.repeat(64));
    expect(words).toHaveLength(3);
    expect(new Set(words).size).toBe(3);
    expect(threeWordCode('0'.repeat(64)).split('·')).toHaveLength(3);
  });

  it('is deterministic for fixed hashes', () => {
    expect(threeWordCode('0'.repeat(64))).toBe('time·new·good');
    expect(threeWordCode('deadbeef'.repeat(8))).toBe('depends·nose·drawn');
    expect(threeWordCode('a1b2c3d4e5f6'.repeat(5) + 'a1b2')).toBe('rate·remain·creative');
  });

  it('uses later active entries when an index is invalidated', () => {
    const words = threeWordsForIndexes([0, 0, 0], CURRENT_WORD_SET_VERSION, new Set([0]));
    expect(words).toEqual(['new', 'good', 'first']);
    expect(words).not.toContain(WATERMARK_WORD_SET_V1[0]);
  });

  it('returns a word-set version when allocating unique codes', async () => {
    const allocated = await uniqueThreeWordCode('0'.repeat(64), async () => false);
    expect(allocated).toEqual({ code: 'time·new·good', version: CURRENT_WORD_SET_VERSION });
  });

  it('keeps three-word hash generation out of clients and open verifier', () => {
    const repoRoot = path.resolve(__dirname, '../../../..');
    const scannedRoots = [
      path.join(repoRoot, 'ios/ProveIT IOS/ProveIT IOS'),
      path.join(repoRoot, 'android/app/src/main/java'),
      path.resolve(repoRoot, '../proveit-open-verifier/packages/open-verifier/src'),
    ].filter((root) => fs.existsSync(root));

    const forbidden = [
      /HashWordMapper/,
      /threeWordCode\s*\(/,
      /threeWordsAtOffset\s*\(/,
      /WORD_LIST/,
      /WATERMARK_WORD_SET/,
    ];

    for (const root of scannedRoots) {
      for (const file of walk(root)) {
        const source = fs.readFileSync(file, 'utf8');
        for (const pattern of forbidden) {
          expect(source).not.toMatch(pattern);
        }
      }
    }
  });
});

function walk(root: string): string[] {
  const entries = fs.readdirSync(root, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) return walk(fullPath);
    return /\.(swift|kt|ts|tsx|js|jsx)$/.test(entry.name) ? [fullPath] : [];
  });
}
