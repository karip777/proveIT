import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { config } from './config';
import { prisma } from './lib/prisma';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { capturesRouter } from './routes/captures';
import { feedRouter } from './routes/feed';
import { verifyPageRouter, verifyApiRouter, downloadRouter } from './routes/verify';
import { authorPageRouter } from './routes/author';
import { webappRouter } from './routes/webapp';
import { lookupApiRouter, websiteRouter } from './routes/website';
import { reportRouter, webReportRouter } from './routes/report';
import { searchRouter } from './routes/search';
import { appleAppSiteAssociation, spacesInviteRouter } from './routes/spaces';
import { spacesApiRouter } from './routes/spacesApi';
import { adminRouter } from './routes/admin';
import { adminDashboardRouter } from './routes/adminDashboard';
import { errorHandler } from './middleware/errorHandler';
import { requestLogger } from './middleware/requestLogger';
import { getPostHogCspOrigins } from './lib/analytics';

const app = express();
const isDev = config.nodeEnv === 'development';
const postHogCspOrigins = getPostHogCspOrigins();

// Trust proxy when behind ALB / CloudFront / Cloudflare Tunnel
// Required for express-rate-limit to correctly identify client IPs via X-Forwarded-For
app.set('trust proxy', 1);

// Derive the Supabase storage hostname for CSP
const supabaseHost = config.supabase.url
  ? new URL(config.supabase.url).hostname
  : '';
const supabaseOrigin = supabaseHost ? `https://${supabaseHost}` : '';

// Per-request CSP nonce — allows specific inline scripts while keeping CSP strict
app.use((_req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
});

// Security headers
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          'https://cdn.jsdelivr.net',
          ...postHogCspOrigins.scriptSrc,
          (_req, res) => `'nonce-${(res as express.Response).locals.cspNonce}'`,
        ],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'blob:', 'data:', ...(supabaseOrigin ? [supabaseOrigin] : [])],
        mediaSrc: ["'self'", 'blob:', 'data:', ...(supabaseOrigin ? [supabaseOrigin] : [])],
        connectSrc: [
          "'self'",
          ...(supabaseOrigin ? [supabaseOrigin] : []),
          'https://*.supabase.co',
          ...postHogCspOrigins.connectSrc,
        ],
        workerSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        ...(isDev ? { upgradeInsecureRequests: null } : {}),
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    strictTransportSecurity: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
  })
);

// Permissions-Policy: restrict access to sensitive browser APIs
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  next();
});

// Prevent caching of authenticated API responses
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// CORS — explicit origins always; in development fallback to localhost
app.use(cors({
  origin: config.corsOrigins.length > 0
    ? config.corsOrigins
    : (isDev ? ['http://localhost:3000', 'http://localhost:5173'] : false),
  credentials: true,
}));

// ── Rate limiters ────────────────────────────────────────────────
// Global baseline
const globalLimiter = rateLimit({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMaxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});
app.use(globalLimiter);

// Stricter limits for sensitive endpoints
const uploadLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit exceeded. Try again shortly.' },
});

const authLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many auth requests. Try again shortly.' },
});

const downloadLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Download rate limit exceeded. Try again shortly.' },
});

const lookupLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Lookup rate limit exceeded. Try again shortly.' },
});

const reportLimiter = rateLimit({
  windowMs: 60_000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many reports. Try again shortly.' },
});

const healthLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Health endpoint rate limit exceeded.' },
});

// Body parsing — keep JSON small; uploads use multipart, not JSON
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());

// Request logging
app.use(requestLogger);

// Health check — used by ALB and ECS (dedicated limiter: 60/min)
app.get('/health', healthLimiter, async (_req, res) => {
  let dbStatus = 'ok';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbStatus = 'error';
  }

  const status = dbStatus === 'ok' ? 'ok' : 'degraded';
  const statusCode = dbStatus === 'ok' ? 200 : 503;

  const body: Record<string, unknown> = { status, timestamp: new Date().toISOString() };
  if (isDev) {
    body.version = config.appVersion;
    body.uptime = Math.floor(process.uptime());
    body.database = dbStatus;
  }
  res.status(statusCode).json(body);
});

