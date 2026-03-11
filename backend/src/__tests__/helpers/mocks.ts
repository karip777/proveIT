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
    delete: jest.fn(),
    count: jest.fn(),
  },
  device: {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    upsert: jest.fn(),
    delete: jest.fn(),
  },
  verificationLog: {
    create: jest.fn(),
    findMany: jest.fn(),
  },
  moderationItem: {
    create: jest.fn(),
    findUnique: jest.fn(),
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
  getDisplayUrl: jest.fn().mockResolvedValue('https://cdn.example.com/test.jpg'),
  getDisplayUrls: jest.fn().mockResolvedValue([]),
  getSignedUrl: jest.fn().mockResolvedValue('https://cdn.example.com/signed/test.jpg'),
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
