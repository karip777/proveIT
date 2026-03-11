import express, { Request, Response, NextFunction } from 'express';
import request from 'supertest';
import { ApiError } from '../../lib/errors';
import { errorHandler } from '../../middleware/errorHandler';

function createErrorApp(error: Error) {
  const app = express();
  app.get('/test', (_req: Request, _res: Response, next: NextFunction) => {
    next(error);
  });
  app.use(errorHandler);
  return app;
}

describe('errorHandler middleware', () => {
  it('returns JSON for ApiError with correct status', async () => {
    const app = createErrorApp(new ApiError(400, 'Bad request'));
    const res = await request(app).get('/test');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Bad request');
  });

  it('includes validation details for 422 errors', async () => {
    const details = { email: ['Required'] };
    const app = createErrorApp(ApiError.validationError(details));
    const res = await request(app).get('/test');
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual(details);
  });

  it('handles Prisma unique constraint violation (P2002)', async () => {
    const prismaError = new Error('Unique constraint') as Error & { code: string; meta: { target: string[] } };
    prismaError.name = 'PrismaClientKnownRequestError';
    prismaError.code = 'P2002';
    prismaError.meta = { target: ['username'] };

    const app = createErrorApp(prismaError);
    const res = await request(app).get('/test');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('username');
  });

  it('handles Prisma record not found (P2025)', async () => {
    const prismaError = new Error('Not found') as Error & { code: string };
    prismaError.name = 'PrismaClientKnownRequestError';
    prismaError.code = 'P2025';

    const app = createErrorApp(prismaError);
    const res = await request(app).get('/test');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Record not found');
  });

  it('handles Prisma validation error', async () => {
    const err = new Error('Invalid UUID');
    err.name = 'PrismaClientValidationError';

    const app = createErrorApp(err);
    const res = await request(app).get('/test');
    expect(res.status).toBe(400);
  });

  it('handles Multer file size error', async () => {
    const err = new Error('File too large') as Error & { code: string };
    err.name = 'MulterError';
    err.code = 'LIMIT_FILE_SIZE';

    const app = createErrorApp(err);
    const res = await request(app).get('/test');
    expect(res.status).toBe(413);
  });

  it('returns 500 for unknown errors', async () => {
    const app = createErrorApp(new Error('Unexpected crash'));
    const res = await request(app).get('/test');
    expect(res.status).toBe(500);
    expect(res.body.error).toBeDefined();
  });
});
