import dotenv from 'dotenv';

dotenv.config();

const publicAppEnvs = new Set(['local', 'staging', 'production']);

function normalizePublicAppEnv(value: string | undefined): 'local' | 'staging' | 'production' {
  const normalized = value?.trim().toLowerCase();
  if (normalized && publicAppEnvs.has(normalized)) {
    return normalized as 'local' | 'staging' | 'production';
  }
  return 'local';
}

export const config = {
  // Server
  port: Math.min(65535, Math.max(1, parseInt(process.env.PORT || '3000', 10) || 3000)),
  nodeEnv: process.env.NODE_ENV || 'development',
  appVersion: process.env.APP_VERSION || '1.0.0',
  appBaseUrl: process.env.APP_BASE_URL || 'https://proveit-app.com',
  appStoreUrl: process.env.IOS_APP_STORE_URL || 'https://apps.apple.com/us/app/proveit-camera/id6761657598',
  https: {
    enabled: process.env.HTTPS_ENABLED === 'true',
    certPath: process.env.HTTPS_CERT_PATH || '',
    keyPath: process.env.HTTPS_KEY_PATH || '',
  },

  // Public web analytics
  analytics: {
    appEnv: normalizePublicAppEnv(process.env.PUBLIC_APP_ENV),
    posthog: {
      key: process.env.PUBLIC_POSTHOG_KEY?.trim() || '',
      host: (() => {
        const rawHost = process.env.PUBLIC_POSTHOG_HOST?.trim() || 'https://us.i.posthog.com';
        try {
          return new URL(rawHost).origin;
        } catch {
          return 'https://us.i.posthog.com';
        }
      })(),
    },
  },
  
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
    enabled: process.env.C2PA_ENABLED === 'true',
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

  // Play Integrity (Android device/app attestation)
  playIntegrity: {
    enabled: process.env.PLAY_INTEGRITY_ENABLED === 'true',
    packageName: process.env.ANDROID_APP_PACKAGE_NAME || 'com.proveit.app',
    cloudProjectNumber: process.env.PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER || '',
    serviceAccountEmail: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '',
    privateKey: process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(/\\n/g, '\n') || '',
  },

  // Email (SMTP)
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'ProveIT <support@proveit-app.com>',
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

  if (config.c2pa.enabled) {
    const hasBase64 = process.env.C2PA_CERTIFICATE_BASE64 && process.env.C2PA_PRIVATE_KEY_BASE64;
    const hasFiles = config.c2pa.certificatePath && config.c2pa.privateKeyPath;
    if (!hasBase64 && !hasFiles) {
      throw new Error(
        'C2PA_ENABLED=true but no credentials provided. Set either ' +
        'C2PA_CERTIFICATE_BASE64 + C2PA_PRIVATE_KEY_BASE64, or ' +
        'C2PA_CERTIFICATE_PATH + C2PA_PRIVATE_KEY_PATH, or set C2PA_ENABLED=false.'
      );
    }
  }

  if (config.blockchain.enabled) {
    if (!config.blockchain.privateKey || !config.blockchain.contractAddress) {
      throw new Error(
        'BLOCKCHAIN_ENABLED=true but BLOCKCHAIN_PRIVATE_KEY or BLOCKCHAIN_CONTRACT_ADDRESS is missing. ' +
        'Provide both values or set BLOCKCHAIN_ENABLED=false.'
      );
    }
    if (!['base-sepolia', 'base-mainnet'].includes(config.blockchain.network)) {
      throw new Error(
        `Unsupported BLOCKCHAIN_NETWORK=${config.blockchain.network}. ` +
        'Use base-sepolia or base-mainnet.'
      );
    }
    if (config.blockchain.network === 'base-mainnet' && /sepolia/i.test(config.blockchain.rpcUrl)) {
      throw new Error(
        'BLOCKCHAIN_NETWORK=base-mainnet but BLOCKCHAIN_RPC_URL appears to point at Sepolia.'
      );
    }
    if (config.blockchain.network === 'base-sepolia' && /mainnet/i.test(config.blockchain.rpcUrl)) {
      throw new Error(
        'BLOCKCHAIN_NETWORK=base-sepolia but BLOCKCHAIN_RPC_URL appears to point at mainnet.'
      );
    }
  }

  if (config.playIntegrity.enabled) {
    if (
      !config.playIntegrity.cloudProjectNumber
      || !config.playIntegrity.serviceAccountEmail
      || !config.playIntegrity.privateKey
    ) {
      throw new Error(
        'PLAY_INTEGRITY_ENABLED=true but Play Integrity credentials are incomplete. ' +
        'Set PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.'
      );
    }
  }
}
