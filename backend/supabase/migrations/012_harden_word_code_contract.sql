-- Harden the public three-word code contract and add minimal versioning.
-- This is intentionally separate from 011 because deployed databases may have
-- already applied 011 before word_code_version existed.

ALTER TABLE public.captures
  ADD COLUMN IF NOT EXISTS word_code_version integer NOT NULL DEFAULT 1;

ALTER TABLE public.captures
  ALTER COLUMN word_code SET NOT NULL;

DROP INDEX IF EXISTS captures_word_code_idx;

CREATE UNIQUE INDEX IF NOT EXISTS captures_word_code_key
  ON public.captures (word_code);

ALTER TABLE public.captures
  DROP CONSTRAINT IF EXISTS captures_verified_status_consistency;

ALTER TABLE public.captures
  ADD CONSTRAINT captures_verified_status_consistency
  CHECK (verified = (verification_status = 'VERIFIED'));
