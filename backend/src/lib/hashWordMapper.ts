import { WATERMARK_WORD_SET_V1 } from './word-sets/watermarkWordSetV1';

export const CURRENT_WORD_SET_VERSION = 1;
export const WORD_SET_SIZE = 2048;

const WORD_CODE_OFFSETS = [0, 6, 12, 18, 24] as const;

export type WatermarkWordSet = {
  words: readonly string[];
  invalidatedIndexes: ReadonlySet<number>;
};

const WORD_SETS: Record<number, WatermarkWordSet> = {
  1: {
    words: WATERMARK_WORD_SET_V1,
    invalidatedIndexes: new Set<number>(),
  },
};

export function getWordSet(version: number = CURRENT_WORD_SET_VERSION): WatermarkWordSet {
  const wordSet = WORD_SETS[version];
  if (!wordSet) {
    throw new Error(`Unknown watermark word-set version: ${version}`);
  }
  if (wordSet.words.length !== WORD_SET_SIZE) {
    throw new Error(`Watermark word-set version ${version} must contain ${WORD_SET_SIZE} words`);
  }
  return wordSet;
}

export function threeWordCode(hash: string, version: number = CURRENT_WORD_SET_VERSION): string {
  return threeWords(hash, version).join('·');
}

export function threeWords(
  hash: string,
  version: number = CURRENT_WORD_SET_VERSION,
): [string, string, string] {
  return threeWordsAtOffset(hash, 0, version);
}

export function threeWordsAtOffset(
  hash: string,
  byteOffset: number,
  version: number = CURRENT_WORD_SET_VERSION,
): [string, string, string] {
  const bytes = hexToBytes(hash);
  if (bytes.length < byteOffset + 6) {
    return ['unknown', 'hash', 'error'];
  }

  const b = byteOffset;
  return threeWordsForIndexes([
    ((bytes[b] << 8) | bytes[b + 1]) % WORD_SET_SIZE,
    ((bytes[b + 2] << 8) | bytes[b + 3]) % WORD_SET_SIZE,
    ((bytes[b + 4] << 8) | bytes[b + 5]) % WORD_SET_SIZE,
  ], version);
}

export function threeWordsForIndexes(
  indexes: [number, number, number],
  version: number = CURRENT_WORD_SET_VERSION,
  invalidatedIndexes?: ReadonlySet<number>,
): [string, string, string] {
  const baseWordSet = getWordSet(version);
  const wordSet = invalidatedIndexes
    ? { ...baseWordSet, invalidatedIndexes }
    : baseWordSet;
  const used = new Set<string>();
  return [
    resolveWordAtIndex(indexes[0], used, wordSet),
    resolveWordAtIndex(indexes[1], used, wordSet),
    resolveWordAtIndex(indexes[2], used, wordSet),
  ];
}

export function threeWordCodeWithVersion(
  hash: string,
  version: number = CURRENT_WORD_SET_VERSION,
): { code: string; version: number } {
  return {
    code: threeWordCode(hash, version),
    version,
  };
}

export async function uniqueThreeWordCode(
  hash: string,
  existsCheck: (code: string) => Promise<boolean>,
  version: number = CURRENT_WORD_SET_VERSION,
): Promise<{ code: string; version: number }> {
  for (const offset of WORD_CODE_OFFSETS) {
    const code = threeWordsAtOffset(hash, offset, version).join('·');
    if (!(await existsCheck(code))) return { code, version };
  }

  throw new Error('Unable to allocate a unique three-word code for this hash');
}

export function normalizeWordCode(value: string): string {
  return value.replace(/[\u00B7·.,\-\s]+/g, '\u00B7').toLowerCase();
}

export function isWordCodeCandidateForHash(
  hash: string,
  wordCode: string,
  version: number = CURRENT_WORD_SET_VERSION,
): boolean {
  if (!/^[0-9a-f]{64}$/i.test(hash)) return false;
  const normalised = normalizeWordCode(wordCode);
  return WORD_CODE_OFFSETS.some((offset) => (
    threeWordsAtOffset(hash, offset, version).join('\u00B7').toLowerCase() === normalised
  ));
}

function resolveWordAtIndex(
  rawIndex: number,
  used: Set<string>,
  wordSet: WatermarkWordSet,
): string {
  for (let attempt = 0; attempt < WORD_SET_SIZE; attempt++) {
    const index = (rawIndex + attempt) % WORD_SET_SIZE;
    const word = wordSet.words[index];
    if (!wordSet.invalidatedIndexes.has(index) && !used.has(word)) {
      used.add(word);
      return word;
    }
  }
  throw new Error('Watermark word set does not have enough active words');
}

function hexToBytes(hex: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const byte = parseInt(hex.substring(i, i + 2), 16);
    if (!Number.isNaN(byte)) {
      bytes.push(byte);
    }
  }
  return bytes;
}