app.get('/.well-known/apple-app-site-association', (req, res) => {
  res.type('application/json').send(appleAppSiteAssociation(req.hostname));
});

app.get('/apple-app-site-association', (req, res) => {
  res.type('application/json').send(appleAppSiteAssociation(req.hostname));
});

// API routes with per-route rate limiting
const apiRouter = express.Router();
apiRouter.use('/auth', authLimiter, authRouter);
apiRouter.use('/users', authLimiter, usersRouter);
apiRouter.use('/captures', uploadLimiter, capturesRouter);
apiRouter.use('/feed', lookupLimiter, feedRouter);
apiRouter.use('/lookup', lookupLimiter, lookupApiRouter);
apiRouter.use('/verify', lookupLimiter, verifyApiRouter);
apiRouter.use('/report', authLimiter, reportRouter);
apiRouter.use('/search', uploadLimiter, searchRouter);
apiRouter.use('/spaces', authLimiter, spacesApiRouter);
apiRouter.use('/admin', authLimiter, adminRouter);

app.use('/api/v1', apiRouter);

// Public verification page (rate-limited, no auth required)
app.use('/verify', lookupLimiter, verifyPageRouter);

// Public file download (rate-limited, no auth required)
app.use('/download', downloadLimiter, downloadRouter);

// Public author profile page (rate-limited, no auth required)
app.use('/author', lookupLimiter, authorPageRouter);

// Public mobile space invitation links
app.use('/spaces', lookupLimiter, spacesInviteRouter);

// Public web report endpoint (heavily rate-limited)
app.use('/report-content', reportLimiter, webReportRouter);

// Admin dashboard (server-rendered, auth via cookie)
// Login limiter is applied inside adminDashboardRouter to the POST /login route only
app.use('/admin', adminDashboardRouter);

// Mobile webapp experience
app.use('/', webappRouter);

// Public website (landing page, lookup form with rate limiting)
app.use('/lookup', lookupLimiter);
app.use('/', websiteRouter);

// Error handling
app.use(errorHandler);

async function onServerStarted(protocol: 'http' | 'https'): Promise<void> {
  console.log(`ProveIT API running on ${protocol}://0.0.0.0:${config.port} [${config.nodeEnv}]`);
  console.log(
    config.blockchain.enabled
      ? `Blockchain network: ${config.blockchain.network} (batch: ${config.blockchain.batchEnabled ? 'enabled' : 'disabled'})`
      : 'Blockchain network: disabled'
  );

  // Start blockchain batch worker if configured
  if (config.blockchain.enabled && config.blockchain.batchEnabled) {
    const { startBatchWorker } = await import('./services/blockchainBatchWorker');
    startBatchWorker();
  }

  // Start CloudWatch monitoring in production
  const { startMonitoring } = await import('./services/monitoring');
  startMonitoring();
}

function createServer(): http.Server | https.Server {
  if (config.https.enabled) {
    if (!config.https.certPath || !config.https.keyPath) {
      throw new Error('HTTPS_ENABLED=true but HTTPS_CERT_PATH or HTTPS_KEY_PATH is missing.');
    }

    const httpsServer = https.createServer(
      {
        cert: fs.readFileSync(config.https.certPath),
        key: fs.readFileSync(config.https.keyPath),
      },
      app
    );

    httpsServer.listen(config.port, '0.0.0.0', () => {
      void onServerStarted('https');
    });

    return httpsServer;
  }

  const httpServer = app.listen(config.port, '0.0.0.0', () => {
    void onServerStarted('http');
  });

  return httpServer;
}

const server = createServer();

// Graceful shutdown — close HTTP server and DB connections
const shutdown = () => {
  console.log('Shutting down gracefully...');
  server.close(async () => {
    if (config.blockchain.enabled && config.blockchain.batchEnabled) {
      const { stopBatchWorker } = await import('./services/blockchainBatchWorker');
      stopBatchWorker();
    }
    const { stopMonitoring } = await import('./services/monitoring');
    stopMonitoring();
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

export { app };
