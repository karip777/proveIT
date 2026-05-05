const mockDownloadFile = jest.fn();
const mockUploadFile = jest.fn();
const mockHeicConvert = jest.fn();

jest.mock('../../lib/storage', () => ({
  downloadFile: (...args: unknown[]) => mockDownloadFile(...args),
  uploadFile: (...args: unknown[]) => mockUploadFile(...args),
}));

jest.mock('heic-convert', () => ({
  __esModule: true,
  default: (...args: unknown[]) => mockHeicConvert(...args),
}));

import {
  createHeifBrowserDisplayDerivativeFromBuffer,
  getOrCreateHeifBrowserDisplayDerivativePath,
  scheduleHeifBrowserDisplayDerivative,
} from '../../services/browserDisplayDerivative';

async function waitForExpectation(assertion: () => void): Promise<void> {
  const deadline = Date.now() + 1000;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  throw lastError;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDownloadFile.mockResolvedValue({ buffer: Buffer.from('heic-source') });
  mockHeicConvert.mockResolvedValue(Buffer.from('jpeg-display'));
  mockUploadFile.mockResolvedValue('captures/test.display.jpg');
});

describe('browser display derivatives', () => {
  it('skips non-HEIC media', async () => {
    const result = await createHeifBrowserDisplayDerivativeFromBuffer(
      'captures/test.jpg',
      'image/jpeg',
      Buffer.from('jpeg-source'),
    );

    expect(result).toBeNull();
    expect(mockHeicConvert).not.toHaveBeenCalled();
    expect(mockUploadFile).not.toHaveBeenCalled();
  });

  it('converts HEIC buffers and stores a JPEG derivative with upsert', async () => {
    const result = await createHeifBrowserDisplayDerivativeFromBuffer(
      'captures/test.heic',
      'image/heic',
      Buffer.from('heic-source'),
    );

    expect(result).toBe('captures/test.display.jpg');
    expect(mockHeicConvert).toHaveBeenCalledWith({
      buffer: Buffer.from('heic-source'),
      format: 'JPEG',
      quality: 0.82,
    });
    expect(mockUploadFile).toHaveBeenCalledWith(
      Buffer.from('jpeg-display'),
      'captures/test.display.jpg',
      'image/jpeg',
      { upsert: true },
    );
  });

  it('deduplicates concurrent on-demand derivative creation', async () => {
    const [first, second] = await Promise.all([
      getOrCreateHeifBrowserDisplayDerivativePath('captures/concurrent.heic', 'image/heic'),
      getOrCreateHeifBrowserDisplayDerivativePath('captures/concurrent.heic', 'image/heic'),
    ]);

    expect(first).toBe('captures/concurrent.display.jpg');
    expect(second).toBe('captures/concurrent.display.jpg');
    expect(mockDownloadFile).toHaveBeenCalledTimes(1);
    expect(mockHeicConvert).toHaveBeenCalledTimes(1);
    expect(mockUploadFile).toHaveBeenCalledTimes(1);
  });

  it('schedules upload-time derivative generation without awaiting it', async () => {
    scheduleHeifBrowserDisplayDerivative(
      'captures/scheduled.heic',
      'image/heic',
      Buffer.from('scheduled-source'),
    );

    await waitForExpectation(() => {
      expect(mockUploadFile).toHaveBeenCalledWith(
        Buffer.from('jpeg-display'),
        'captures/scheduled.display.jpg',
        'image/jpeg',
        { upsert: true },
      );
    });
  });
});
