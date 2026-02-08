import { Request, Response, NextFunction } from 'express';
import { config } from '../config';

/**
 * Request logging middleware.
 */
export function requestLogger(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (config.nodeEnv === 'production') {
    // Minimal logging in production
    const start = Date.now();
    
    res.on('finish', () => {
      const duration = Date.now() - start;
      console.log(
        `${req.method} ${req.path} ${res.statusCode} ${duration}ms`
      );
    });
  } else {
    // Detailed logging in development
    const start = Date.now();
    
    console.log(`→ ${req.method} ${req.path}`);
    
    res.on('finish', () => {
      const duration = Date.now() - start;
      console.log(
        `← ${req.method} ${req.path} ${res.statusCode} ${duration}ms`
      );
    });
  }
  
  next();
}

