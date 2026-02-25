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
 * Get public URL for a file.
 */
export function getPublicUrl(path: string): string {
  const { data } = supabaseAdmin.storage
    .from(BUCKET)
    .getPublicUrl(path);

  return data.publicUrl;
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
