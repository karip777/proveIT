/**
 * Shared mock factories for Prisma and Supabase.
 * Import these in test files that need database/auth mocking.
 */

// ── Prisma mock ──────────────────────────────────────────────────
export const prismaMock = {
  profile: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
  capture: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    deleteMany: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
  space: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  },
  spaceMember: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  },
  spaceCapture: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  },
  device: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  },
  verificationLog: {
    create: jest.fn(),
    createMany: jest.fn(),
    findMany: jest.fn(),
  },
  moderationItem: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
  adminSession: {
    findUnique: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
    update: jest.fn(),
  },
  $transaction: jest.fn((fns: unknown[]) => Promise.all(fns)),
  $queryRaw: jest.fn(),
  $disconnect: jest.fn(),
};

jest.mock('../../lib/prisma', () => ({
  prisma: prismaMock,
}));

// ── Supabase mock ────────────────────────────────────────────────
export const supabaseAdminMock = {
  auth: {
    getUser: jest.fn(),
    admin: {
      deleteUser: jest.fn(),
      updateUserById: jest.fn(),
      getUserById: jest.fn().mockResolvedValue({ data: { user: null }, error: null }),
      signOut: jest.fn(),
    },
  },
  from: jest.fn(() => ({
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: null, error: null }),
  })),
  storage: {
    from: jest.fn(() => ({
      createSignedUrl: jest.fn(),
      getPublicUrl: jest.fn(),
      upload: jest.fn(),
      remove: jest.fn(),
    })),
  },
};

export const supabaseAnonMock = {
  auth: {
    signInWithPassword: jest.fn(),
    signInAnonymously: jest.fn(),
    refreshSession: jest.fn(),
    signUp: jest.fn(),
    signOut: jest.fn(),
  },
};

const mockVerifyToken = jest.fn();
const mockGetUserProfile = jest.fn();
const mockUpsertUserProfile = jest.fn();

jest.mock('../../lib/supabase', () => ({
  supabaseAdmin: supabaseAdminMock,
  supabaseAnon: supabaseAnonMock,
  verifySupabaseToken: mockVerifyToken,
  getUserProfile: mockGetUserProfile,
  upsertUserProfile: mockUpsertUserProfile,
}));

export { mockVerifyToken, mockGetUserProfile, mockUpsertUserProfile };

// ── Storage mock ─────────────────────────────────────────────────
jest.mock('../../lib/storage', () => ({
  downloadFile: jest.fn().mockResolvedValue({
    buffer: Buffer.from('test-image'),
    contentType: 'image/heic',
  }),
  getDisplayUrl: jest.fn().mockResolvedValue('https://cdn.example.com/test.jpg'),
  getDisplayUrls: jest.fn().mockResolvedValue([]),
  getSignedUrl: jest.fn().mockResolvedValue('https://cdn.example.com/signed/test.jpg'),
  uploadFile: jest.fn().mockResolvedValue(undefined),
  deleteFile: jest.fn().mockResolvedValue(undefined),
  deleteFiles: jest.fn().mockResolvedValue(undefined),
  deleteUserFiles: jest.fn().mockResolvedValue(0),
  getCaptureFilePath: jest.fn().mockImplementation((userId: string, captureId: string, extension = 'jpg') => (
    `captures/${userId}/${captureId}.${extension}`
  )),
  getOriginalFilePath: jest.fn().mockImplementation((p: string) => {
    const dot = p.lastIndexOf('.');
    return dot === -1 ? `${p}.original` : `${p.slice(0, dot)}.original${p.slice(dot)}`;
  }),
  fileExists: jest.fn().mockResolvedValue(false),
}));

// ── C2PA mock ───────────────────────────────────────────────────
jest.mock('../../services/c2pa', () => ({
  signAsset: jest.fn(),
  signImage: jest.fn(),
  verifyAsset: jest.fn(),
  verifyImage: jest.fn(),
  isC2PAEnabled: jest.fn().mockReturnValue(false),
}));

