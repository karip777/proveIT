import express from 'express';
import request from 'supertest';
import { websiteRouter } from '../../routes/website';

function createWebsiteApp() {
  const app = express();
  app.use((_, res, next) => {
    res.locals.cspNonce = 'test-csp-nonce';
    next();
  });
  app.use(express.urlencoded({ extended: true }));
  app.use('/', websiteRouter);
  return app;
}

describe('GET /app/upload', () => {
  it('serves the browser upload experience with trust-tier guidance', async () => {
    const app = createWebsiteApp();

    const res = await request(app).get('/app/upload');

    expect(res.status).toBe(200);
    expect(res.text).toContain('Browser Upload (Beta)');
    expect(res.text).toContain('Browser uploads are a lower trust tier');
    expect(res.text).toContain('id="emailInput"');
    expect(res.text).toContain('id="passwordInput"');
    expect(res.text).toContain('id="signInButton"');
    expect(res.text).toContain('id="apiBaseUrl"');
    expect(res.text).toContain('id="imageInput"');
    expect(res.text).toContain('id="videoInput"');
    expect(res.text).toContain('id="uploadButton"');
  });

  it('applies api_base_url_override query parameter as the initial API URL', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .query({ api_base_url_override: 'https://staging.example.com' });

    expect(res.status).toBe(200);
    expect(res.text).toContain('https://staging.example.com');
  });

  it('applies supabase_auth_base_override query parameter', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .query({ supabase_auth_base_override: 'https://auth-staging.example.com' });

    expect(res.status).toBe(200);
    expect(res.text).toContain('https://auth-staging.example.com');
  });
});
