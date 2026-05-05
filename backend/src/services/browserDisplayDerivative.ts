import heicConvert from 'heic-convert';
import { downloadFile, uploadFile } from '../lib/storage';
import { getBrowserDisplayDerivativePath, isHeifLikeMimeType } from '../lib/media';

const HEIF_BROWSER_JPEG_QUALITY = 0.82;
const heifDerivativeInFlight = new Map<string, Promise<string>>();

async function renderHeifForBrowser(buffer: Buffer): Promise<Buffer> {
  const converted = await heicConvert({
    buffer,
    format: 'JPEG',
    quality: HEIF_BROWSER_JPEG_QUALITY,
  });

  return Buffer.from(converted);
}

export async function createHeifBrowserDisplayDerivativeFromBuffer(
  filePath: string,
  mimeType: string,
  sourceBuffer: Buffer,
): Promise<string | null> {
  if (!isHeifLikeMimeType(mimeType)) return null;

  const derivativePath = getBrowserDisplayDerivativePath(filePath);
  const jpeg = await renderHeifForBrowser(sourceBuffer);
  await uploadFile(jpeg, derivativePath, 'image/jpeg', { upsert: true });
  return derivativePath;
}

export async function getOrCreateHeifBrowserDisplayDerivativePath(
  filePath: string,
  mimeType: string,
): Promise<string | null> {
  if (!isHeifLikeMimeType(mimeType)) return null;

  const derivativePath = getBrowserDisplayDerivativePath(filePath);
  const inFlight = heifDerivativeInFlight.get(filePath);
  if (inFlight) return inFlight;

  const derivativePromise = (async () => {
    const { buffer } = await downloadFile(filePath);
    await createHeifBrowserDisplayDerivativeFromBuffer(filePath, mimeType, buffer);
    return derivativePath;
  })();

  heifDerivativeInFlight.set(filePath, derivativePromise);
  try {
    return await derivativePromise;
  } finally {
    heifDerivativeInFlight.delete(filePath);
  }
}

export function scheduleHeifBrowserDisplayDerivative(
  filePath: string,
  mimeType: string,
  sourceBuffer: Buffer,
): void {
  if (!isHeifLikeMimeType(mimeType)) return;

  setImmediate(() => {
    void createHeifBrowserDisplayDerivativeFromBuffer(filePath, mimeType, sourceBuffer)
      .catch((error) => {
        console.warn('Failed to create HEIC browser display derivative:', error);
      });
  });
}
