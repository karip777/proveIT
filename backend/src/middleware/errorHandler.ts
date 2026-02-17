import { Request, Response, NextFunction } from 'express';
import { ApiError } from '../lib/errors';
import { config } from '../config';

/**
 * Global error handling middleware.
 */
export function errorHandler(
  error: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Log error in development
  if (config.nodeEnv === 'development') {
    console.error('Error:', error);
  }
  
  // Handle known API errors
  if (error instanceof ApiError) {
    res.status(error.statusCode).json({
      error: error.message,
      ...(error.details && { errors: error.details }),
    });
    return;
  }
  
  // Handle Prisma errors
  if (error.name === 'PrismaClientKnownRequestError') {
    const prismaError = error as unknown as { code: string; meta?: { target?: string[] } };
    
    if (prismaError.code === 'P2002') {
      const field = prismaError.meta?.target?.[0] || 'field';
      res.status(409).json({
        error: `A record with this ${field} already exists`,
      });
      return;
    }
    
    if (prismaError.code === 'P2025') {
      res.status(404).json({
        error: 'Record not found',
      });
      return;
    }
  }
  
  // Handle multer errors
  if (error.name === 'MulterError') {
    const multerError = error as unknown as { code: string };
    
    if (multerError.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({
        error: 'File too large',
      });
      return;
    }
  }
  
  // Default to 500 for unknown errors
  res.status(500).json({
    error: config.nodeEnv === 'production' 
      ? 'Internal server error' 
      : error.message,
  });
}

