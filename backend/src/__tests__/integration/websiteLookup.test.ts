import request from 'supertest';
import { prismaMock } from '../helpers/mocks';
import { createPublicTestApp } from '../helpers/app';

const app = createPublicTestApp();

beforeEach(() => {
  jest.clearAllMocks();
});

describe('public agent and crawler documents', () => {
  it('serves llms.txt with canonical verification guidance', async () => {
    const res = await request(app).get('/llms.txt');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('# ProveIT');
    expect(res.text).toContain('/api/v1/verify/{id}');
    expect(res.text).toContain('/llms-full.txt');
  });

  it('serves robots.txt with crawl policy and sitemap location', async () => {
    const res = await request(app).get('/robots.txt');

    expect(res.status).toBe(200);
    expect(res.text).toContain('Allow: /verify/');
    expect(res.text).toContain('Disallow: /api/');
    expect(res.text).toContain('Disallow: /download/');
    expect(res.text).toContain('Sitemap: https://proveit-app.com/sitemap.xml');
  });

  it('serves a sitemap for public static and markdown pages', async () => {
    const res = await request(app).get('/sitemap.xml');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.text).toContain('<loc>https://proveit-app.com/</loc>');
    expect(res.text).toContain('<loc>https://proveit-app.com/privacy.md</loc>');
    expect(res.text).toContain('<loc>https://proveit-app.com/llms.txt</loc>');
  });
});

describe('public markdown pages', () => {
  it('serves explicit markdown alternates for public pages', async () => {
    const res = await request(app).get('/privacy.md');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/markdown');
    expect(res.text).toContain('# ProveIT Privacy Policy');
  });

  it('keeps canonical pages as HTML even when markdown is accepted', async () => {
    const res = await request(app)
      .get('/support')
      .set('Accept', 'text/markdown');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('<title>Support — ProveIT</title>');
    expect(res.text).toContain('href="https://proveit-app.com/support.md"');
  });

  it('keeps canonical pages as HTML for normal browser accepts', async () => {
    const res = await request(app)
      .get('/')
      .set('Accept', 'text/html');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('<link rel="alternate" type="text/markdown"');
    expect(res.text).toContain('href="https://apps.apple.com/us/app/proveit-camera/id6761657598"');
    expect(res.text).toContain('Download for iOS');
  });
});

describe('space invite links', () => {
  it.each([
    '/.well-known/apple-app-site-association',
    '/apple-app-site-association',
  ])('serves production iOS app association metadata for invite universal links at %s', async (path) => {
    const res = await request(app).get(path).set('host', 'proveit-app.com');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.applinks.details[0].appIDs).toContain('TDSBZM3Z79.ltd.proveitapp.ios');
    expect(res.body.applinks.details[0].appIDs).not.toContain('TDSBZM3Z79.ltd.proveitapp.ios.devtest');
    expect(res.body.applinks.details[0].components[0]['/']).toBe('/spaces/invite/*');
  });

  it('serves development iOS app association metadata for dev invite universal links', async () => {
    const res = await request(app)
      .get('/.well-known/apple-app-site-association')
      .set('host', 'dev.proveit-app.com');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.body.applinks.details[0].appIDs).not.toContain('TDSBZM3Z79.ltd.proveitapp.ios');
    expect(res.body.applinks.details[0].appIDs).toContain('TDSBZM3Z79.ltd.proveitapp.ios.devtest');
    expect(res.body.applinks.details[0].components[0]['/']).toBe('/spaces/invite/*');
  });

  it('serves an invite landing page with app and App Store fallbacks', async () => {
    const res = await request(app).get('/spaces/invite/test-token-123');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('proveit://spaces/invite/test-token-123');
    expect(res.text).toContain('https://apps.apple.com/us/app/proveit-camera/id6761657598');
    expect(res.text).toContain('apple-itunes-app');
  });

  it('keeps dev invite landing pages pointed at the dev universal link host', async () => {
    const res = await request(app)
      .get('/spaces/invite/test-token-123')
      .set('host', 'dev.proveit-app.com');

    expect(res.status).toBe(200);
    expect(res.text).toContain('app-argument=https://dev.proveit-app.com/spaces/invite/test-token-123');
  });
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

    const res = await request(app).get('/api/v1/lookup').query({ q: 'large apple feeder' });

    expect(res.status).toBe(404);
    expect(res.body.error).toBe('No match found');
    expect(res.body.query).toBe('large apple feeder');
    expect(prismaMock.capture.findMany).not.toHaveBeenCalled();
  });

  it('does not treat numeric suffixes as three-word codes', async () => {
    prismaMock.capture.findFirst.mockResolvedValue(null);

    const res = await request(app).get('/api/v1/lookup').query({ q: 'ocean bright summit 2' });

    expect(res.status).toBe(404);
  });
});
