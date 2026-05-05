const uploadMock = jest.fn();

jest.mock('../../config', () => ({
  config: {
    supabase: {
      storageBucket: 'captures',
    },
  },
}));

jest.mock('../../lib/supabase', () => ({
  supabaseAdmin: {
    storage: {
      from: jest.fn(() => ({
        upload: uploadMock,
      })),
    },
  },
}));

import { uploadFile } from '../../lib/storage';

describe('storage uploadFile', () => {
  beforeEach(() => {
    uploadMock.mockReset();
  });

  it('retries transient non-JSON storage gateway errors', async () => {
    uploadMock
      .mockResolvedValueOnce({
        data: null,
        error: {
          name: 'StorageUnknownError',
          message: 'Unexpected token \'<\', "<html><h"... is not valid JSON',
        },
      })
      .mockResolvedValueOnce({
        data: { path: 'captures/user/capture.mp4' },
        error: null,
      });

    await expect(uploadFile(Buffer.from('video'), 'captures/user/capture.mp4', 'video/mp4'))
      .resolves
      .toBe('captures/user/capture.mp4');
    expect(uploadMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient storage API errors', async () => {
    uploadMock.mockResolvedValueOnce({
      data: null,
      error: {
        name: 'StorageApiError',
        status: 400,
        statusCode: '400',
        message: 'The resource already exists',
      },
    });

    await expect(uploadFile(Buffer.from('video'), 'captures/user/capture.mp4', 'video/mp4'))
      .rejects
      .toThrow('Storage upload failed: StorageApiError status=400 statusCode=400 The resource already exists');
    expect(uploadMock).toHaveBeenCalledTimes(1);
  });

  it('passes upsert through to Supabase uploads when requested', async () => {
    uploadMock.mockResolvedValueOnce({
      data: { path: 'captures/user/capture.display.jpg' },
      error: null,
    });

    await expect(uploadFile(
      Buffer.from('jpeg'),
      'captures/user/capture.display.jpg',
      'image/jpeg',
      { upsert: true },
    ))
      .resolves
      .toBe('captures/user/capture.display.jpg');

    expect(uploadMock).toHaveBeenCalledWith(
      'captures/user/capture.display.jpg',
      Buffer.from('jpeg'),
      {
        contentType: 'image/jpeg',
        upsert: true,
      },
    );
  });
});
