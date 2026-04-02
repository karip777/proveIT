import request from 'supertest';
import { prismaMock } from '../helpers/mocks';
import { createPublicTestApp } from '../helpers/app';

const app = createPublicTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GET /lookup', () => {
  it('looks up three-word codes against VERIFIED captures only', async () => {
    prismaMock.capture.findFirst.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    });

    const res = await request(app).get('/lookup').query({ q: 'ocean bright summit' });

    expect(res.status).toBe(303);
    expect(prismaMock.capture.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        wordCode: 'ocean·bright·summit',
        verificationStatus: 'VERIFIED',
      }),
    }));
  });
});
