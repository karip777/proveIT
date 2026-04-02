import { getFileExtensionForMimeType } from '../../lib/media';

describe('getFileExtensionForMimeType', () => {
  it('returns the expected extension for supported image types', () => {
    expect(getFileExtensionForMimeType('image/jpeg')).toBe('jpg');
    expect(getFileExtensionForMimeType('image/png')).toBe('png');
    expect(getFileExtensionForMimeType('image/heic')).toBe('heic');
    expect(getFileExtensionForMimeType('image/heif')).toBe('heif');
    expect(getFileExtensionForMimeType('image/webp')).toBe('webp');
  });

  it('returns the expected extension for supported video types', () => {
    expect(getFileExtensionForMimeType('video/mp4')).toBe('mp4');
    expect(getFileExtensionForMimeType('video/quicktime')).toBe('mov');
    expect(getFileExtensionForMimeType('video/mov')).toBe('mov');
  });

  it('normalizes case and falls back when the mime type is unknown', () => {
    expect(getFileExtensionForMimeType('IMAGE/PNG')).toBe('png');
    expect(getFileExtensionForMimeType('application/octet-stream', 'dat')).toBe('dat');
  });
});
