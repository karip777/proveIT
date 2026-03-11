import dotenv from 'dotenv';

dotenv.config();

export const config = {
  // Server
  port: Math.min(65535, Math.max(1, parseInt(process.env.PORT || '3000', 10) || 3000)),
  nodeEnv: process.env.NODE_ENV || 'development',
  appVersion: process.env.APP_VERSION || '1.0.0',
  appBaseUrl: process.env.APP_BASE_URL || 'https://proveit-app.com',
  
  // CORS
  corsOrigins: process.env.CORS_ORIGINS?.split(',') || ['http://localhost:3000'],
  
  // Supabase
  supabase: {
    url: process.env.SUPABASE_URL || '',
    anonKey: process.env.SUPABASE_ANON_KEY || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    storageBucket: process.env.SUPABASE_STORAGE_BUCKET || 'captures',
  },
  
  // App Settings
  videoUploadEnabled: process.env.VIDEO_UPLOAD_ENABLED === 'true',
  maxUploadSizeMb: Math.min(200, Math.max(1, parseInt(process.env.MAX_UPLOAD_SIZE_MB || '50', 10))),
  captureTimestampFutureToleranceSeconds: parseInt(
    process.env.CAPTURE_TIMESTAMP_FUTURE_TOLERANCE_SECONDS || '300',
    10
  ),
  
  // Rate Limiting
  rateLimitWindowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
  rateLimitMaxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
  
  // C2PA Content Credentials
  c2pa: {
    enabled: process.env.C2PA_ENABLED !== 'false',
    certificatePath: process.env.C2PA_CERTIFICATE_PATH,
    privateKeyPath: process.env.C2PA_PRIVATE_KEY_PATH,
    certificateChainPath: process.env.C2PA_CERTIFICATE_CHAIN_PATH,
    claimGenerator: process.env.C2PA_CLAIM_GENERATOR || 'ProveIT',
  },
  
  // Timestamp Authority (RFC 3161)
  tsa: {
    url: process.env.TSA_URL || 'https://freetsa.org/tsr',
    timeout: parseInt(process.env.TSA_TIMEOUT || '10000', 10),
  },
  
  // App Attest (iOS device attestation)
  appAttest: {
    enabled: process.env.APP_ATTEST_ENABLED === 'true',
    teamId: process.env.APPLE_TEAM_ID || '',
    bundleId: process.env.APPLE_BUNDLE_ID || '',
    get appId(): string {
      return `${config.appAttest.teamId}.${config.appAttest.bundleId}`;
    },
  },

  // Email (SMTP)
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'ProveIT <contact@proveit-app.com>',
  },

  // Blockchain (Base L2)
  blockchain: {
    enabled: process.env.BLOCKCHAIN_ENABLED === 'true',
    network: process.env.BLOCKCHAIN_NETWORK || 'base-sepolia',
    rpcUrl: process.env.BLOCKCHAIN_RPC_URL || 'https://sepolia.base.org',
    privateKey: process.env.BLOCKCHAIN_PRIVATE_KEY,
    contractAddress: process.env.BLOCKCHAIN_CONTRACT_ADDRESS,
    batchEnabled: process.env.BLOCKCHAIN_BATCH_ENABLED === 'true',
    batchSize: parseInt(process.env.BLOCKCHAIN_BATCH_SIZE || '10', 10),
    batchIntervalMs: parseInt(process.env.BLOCKCHAIN_BATCH_INTERVAL_MS || '60000', 10),
  },
};

// Warn if NODE_ENV is not explicitly set
if (!process.env.NODE_ENV) {
  console.warn(
    'WARNING: NODE_ENV is not set. Defaulting to "development". ' +
    'Set NODE_ENV=production in production environments.'
  );
}

// Validate required config in production
if (config.nodeEnv === 'production') {
  const required = [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'DATABASE_URL',
    'CORS_ORIGINS',
    'APP_BASE_URL',
  ];
  
  const missing = required.filter((key) => !process.env[key]);
  
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  // Conditional validation: C2PA certs required when C2PA is enabled
  if (config.c2pa.enabled) {
    if (!config.c2pa.certificatePath || !config.c2pa.privateKeyPath) {
      console.warn(
        'WARNING: C2PA is enabled but certificate/key paths are not set. ' +
        'C2PA signing will fail at runtime. Set C2PA_ENABLED=false or provide paths.'
      );
    }
  }

  // Conditional validation: blockchain credentials when blockchain is enabled
  if (config.blockchain.enabled) {
    if (!config.blockchain.privateKey || !config.blockchain.contractAddress) {
      console.warn(
        'WARNING: Blockchain is enabled but private key or contract address is missing. ' +
        'Blockchain registration will fail at runtime.'
      );
    }
  }
}
