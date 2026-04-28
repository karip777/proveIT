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

  it('looks up persisted numeric-suffix word codes', async () => {
    prismaMock.capture.findFirst.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    });

    const res = await request(app).get('/lookup').query({ q: 'psi ridge sgraffito 2' });

    expect(res.status).toBe(303);
    expect(prismaMock.capture.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        wordCode: 'psi·ridge·sgraffito·2',
        verificationStatus: 'VERIFIED',
      }),
    }));
  });
});

describe('GET /api/v1/lookup', () => {
  it('returns a JSON match for a verified lookup query', async () => {
    prismaMock.capture.findFirst.mockResolvedValue({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    });

    const res = await request(app).get('/api/v1/lookup').query({ q: 'ocean bright summit' });

    expect(res.status).toBe(200);
    expect(res.body.match.id).toBe('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(res.body.match.verification_url).toContain('/verify/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  });

  it('returns 404 when no verified capture matches', async () => {
    prismaMock.capture.findFirst.mockResolvedValue(null);
    prismaMock.capture.findMany.mockResolvedValue([]);

    const res = await request(app).get('/api/v1/lookup').query({ q: 'large apple feeder' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No match found');
    expect(res.body.query).toBe('large apple feeder');
  });

  it('keeps legacy null wordCode lookup working for primary three-word codes', async () => {
    prismaMock.capture.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        id: 'legacy-probe',
        fileHash: '26fa8418827440ca47efd9d42fff18d5d46d5a0d6badadd54f3d089fc6b89416',
      });
    prismaMock.capture.findMany.mockResolvedValue([
      {
        id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        fileHash: '26fa8418827440ca47efd9d42fff18d5d46d5a0d6badadd54f3d089fc6b89416',
      },
    ]);

    const res = await request(app).get('/api/v1/lookup').query({ q: 'psi ridge sgraffito' });

    expect(res.status).toBe(200);
    expect(res.body.match.id).toBe('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
    expect(prismaMock.capture.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        wordCode: null,
        verificationStatus: 'VERIFIED',
      }),
    }));
  });
});
