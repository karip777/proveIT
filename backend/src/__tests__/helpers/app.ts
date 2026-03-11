/**
 * Creates the Express app for integration testing via Supertest.
 * Must be imported AFTER mocks are set up.
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import { usersRouter } from '../../routes/users';
import { feedRouter } from '../../routes/feed';
import { verifyApiRouter } from '../../routes/verify';
import { errorHandler } from '../../middleware/errorHandler';

export function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // Mount routes without rate limiting for tests
  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/feed', feedRouter);
  app.use('/api/v1/verify', verifyApiRouter);

  app.use(errorHandler);

  return app;
}
