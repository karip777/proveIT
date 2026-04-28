import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export type ByteInput = Buffer | Uint8Array | ArrayBuffer;

export function sha256Hex(input: ByteInput): string {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  return createHash('sha256').update(bytes).digest('hex');
}

export async function sha256FileHex(path: string): Promise<string> {
  return sha256Hex(await readFile(path));
}

export function normalizeHex(input: string): string {
  return input.replace(/^0x/i, '').toLowerCase();
}
