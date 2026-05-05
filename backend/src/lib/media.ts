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

const IOS_NATIVE_CAPTURE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/heic',
  'video/quicktime',
  'video/mov',
]);

const ANDROID_NATIVE_CAPTURE_MIME_TYPES = new Set([
  'image/jpeg',
  'video/mp4',
]);

export function getFileExtensionForMimeType(
  mimeType: string,
  fallback = 'bin',
): string {
  return MIME_TYPE_TO_EXTENSION[mimeType.toLowerCase()] || fallback;
}

export function isHeifLikeMimeType(mimeType: string): boolean {
  return mimeType === 'image/heic' || mimeType === 'image/heif';
}

export function getBrowserDisplayDerivativePath(filePath: string): string {
  const dotIdx = filePath.lastIndexOf('.');
  if (dotIdx === -1) return `${filePath}.display.jpg`;
  return `${filePath.slice(0, dotIdx)}.display.jpg`;
}

export function getAllowedNativeCaptureMimeTypes(platform?: string): Set<string> | null {
  const normalizedPlatform = platform?.toLowerCase();

  if (normalizedPlatform === 'ios') {
    return IOS_NATIVE_CAPTURE_MIME_TYPES;
  }

  if (normalizedPlatform === 'android') {
    return ANDROID_NATIVE_CAPTURE_MIME_TYPES;
  }

  return null;
}

export function isAllowedNativeCaptureMimeType(
  platform: string | undefined,
  mimeType: string,
): boolean {
  const allowedMimeTypes = getAllowedNativeCaptureMimeTypes(platform);
  if (!allowedMimeTypes) return false;
  return allowedMimeTypes.has(mimeType.toLowerCase());
}
