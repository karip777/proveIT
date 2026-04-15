/**
 * Perceptual Hashing (pHash) for ProveIT
 *
 * Computes a 64-bit visual fingerprint of an image using the DCT-based
 * perceptual hash algorithm. Unlike SHA-256, pHash produces similar values
 * for visually similar images, surviving compression, screenshots, and resizing.
 *
 * Used as a LOOKUP mechanism only — not a verification proof. The actual
 * trust chain remains: device attestation → SHA-256 → C2PA → blockchain.
 *
 * Privacy note: pHash encodes visual structure and is partially reversible.
 * It must NOT be computed or stored for private/password-protected captures.
 */

import sharp from 'sharp';

const DCT_SIZE = 32;
const HASH_SIZE = 8;
const HEIF_RUNTIME_SUFFIXES = new Set(
  (sharp.format.heif?.input?.fileSuffix ?? []).map((suffix) => suffix.toLowerCase()),
);

let didWarnAboutHeifSupport = false;

function isHeifMimeType(mimeType: string): boolean {
  return mimeType === 'image/heic' || mimeType === 'image/heif';
}

function canDecodeMimeTypeForPerceptualHash(mimeType: string): boolean {
  if (!mimeType.startsWith('image/')) return false;
  if (!isHeifMimeType(mimeType)) return true;
  return HEIF_RUNTIME_SUFFIXES.has('.heic') || HEIF_RUNTIME_SUFFIXES.has('.heif');
}

/**
 * Compute a 64-bit perceptual hash of an image.
 *
 * Algorithm:
 *   1. Resize to 32×32 grayscale (normalizes resolution differences)
 *   2. Compute 2D DCT on the pixel matrix
 *   3. Extract the top-left 8×8 block (lowest frequencies = dominant structure)
 *   4. Compute the median of those 64 values
 *   5. Each value above median → 1, below → 0 → 64-bit hash
 *
 * Returns a 16-character hex string (64 bits).
 */
export async function computePerceptualHash(
  buffer: Buffer,
  mimeType: string,
): Promise<string | null> {
  if (!mimeType.startsWith('image/')) return null;
  if (!canDecodeMimeTypeForPerceptualHash(mimeType)) {
    if (!didWarnAboutHeifSupport) {
      console.warn(
        'Skipping pHash for HEIF/HEIC images because this sharp/libvips build lacks HEIF decode support.',
      );
      didWarnAboutHeifSupport = true;
    }
    return null;
  }

  try {
    const { data } = await sharp(buffer)
      .greyscale()
      .resize(DCT_SIZE, DCT_SIZE, { fit: 'fill' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixels = Array.from(data) as number[];
    const matrix = toMatrix(pixels, DCT_SIZE);
    const dctMatrix = dct2d(matrix);

    const lowFreq: number[] = [];
    for (let y = 0; y < HASH_SIZE; y++) {
      for (let x = 0; x < HASH_SIZE; x++) {
        lowFreq.push(dctMatrix[y][x]);
      }
    }

    // Skip DC component (index 0) for median — it's disproportionately large
    const acValues = lowFreq.slice(1);
    const median = getMedian(acValues);

    let hash = BigInt(0);
    for (let i = 0; i < 64; i++) {
      if (lowFreq[i] > median) {
        hash |= BigInt(1) << BigInt(63 - i);
      }
    }

    return hash.toString(16).padStart(16, '0');
  } catch (error) {
    console.warn('pHash computation failed:', error);
    return null;
  }
}

/**
 * Compute the Hamming distance between two hex-encoded pHash strings.
 * Returns the number of differing bits (0 = identical, 64 = completely different).
 * A distance of ≤10 typically indicates visually similar images.
 */
export function hammingDistance(hashA: string, hashB: string): number {
  const a = BigInt(`0x${hashA}`);
  const b = BigInt(`0x${hashB}`);
  let xor = a ^ b;
  let distance = 0;
  while (xor > 0n) {
    distance += Number(xor & 1n);
    xor >>= 1n;
  }
  return distance;
}

/**
 * Threshold for considering two images as a "match".
 * ≤10 bits different out of 64 = strong visual similarity.
 */
export const PHASH_MATCH_THRESHOLD = 10;

// ==================== Internal helpers ====================

function toMatrix(flat: number[], size: number): number[][] {
  const matrix: number[][] = [];
  for (let y = 0; y < size; y++) {
    matrix.push(flat.slice(y * size, (y + 1) * size));
  }
  return matrix;
}

/**
 * 1D Type-II DCT (unscaled).
 */
function dct1d(input: number[]): number[] {
  const N = input.length;
  const output = new Array<number>(N);
  for (let k = 0; k < N; k++) {
    let sum = 0;
    for (let n = 0; n < N; n++) {
      sum += input[n] * Math.cos((Math.PI / N) * (n + 0.5) * k);
    }
    output[k] = sum;
  }
  return output;
}

/**
 * 2D DCT via row-then-column decomposition.
 */
function dct2d(matrix: number[][]): number[][] {
  const N = matrix.length;

  // DCT on each row
  const rowTransformed: number[][] = [];
  for (let y = 0; y < N; y++) {
    rowTransformed.push(dct1d(matrix[y]));
  }

  // DCT on each column
  const result: number[][] = Array.from({ length: N }, () => new Array<number>(N));
  for (let x = 0; x < N; x++) {
    const column = rowTransformed.map((row) => row[x]);
    const dctColumn = dct1d(column);
    for (let y = 0; y < N; y++) {
      result[y][x] = dctColumn[y];
    }
  }

  return result;
}

function getMedian(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}
