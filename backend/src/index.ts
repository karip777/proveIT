import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { capturesRouter } from './routes/captures';
import { feedRouter } from './routes/feed';
import { verifyPageRouter, verifyApiRouter, downloadRouter } from './routes/verify';
import { websiteRouter } from './routes/website';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';

const app = express();

// Derive the Supabase storage hostname for CSP (e.g. "twwloqyceqhzwnqbauhz.supabase.co")
const supabaseHost = config.supabase.url
  ? new URL(config.supabase.url).hostname
  : '';
const supabaseOrigin = supabaseHost ? `https://${supabaseHost}` : '';

// Security middleware – allow Supabase Storage media on server-rendered pages
const isDev = config.nodeEnv === 'development';
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https:'],
        imgSrc: ["'self'", 'data:', ...(supabaseOrigin ? [supabaseOrigin] : [])],
        mediaSrc: ["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])],
        connectSrc: ["'self'", ...(supabaseOrigin ? [supabaseOrigin] : [])],
        fontSrc: ["'self'", 'https:', 'data:'],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        objectSrc: ["'none'"],
        // Disable upgrade-insecure-requests in dev so localhost works over HTTP
        ...(isDev ? { upgradeInsecureRequests: null } : {}),
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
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

// Public file download (original uncompressed file, no auth required)
app.use('/download', downloadRouter);

// Public website (landing page, lookup form)
app.use('/', websiteRouter);

// Error handling
app.use(errorHandler);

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

