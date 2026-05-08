import express from 'express';
import request from 'supertest';
import { requestLogger } from '../../middleware/requestLogger';

describe('requestLogger', () => {
  const originalConsoleLog = console.log;

  afterEach(() => {
    console.log = originalConsoleLog;
  });

  it('logs structured request details when the response finishes', async () => {
    const logs: string[] = [];
    console.log = jest.fn((message: string) => {
      logs.push(message);
    });

    const app = express();
    app.use(requestLogger);
    app.get('/logged', (_req, res) => {
      res.status(204).send();
    });

    await request(app)
      .get('/logged?source=test')
      .set('x-forwarded-for', '203.0.113.10, 10.0.0.1')
      .set('user-agent', 'ProveIT Test Agent')
      .set('referer', 'https://proveit-app.com/');

    expect(logs).toHaveLength(1);
    const entry = JSON.parse(logs[0]);
    expect(entry).toEqual(expect.objectContaining({
      type: 'http_request',
      method: 'GET',
      path: '/logged?source=test',
      status: 204,
      'x-forwarded-for': '203.0.113.10, 10.0.0.1',
      'user-agent': 'ProveIT Test Agent',
      referer: 'https://proveit-app.com/',
    }));
    expect(typeof entry.duration_ms).toBe('number');
    expect(entry.duration_ms).toBeGreaterThanOrEqual(0);
  });
});
