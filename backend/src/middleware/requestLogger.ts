import { Request, Response, NextFunction } from 'express';

/**
 * Request logging middleware.
 */
export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationNs = process.hrtime.bigint() - start;
    const durationMs = Math.round(Number(durationNs) / 1_000_000);

    console.log(JSON.stringify({
      type: 'http_request',
      timestamp: new Date().toISOString(),
      method: req.method,
      path: req.originalUrl || req.path,
      status: res.statusCode,
      duration_ms: durationMs,
      'x-forwarded-for': req.get('x-forwarded-for') || null,
      'user-agent': req.get('user-agent') || null,
      referer: req.get('referer') || null,
    }));
  });
  
  next();
}
