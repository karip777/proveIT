/**
 * Storage Service using Supabase Storage
 */

import { supabaseAdmin } from './supabase';
import { config } from '../config';

const BUCKET = config.supabase.storageBucket;

/**
 * Upload a file to Supabase Storage.
 */
export async function uploadFile(
  buffer: Buffer,
  path: string,
  contentType: string
): Promise<string> {
  const { data, error } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(path, buffer, {
      contentType,
      upsert: false,
    });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  return data.path;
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
