import { config } from '../../config';

function normalizeApiBaseUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveApiBaseUrl(override: string | undefined, requestOrigin: string): string {
  return (
    normalizeApiBaseUrl(override) ||
    normalizeApiBaseUrl(requestOrigin) ||
    normalizeApiBaseUrl(config.appBaseUrl) ||
    'http://localhost:3000'
  );
}

export { normalizeApiBaseUrl, resolveApiBaseUrl };
