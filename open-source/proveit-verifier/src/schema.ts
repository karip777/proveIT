import { z } from 'zod';

const isoDateString = z.string().datetime({ offset: true });
const nullableIsoDateString = isoDateString.nullable();
const nullableString = z.string().nullable();
const nullableNumber = z.number().nullable();
const nullableBoolean = z.boolean().nullable();

export const publicC2paSchema = z.discriminatedUnion('enabled', [
  z.object({
    enabled: z.literal(false),
  }).passthrough(),
  z.object({
    enabled: z.literal(true),
    claim_generator: nullableString,
    manifest_hash: nullableString,
    cert_issuer: nullableString,
    signed_at: nullableIsoDateString,
    ingredients: z.unknown().optional(),
  }).passthrough(),
]);

export const publicBlockchainSchema = z.object({
  status: z.string(),
  tx_hash: nullableString,
  block_number: nullableNumber,
  network: z.string(),
  explorer_url: nullableString,
  registered_at: nullableIsoDateString,
  on_chain_verified: nullableBoolean,
}).passthrough();

export const publicVerificationCheckSchema = z.object({
  check: z.string(),
  passed: z.boolean(),
  checked_at: isoDateString,
}).passthrough();

export const publicTrustSchema = z.object({
  level: z.string(),
  label: z.string(),
  description: z.string(),
  equivalent_to_native: z.boolean(),
}).passthrough();

export const publicVerificationRecordSchema = z.object({
  id: z.string().uuid(),
  word_code: z.string(),
  file_hash: z.string().regex(/^[0-9a-f]{64}$/i),
  file_url: z.string().url(),
  media_available: z.boolean(),
  file_size: z.number().int().nonnegative(),
  mime_type: z.string(),
  is_video: z.boolean(),
  verified: z.boolean(),
  verification_status: z.string(),
  failure_reason: nullableString.optional(),
  captured_at: isoDateString,
  uploaded_at: isoDateString,
  captured_by: nullableString,
  author_username: nullableString,
  latitude: nullableNumber,
  longitude: nullableNumber,
  depth_capability: nullableString,
  screen_detected: nullableBoolean,
  moire_score: nullableNumber,
  moire_detected: nullableBoolean,
  c2pa: publicC2paSchema,
  blockchain: publicBlockchainSchema,
  verification_checks: z.array(publicVerificationCheckSchema),
  trust: publicTrustSchema,
}).passthrough();

export type PublicVerificationRecord = z.infer<typeof publicVerificationRecordSchema>;
export type PublicC2paInfo = z.infer<typeof publicC2paSchema>;
export type PublicBlockchainInfo = z.infer<typeof publicBlockchainSchema>;
export type PublicVerificationCheck = z.infer<typeof publicVerificationCheckSchema>;
export type PublicTrustInfo = z.infer<typeof publicTrustSchema>;

export function parseVerificationRecord(input: unknown): PublicVerificationRecord {
  return publicVerificationRecordSchema.parse(input);
}