// ── App Attest mock ─────────────────────────────────────────────
jest.mock('../../services/appAttest', () => ({
  verifyAttestation: jest.fn(),
  verifyAssertion: jest.fn(),
}));

// ── Play Integrity mock ─────────────────────────────────────────
jest.mock('../../services/playIntegrity', () => ({
  buildAndroidRegistrationRequestHash: jest.fn().mockReturnValue('android-register-hash'),
  buildAndroidUploadRequestHash: jest.fn().mockReturnValue('android-upload-hash'),
  verifyPlayIntegrityToken: jest.fn().mockResolvedValue({
    valid: true,
    detail: 'Play Integrity verdict verified',
  }),
}));

// ── Blockchain mock ─────────────────────────────────────────────
export const blockchainServiceMock = {
  registerCapture: jest.fn().mockResolvedValue({ success: false, error: 'disabled' }),
  registerCaptureBatch: jest.fn().mockResolvedValue({ success: false, error: 'disabled' }),
  verifyOnChain: jest.fn().mockResolvedValue({ exists: false, verified: false }),
  getRecordByCaptureId: jest.fn().mockResolvedValue({ exists: false, verified: false }),
  getStats: jest.fn().mockResolvedValue(null),
  isWriteEnabled: jest.fn().mockReturnValue(false),
  isReadEnabled: jest.fn().mockReturnValue(false),
  getStatus: jest.fn().mockReturnValue({ enabled: false, initialized: false, writeEnabled: false, error: null }),
  getExplorerUrl: jest.fn().mockImplementation((type: string, hash: string) => `https://sepolia.basescan.org/${type}/${hash}`),
  getWalletAddress: jest.fn().mockReturnValue(null),
  isAuthorizedSubmitter: jest.fn().mockResolvedValue(false),
};

jest.mock('../../services/blockchain', () => ({
  blockchainService: blockchainServiceMock,
}));

// ── Browser display derivative mock ──────────────────────────────
export const browserDisplayDerivativeMock = {
  getOrCreateHeifBrowserDisplayDerivativePath: jest.fn().mockResolvedValue('captures/test.display.jpg'),
  scheduleHeifBrowserDisplayDerivative: jest.fn(),
};

jest.mock('../../services/browserDisplayDerivative', () => browserDisplayDerivativeMock);

// ── Image Fingerprint mock ───────────────────────────────────────
export const mockComputePerceptualHash = jest.fn().mockResolvedValue('abcdef0123456789');

jest.mock('../../services/imageFingerprint', () => ({
  computePerceptualHash: (...args: unknown[]) => mockComputePerceptualHash(...args),
  hammingDistance: jest.requireActual('../../services/imageFingerprint').hammingDistance,
  PHASH_MATCH_THRESHOLD: 10,
}));

// ── Email mock ──────────────────────────────────────────────────
export const mockSendSuspensionEmail = jest.fn().mockResolvedValue(true);
export const mockSendUnsuspensionEmail = jest.fn().mockResolvedValue(true);

jest.mock('../../lib/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(true),
  sendSuspensionEmail: mockSendSuspensionEmail,
  sendUnsuspensionEmail: mockSendUnsuspensionEmail,
}));

// ── Helper to create a mock authenticated user ───────────────────
export function mockAuthenticatedUser(overrides: Partial<{
  id: string;
  email: string;
  role: string;
  suspended_at: string | null;
  deleted_at: string | null;
}> = {}) {
  const userId = overrides.id ?? 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const email = overrides.email ?? 'test@example.com';

  mockVerifyToken.mockResolvedValue({
    id: userId,
    email,
    aud: 'authenticated',
  });

  mockGetUserProfile.mockResolvedValue({
    id: userId,
    username: 'testuser',
    display_name: 'Test User',
    avatar_url: null,
    role: overrides.role ?? 'user',
    is_anonymous: false,
    suspended_at: overrides.suspended_at ?? null,
    deleted_at: overrides.deleted_at ?? null,
  });

  return { userId, email };
}
