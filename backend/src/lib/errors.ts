/**
 * Custom API error class with status code and optional details.
 */
export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly details?: Record<string, string[]>;
  
  constructor(
    statusCode: number,
    message: string,
    details?: Record<string, string[]>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    this.name = 'ApiError';
    
    // Maintains proper stack trace in V8
    Error.captureStackTrace(this, this.constructor);
  }
  
  static badRequest(message: string, details?: Record<string, string[]>): ApiError {
    return new ApiError(400, message, details);
  }
  
  static unauthorized(message = 'Unauthorized'): ApiError {
    return new ApiError(401, message);
  }
  
  static forbidden(message = 'Forbidden'): ApiError {
    return new ApiError(403, message);
  }
  
  static notFound(message = 'Not found'): ApiError {
    return new ApiError(404, message);
  }
  
  static conflict(message: string): ApiError {
    return new ApiError(409, message);
  }
  
  static validationError(errors: Record<string, string[]>): ApiError {
    return new ApiError(422, 'Validation failed', errors);
  }
  
  static tooManyRequests(message = 'Too many requests'): ApiError {
    return new ApiError(429, message);
  }
  
  static internal(message = 'Internal server error'): ApiError {
    return new ApiError(500, message);
  }
}

