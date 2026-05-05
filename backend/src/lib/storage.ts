/**
 * Storage Service using Supabase Storage
 */

import { supabaseAdmin } from './supabase';
import { config } from '../config';

const BUCKET = config.supabase.storageBucket;
const STORAGE_UPLOAD_RETRY_DELAYS_MS = [250, 1000];

type StorageErrorLike = {
  name?: string;
  message?: string;
  status?: number;
  statusCode?: string | number;
  originalError?: unknown;
};

/**
 * Upload a file to Supabase Storage.
 */
export async function uploadFile(
  buffer: Buffer,
  path: string,
  contentType: string,
  options: { upsert?: boolean } = {},
): Promise<string> {
  let lastError: StorageErrorLike | null = null;

  for (let attempt = 0; attempt <= STORAGE_UPLOAD_RETRY_DELAYS_MS.length; attempt += 1) {
    const { data, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(path, buffer, {
        contentType,
        upsert: options.upsert ?? false,
      });

    if (!error) {
      return data.path;
    }

    lastError = error as StorageErrorLike;
    if (!isRetryableStorageUploadError(lastError) || attempt === STORAGE_UPLOAD_RETRY_DELAYS_MS.length) {
      break;
    }

    const delayMs = STORAGE_UPLOAD_RETRY_DELAYS_MS[attempt];
    console.warn(
      `Storage upload retry ${attempt + 1}/${STORAGE_UPLOAD_RETRY_DELAYS_MS.length} for ${path}: ${describeStorageError(lastError)}`,
    );
    await sleep(delayMs);
  }

  throw new Error(`Storage upload failed: ${lastError ? describeStorageError(lastError) : 'unknown error'}`);
}

/**
 * Delete a file from Supabase Storage.
 */
export async function deleteFile(path: string): Promise<void> {
  const { error } = await supabaseAdmin.storage
    .from(BUCKET)
    .remove([path]);

  if (error) {
    throw new Error(`Storage delete failed: ${error.message}`);
  }
}

/**
 * Delete multiple files from Supabase Storage in a single request.
 */
export async function deleteFiles(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await supabaseAdmin.storage
    .from(BUCKET)
    .remove(paths);

  if (error) {
    throw new Error(`Storage batch delete failed: ${error.message}`);
  }
}

/**
 * Generate a short-lived signed URL for displaying a file (2 hour default).
 * Use this instead of public URLs so the bucket can remain private.
 */
export async function getDisplayUrl(path: string, expiresIn = 7200): Promise<string> {
  const { data, error } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrl(path, expiresIn);

  if (error) {
    throw new Error(`Failed to create display URL: ${error.message}`);
  }
  return data.signedUrl;
}

/**
 * Batch-generate signed display URLs for multiple files in a single request.
 * Returns URLs in the same order as the input paths.
 */
export async function getDisplayUrls(paths: string[], expiresIn = 7200): Promise<string[]> {
  if (paths.length === 0) return [];
  const { data, error } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrls(paths, expiresIn);

  if (error) {
    throw new Error(`Failed to create display URLs: ${error.message}`);
  }
  return data.map((d) => d.signedUrl ?? '');
}

/**
 * Download a private file into memory.
 */
export async function downloadFile(path: string): Promise<{ buffer: Buffer; contentType?: string }> {
  const { data, error } = await supabaseAdmin.storage
    .from(BUCKET)
    .download(path);

  if (error || !data) {
    throw new Error(`Failed to download file: ${error?.message ?? 'missing blob'}`);
  }

  const arrayBuffer = await data.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: data.type || undefined,
  };
}

/**
 * Generate a signed URL for private file access.
 * Pass `download` to set Content-Disposition: attachment (string = custom filename).
 */
export async function getSignedUrl(
  path: string,
  expiresIn = 3600,
  options?: { download?: string | boolean },
): Promise<string> {
  const { data, error } = await supabaseAdmin.storage
    .from(BUCKET)
    .createSignedUrl(path, expiresIn, options);

  if (error) {
    throw new Error(`Failed to create signed URL: ${error.message}`);
  }

  return data.signedUrl;
}

/**
 * Generate capture file path.
 */
export function getCaptureFilePath(userId: string, captureId: string, extension = 'jpg'): string {
  return `captures/${userId}/${captureId}.${extension}`;
}

function isRetryableStorageUploadError(error: StorageErrorLike): boolean {
  const status = typeof error.status === 'number'
    ? error.status
    : typeof error.statusCode === 'number'
      ? error.statusCode
      : typeof error.statusCode === 'string'
        ? Number.parseInt(error.statusCode, 10)
        : Number.NaN;

  if (status === 408 || status === 429 || (status >= 500 && status <= 599)) {
    return true;
  }

  return error.name === 'StorageUnknownError'
    && /Unexpected token|not valid JSON|fetch failed|network|timeout/i.test(error.message ?? '');
}

function describeStorageError(error: StorageErrorLike): string {
  const parts = [
    error.name,
    error.status ? `status=${error.status}` : null,
    error.statusCode ? `statusCode=${error.statusCode}` : null,
    error.message,
    describeOriginalError(error.originalError),
  ].filter(Boolean);

  return parts.join(' ');
}

function describeOriginalError(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const maybeError = error as { name?: unknown; message?: unknown };
  const name = typeof maybeError.name === 'string' ? maybeError.name : null;
  const message = typeof maybeError.message === 'string' ? maybeError.message : null;
  if (!name && !message) return null;
  return `original=${[name, message].filter(Boolean).join(': ')}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Derive the path for the original (pre-C2PA) file from a signed file path.
 * e.g. captures/uid/cid.jpg → captures/uid/cid.original.jpg
 */
export function getOriginalFilePath(signedPath: string): string {
  const dotIdx = signedPath.lastIndexOf('.');
  if (dotIdx === -1) return `${signedPath}.original`;
  return `${signedPath.slice(0, dotIdx)}.original${signedPath.slice(dotIdx)}`;
}

/**
 * Delete all files under a user's captures directory.
 * Lists files in batches and removes them. Errors are logged but not thrown
 * so that account deletion can proceed even if some files fail to delete.
 */
export async function deleteUserFiles(userId: string): Promise<number> {
  const prefix = `captures/${userId}`;
  let deleted = 0;
  let offset = 0;
  const batchSize = 100;

  while (true) {
    const { data, error } = await supabaseAdmin.storage
      .from(BUCKET)
      .list(prefix, { limit: batchSize, offset });

    if (error || !data || data.length === 0) break;

    const paths = data.map((f) => `${prefix}/${f.name}`);
    const { error: removeError } = await supabaseAdmin.storage
      .from(BUCKET)
      .remove(paths);

    if (removeError) {
      console.error(`Failed to delete ${paths.length} files for user ${userId}:`, removeError.message);
    } else {
      deleted += paths.length;
    }

    if (data.length < batchSize) break;
    offset += batchSize;
  }

  return deleted;
}

/**
 * Check whether a file exists in Supabase Storage.
 */
export async function fileExists(path: string): Promise<boolean> {
  const dir = path.substring(0, path.lastIndexOf('/'));
  const filename = path.substring(path.lastIndexOf('/') + 1);
  const { data } = await supabaseAdmin.storage
    .from(BUCKET)
    .list(dir, { search: filename, limit: 1 });
  return (data?.length ?? 0) > 0;
}
