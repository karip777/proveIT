import request from 'supertest';
import { prismaMock } from '../helpers/mocks';
import { createPublicTestApp } from '../helpers/app';

const app = createPublicTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GET /download/:id', () => {
  it('rejects pending captures from the public download route', async () => {
    prismaMock.capture.findUnique.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      filePath: 'captures/test.jpg',
      mimeType: 'image/jpeg',
      fileHash: 'a'.repeat(64),
      verified: true,
      verificationStatus: 'PENDING',
      hiddenAt: null,
    });

    const res = await request(app).get('/download/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');

    expect(res.status).toBe(403);
    expect(res.text).toContain('Only verified captures can be downloaded');
  });
});
