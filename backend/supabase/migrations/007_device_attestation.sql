-- Device attestation: App Attest (iOS) / Play Integrity (Android)

ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS attest_key_id TEXT,
  ADD COLUMN IF NOT EXISTS attest_public_key TEXT,
  ADD COLUMN IF NOT EXISTS attest_counter INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attested BOOLEAN NOT NULL DEFAULT false;
