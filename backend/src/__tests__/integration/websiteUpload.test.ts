import vm from 'node:vm';
import express from 'express';
import request from 'supertest';
import { webappRouter } from '../../routes/webapp';

function createWebsiteApp() {
  const app = express();
  app.use((_, res, next) => {
    res.locals.cspNonce = 'test-csp-nonce';
    next();
  });
  app.use(express.urlencoded({ extended: true }));
  app.use('/', webappRouter);
  return app;
}

function extractInlineScript(html: string) {
  const start = html.indexOf('<script nonce=');
  expect(start).toBeGreaterThanOrEqual(0);
  const scriptStart = html.indexOf('>', start);
  const scriptEnd = html.lastIndexOf('</script>');
  expect(scriptStart).toBeGreaterThanOrEqual(0);
  expect(scriptEnd).toBeGreaterThan(scriptStart);
  return html.slice(scriptStart + 1, scriptEnd);
}

describe('GET /app/upload', () => {
  it('redirects desktop browsers to the standard website experience', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .set('User-Agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/');
  });

  it('serves the mobile browser capture experience', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1');

    expect(res.status).toBe(200);
    expect(res.text).toContain('<title>ProveIT</title>');
    expect(res.text).toContain('id="continueAnonButton"');
    expect(res.text).toContain('Get Started');
    expect(res.text).not.toContain('id="toggleAuthButton"');
    expect(res.text).not.toContain('Sign In or Create Account');
    expect(res.text).not.toContain('Browser capture is lower trust than native');
    expect(res.text).not.toContain('id="apiBaseUrl"');
    expect(res.text).toContain('id="captureFileInput"');
    expect(res.text).toContain('id="mediaViewerVerifyButton"');
  });

  it('emits syntactically valid inline app script for mobile browsers', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1');

    expect(res.status).toBe(200);
    const script = extractInlineScript(res.text);
    expect(script).toContain('handleVerifyAndSharePress');
    expect(script).toContain('browser_hash_only');
    expect(script).toContain('Hash-only');
    expect(() => new vm.Script(script)).not.toThrow();
  });

  it('applies api_base_url_override query parameter as the initial API URL', async () => {
    const app = createWebsiteApp();

    const res = await request(app)
      .get('/app/upload')
      .set('User-Agent', 'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0')
      .query({ api_base_url_override: 'https://staging.example.com' });

    expect(res.status).toBe(200);
    expect(res.text).toContain('"https://staging.example.com"');
  });
});
