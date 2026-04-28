-- Require the sanitized user-facing word code contract before runtime fallbacks are removed.
ALTER TABLE "captures" ALTER COLUMN "word_code" SET NOT NULL;

DROP INDEX IF EXISTS "captures_word_code_idx";
CREATE UNIQUE INDEX "captures_word_code_key" ON "captures"("word_code");

ALTER TABLE "captures"
  ADD CONSTRAINT "captures_verified_status_consistency"
  CHECK ("verified" = ("verification_status" = 'VERIFIED'::"VerificationStatus"));
