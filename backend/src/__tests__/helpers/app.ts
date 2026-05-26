/**
 * Creates the Express app for integration testing via Supertest.
 * Must be imported AFTER mocks are set up.
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import { usersRouter } from '../../routes/users';
import { feedRouter } from '../../routes/feed';
import { downloadRouter, verifyApiRouter, verifyPageRouter } from '../../routes/verify';
import { authRouter } from '../../routes/auth';
import { capturesRouter } from '../../routes/captures';
import { reportRouter, webReportRouter } from '../../routes/report';
import { searchRouter } from '../../routes/search';
import { adminRouter } from '../../routes/admin';
import { lookupApiRouter, websiteRouter } from '../../routes/website';
import { appleAppSiteAssociation, spacesInviteRouter } from '../../routes/spaces';
import { spacesApiRouter } from '../../routes/spacesApi';
import { errorHandler } from '../../middleware/errorHandler';

export function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.use('/api/v1/users', usersRouter);
  app.use('/api/v1/feed', feedRouter);
  app.use('/api/v1/verify', verifyApiRouter);
  app.use('/api/v1/lookup', lookupApiRouter);
  app.use('/api/v1', authRouter);
  app.use('/api/v1/captures', capturesRouter);
  app.use('/api/v1/reports', reportRouter);
  app.use('/report-content', webReportRouter);
  app.use('/api/v1/search', searchRouter);
  app.use('/api/v1/spaces', spacesApiRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use(errorHandler);

  return app;
}

export function createPublicTestApp() {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use((_, res, next) => {
    res.locals.cspNonce = 'test-csp-nonce';
    next();
  });

  app.use('/api/v1/verify', verifyApiRouter);
  app.use('/api/v1/lookup', lookupApiRouter);
  app.use('/verify', verifyPageRouter);
  app.use('/download', downloadRouter);
  app.get('/.well-known/apple-app-site-association', (req, res) => {
    res.type('application/json').send(appleAppSiteAssociation(req.hostname));
  });
  app.get('/apple-app-site-association', (req, res) => {
    res.type('application/json').send(appleAppSiteAssociation(req.hostname));
  });
  app.use('/spaces', spacesInviteRouter);
  app.use('/', websiteRouter);

  app.use(errorHandler);

  return app;
}
