import express, { Request, Response } from 'express';
import request from 'supertest';
import { z } from 'zod';
import { validateRequest } from '../../middleware/validation';
import { errorHandler } from '../../middleware/errorHandler';

const testSchema = z.object({
  body: z.object({
    name: z.string().min(1, 'Name is required'),
    age: z.number().int().positive('Age must be positive'),
  }),
});

function createValidationApp() {
  const app = express();
  app.use(express.json());
  app.post('/test', validateRequest(testSchema), (req: Request, res: Response) => {
    res.json({ ok: true, data: req.body });
  });
  app.use(errorHandler);
  return app;
}

describe('validateRequest middleware', () => {
  const app = createValidationApp();

  it('passes valid requests through', async () => {
    const res = await request(app)
      .post('/test')
      .send({ name: 'Alice', age: 25 });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  it('rejects missing required fields with 422', async () => {
    const res = await request(app)
      .post('/test')
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error).toBe('Validation failed');
    expect(res.body.errors).toBeDefined();
  });

  it('rejects invalid field types', async () => {
    const res = await request(app)
      .post('/test')
      .send({ name: 'Alice', age: -5 });

    expect(res.status).toBe(422);
    expect(res.body.errors).toBeDefined();
  });

  it('includes field-level error messages', async () => {
    const res = await request(app)
      .post('/test')
      .send({ name: '', age: 0 });

    expect(res.status).toBe(422);
    const errorKeys = Object.keys(res.body.errors);
    expect(errorKeys.length).toBeGreaterThan(0);
  });

  it('replaces req.body with validated data', async () => {
    const res = await request(app)
      .post('/test')
      .send({ name: 'Bob', age: 30, extraField: 'ignored' });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Bob');
    expect(res.body.data.age).toBe(30);
  });
});
