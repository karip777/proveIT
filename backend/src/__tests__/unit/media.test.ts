import {
  getAllowedNativeCaptureMimeTypes,
  getBrowserDisplayDerivativePath,
  getFileExtensionForMimeType,
  isAllowedNativeCaptureMimeType,
  isHeifLikeMimeType,
} from '../../lib/media';

describe('getFileExtensionForMimeType', () => {
  it('returns the expected extension for native image types', () => {
    expect(getFileExtensionForMimeType('image/jpeg')).toBe('jpg');
  });

  it('returns the expected extension for native video types', () => {
    expect(getFileExtensionForMimeType('video/mp4')).toBe('mp4');
    expect(getFileExtensionForMimeType('video/quicktime')).toBe('mov');
    expect(getFileExtensionForMimeType('video/mov')).toBe('mov');
  });

  it('normalizes case and falls back when the mime type is unknown', () => {
    expect(getFileExtensionForMimeType('IMAGE/PNG')).toBe('png');
    expect(getFileExtensionForMimeType('application/octet-stream', 'dat')).toBe('dat');
  });
});

describe('native capture mime policies', () => {
  it('returns the expected allowed mime types for ios and android', () => {
    expect(Array.from(getAllowedNativeCaptureMimeTypes('ios') ?? [])).toEqual([
      'image/jpeg',
      'image/heic',
      'video/quicktime',
      'video/mov',
    ]);
    expect(Array.from(getAllowedNativeCaptureMimeTypes('android') ?? [])).toEqual([
      'image/jpeg',
      'video/mp4',
    ]);
  });

  it('enforces native mime types by platform', () => {
    expect(isAllowedNativeCaptureMimeType('ios', 'image/jpeg')).toBe(true);
    expect(isAllowedNativeCaptureMimeType('ios', 'image/heic')).toBe(true);
    expect(isAllowedNativeCaptureMimeType('ios', 'video/quicktime')).toBe(true);
    expect(isAllowedNativeCaptureMimeType('ios', 'video/mp4')).toBe(false);
    expect(isAllowedNativeCaptureMimeType('android', 'video/mp4')).toBe(true);
    expect(isAllowedNativeCaptureMimeType('android', 'video/quicktime')).toBe(false);
  });
});

describe('browser display derivatives', () => {
  it('identifies HEIC-like image mime types', () => {
    expect(isHeifLikeMimeType('image/heic')).toBe(true);
    expect(isHeifLikeMimeType('image/heif')).toBe(true);
    expect(isHeifLikeMimeType('image/jpeg')).toBe(false);
  });

  it('derives stable JPEG display paths', () => {
    expect(getBrowserDisplayDerivativePath('captures/user/capture.heic'))
      .toBe('captures/user/capture.display.jpg');
    expect(getBrowserDisplayDerivativePath('captures/user/capture'))
      .toBe('captures/user/capture.display.jpg');
  });
});
