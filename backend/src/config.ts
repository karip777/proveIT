import dotenv from 'dotenv';

dotenv.config();

export const config = {
  // Server
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  appVersion: process.env.APP_VERSION || '1.0.0',
  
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
  maxUploadSizeMb: parseInt(process.env.MAX_UPLOAD_SIZE_MB || '50', 10),
  captureTimestampToleranceSeconds: parseInt(
    process.env.CAPTURE_TIMESTAMP_TOLERANCE_SECONDS || '300',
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

// Validate required config in production
if (config.nodeEnv === 'production') {
  const required = [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'DATABASE_URL',
  ];
  
  const missing = required.filter((key) => !process.env[key]);
  
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}
