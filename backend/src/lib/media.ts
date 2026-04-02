const MIME_TYPE_TO_EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/mov': 'mov',
};

export const ALLOWED_CAPTURE_MIME_TYPES = new Set(Object.keys(MIME_TYPE_TO_EXTENSION));

export function getFileExtensionForMimeType(
  mimeType: string,
  fallback = 'bin',
): string {
  return MIME_TYPE_TO_EXTENSION[mimeType.toLowerCase()] || fallback;
}
