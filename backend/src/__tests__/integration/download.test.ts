import request from 'supertest';
import { prismaMock } from '../helpers/mocks';
import { createPublicTestApp } from '../helpers/app';
import { fileExists, getSignedUrl } from '../../lib/storage';

const app = createPublicTestApp();

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.capture.findUnique.mockReset();
  fileExistsMock.mockReset();
  fileExistsMock.mockResolvedValue(false);
  getSignedUrlMock.mockReset();
  getSignedUrlMock.mockResolvedValue('https://cdn.example.com/signed/test.jpg');
});

const fileExistsMock = jest.mocked(fileExists);
const getSignedUrlMock = jest.mocked(getSignedUrl);

describe('GET /download/:id', () => {
  it('prefers the preserved original video when generating verified download links', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      filePath: 'captures/test.mp4',
      mimeType: 'video/mp4',
      fileHash: 'a'.repeat(64),
      wordCode: 'stored·video·code',
      verified: true,
      verificationStatus: 'VERIFIED',
      hiddenAt: null,
    });
    fileExistsMock.mockResolvedValue(true);
    getSignedUrlMock.mockResolvedValue('https://cdn.example.com/signed/test-video.mp4');

    const res = await request(app).get('/download/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://cdn.example.com/signed/test-video.mp4');
    expect(getSignedUrlMock).toHaveBeenCalledWith(
      'captures/test.original.mp4',
      300,
      expect.objectContaining({
        download: expect.stringMatching(/^ProveIT-.*\.mp4$/),
      }),
    );
  });

  it('rejects pending captures from the public download route', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      filePath: 'captures/test.jpg',
      mimeType: 'image/jpeg',
      fileHash: 'a'.repeat(64),
      wordCode: 'stored·photo·code',
      verified: true,
      verificationStatus: 'PENDING',
      hiddenAt: null,
    });

    const res = await request(app).get('/download/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

    expect(res.status).toBe(403);
    expect(res.text).toContain('Only verified captures can be downloaded');
  });

  it('uses the real file extension in the download filename', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      filePath: 'captures/test.mov',
      mimeType: 'video/quicktime',
      fileHash: 'a'.repeat(64),
      wordCode: 'stored·quicktime·code',
      verified: true,
      verificationStatus: 'VERIFIED',
      hiddenAt: null,
    });
    fileExistsMock.mockResolvedValue(false);

    const res = await request(app).get('/download/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

    expect(res.status).toBe(302);
    expect(getSignedUrl).toHaveBeenCalledWith(
      'captures/test.mov',
      300,
      expect.objectContaining({
        download: expect.stringMatching(/^ProveIT-.*\.mov$/),
      }),
    );
  });
});
