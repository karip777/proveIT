import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { capturesRouter } from './routes/captures';
import { feedRouter } from './routes/feed';
import { verifyPageRouter, verifyApiRouter } from './routes/verify';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';

const app = express();

// Security middleware
app.use(helmet());
app.use(cors({
  origin: config.nodeEnv === 'development' ? true : config.corsOrigins,  // Allow all origins in development
  credentials: true,
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMaxRequests,
  message: { error: 'Too many requests, please try again later.' },
});
app.use(limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use(requestLogger);

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API routes
const apiRouter = express.Router();
apiRouter.use('/auth', authRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/captures', capturesRouter);
apiRouter.use('/feed', feedRouter);
apiRouter.use('/verify', verifyApiRouter);

app.use('/api/v1', apiRouter);

// Public verification page (HTML, no auth required)
app.use('/verify', verifyPageRouter);

// Error handling
app.use(errorHandler);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Start server - bind to 0.0.0.0 for external access
const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`🚀 ProveIT API server running on http://0.0.0.0:${config.port}`);
  console.log(`📍 Environment: ${config.nodeEnv}`);
  console.log(`📱 For mobile testing, use your Mac's IP address`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

export { app };

