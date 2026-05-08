-- ============================================
-- ProveIT Full Database Schema (combined)
-- ============================================
-- This file combines all migrations (001–007) into a single reference script.
-- Safe to re-run: uses IF NOT EXISTS / IF NOT EXISTS throughout.
-- Paste this into the Supabase SQL Editor to verify or re-apply.

-- ==================== 001: Initial Setup ====================

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'profiles' AND policyname = 'Users can view own profile') THEN
    CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING (auth.uid() = id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'profiles' AND policyname = 'Users can update own profile') THEN
    CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'profiles' AND policyname = 'Service role can manage all profiles') THEN
    CREATE POLICY "Service role can manage all profiles" ON public.profiles FOR ALL USING (auth.role() = 'service_role');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
  device_name TEXT,
  device_model TEXT,
  os_version TEXT,
  app_version TEXT,
  build_number TEXT,
  public_key TEXT,
  registered_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  last_active_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE(user_id, device_id)
);

ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'devices' AND policyname = 'Users can view own devices') THEN
    CREATE POLICY "Users can view own devices" ON public.devices FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'devices' AND policyname = 'Users can insert own devices') THEN
    CREATE POLICY "Users can insert own devices" ON public.devices FOR INSERT WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'devices' AND policyname = 'Users can update own devices') THEN
    CREATE POLICY "Users can update own devices" ON public.devices FOR UPDATE USING (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'devices' AND policyname = 'Users can delete own devices') THEN
    CREATE POLICY "Users can delete own devices" ON public.devices FOR DELETE USING (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'devices' AND policyname = 'Service role can manage all devices') THEN
    CREATE POLICY "Service role can manage all devices" ON public.devices FOR ALL USING (auth.role() = 'service_role');
  END IF;
END $$;

DO $$ BEGIN CREATE TYPE verification_status AS ENUM ('PENDING', 'VERIFIED', 'FAILED', 'EXPIRED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE blockchain_status AS ENUM ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'DISABLED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.captures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.devices(id),
  file_path TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  uploaded_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  signature TEXT NOT NULL,
  signature_algorithm TEXT DEFAULT 'SHA256withECDSA' NOT NULL,
  verified BOOLEAN DEFAULT FALSE NOT NULL,
  verification_status verification_status DEFAULT 'PENDING' NOT NULL,
  c2pa_enabled BOOLEAN DEFAULT TRUE NOT NULL,
  c2pa_manifest_path TEXT,
  c2pa_manifest_hash TEXT,
  c2pa_claim_generator TEXT,
  c2pa_timestamp TIMESTAMPTZ,
  c2pa_cert_issuer TEXT,
  c2pa_ingredients JSONB,
  blockchain_enabled BOOLEAN DEFAULT FALSE NOT NULL,
  blockchain_tx_hash TEXT,
  blockchain_block_num INTEGER,
  blockchain_timestamp TIMESTAMPTZ,
  blockchain_network TEXT,
  blockchain_status blockchain_status DEFAULT 'PENDING' NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS captures_user_id_idx ON public.captures(user_id);
CREATE INDEX IF NOT EXISTS captures_captured_at_idx ON public.captures(captured_at);
CREATE INDEX IF NOT EXISTS captures_verification_status_idx ON public.captures(verification_status);
CREATE INDEX IF NOT EXISTS captures_blockchain_status_idx ON public.captures(blockchain_status);
CREATE INDEX IF NOT EXISTS captures_file_hash_idx ON public.captures(file_hash);
CREATE INDEX IF NOT EXISTS captures_verified_captured_at_idx ON public.captures(verified, captured_at);

ALTER TABLE public.captures ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Users can view own captures') THEN
    CREATE POLICY "Users can view own captures" ON public.captures FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Users can insert own captures') THEN
    CREATE POLICY "Users can insert own captures" ON public.captures FOR INSERT WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Users can delete own captures') THEN
    CREATE POLICY "Users can delete own captures" ON public.captures FOR DELETE USING (auth.uid() = user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Service role can manage all captures') THEN
    CREATE POLICY "Service role can manage all captures" ON public.captures FOR ALL USING (auth.role() = 'service_role');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.verification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id UUID NOT NULL REFERENCES public.captures(id) ON DELETE CASCADE,
  check_name TEXT NOT NULL,
  passed BOOLEAN NOT NULL,
  details JSONB,
  checked_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS verification_logs_capture_id_idx ON public.verification_logs(capture_id);

ALTER TABLE public.verification_logs ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'verification_logs' AND policyname = 'Users can view own verification logs') THEN
    CREATE POLICY "Users can view own verification logs" ON public.verification_logs
      FOR SELECT USING (capture_id IN (SELECT id FROM public.captures WHERE user_id = auth.uid()));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'verification_logs' AND policyname = 'Service role can manage all verification logs') THEN
    CREATE POLICY "Service role can manage all verification logs" ON public.verification_logs
      FOR ALL USING (auth.role() = 'service_role');
  END IF;
END $$;

-- Triggers
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, created_at, updated_at)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1)),
    NOW(),
    NOW()
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS profiles_updated_at ON public.profiles;
CREATE TRIGGER profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Storage bucket (private — files served via signed URLs from the backend)
INSERT INTO storage.buckets (id, name, public)
VALUES ('captures', 'captures', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Users can upload captures') THEN
    CREATE POLICY "Users can upload captures" ON storage.objects
      FOR INSERT WITH CHECK (bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Users can read own captures') THEN
    CREATE POLICY "Users can read own captures" ON storage.objects
      FOR SELECT USING (bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Users can delete own captures') THEN
    CREATE POLICY "Users can delete own captures" ON storage.objects
      FOR DELETE USING (bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]);
  END IF;
END $$;

-- ==================== 002: Attribution ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS attribution_default BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.captures
  ADD COLUMN IF NOT EXISTS show_attribution BOOLEAN NOT NULL DEFAULT FALSE;

-- ==================== 003: Username ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username TEXT UNIQUE;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_idx
  ON public.profiles (LOWER(username));

-- ==================== 004: Change timestamps ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_changed_at TIMESTAMPTZ;

-- ==================== 005: Username changed at ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username_changed_at TIMESTAMPTZ;

-- ==================== Missing: is_anonymous ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_anonymous BOOLEAN NOT NULL DEFAULT FALSE;

-- ==================== 006: Moderation ====================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

ALTER TABLE public.captures
  ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

DO $$ BEGIN
  CREATE TYPE "ModerationTargetType" AS ENUM ('CAPTURE', 'PROFILE');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ModerationReason" AS ENUM ('INAPPROPRIATE', 'SPAM', 'IMPERSONATION', 'COPYRIGHT', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ModerationStatus" AS ENUM ('OPEN', 'REVIEWED', 'DISMISSED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS public.moderation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type "ModerationTargetType" NOT NULL,
  target_id UUID NOT NULL,
  reason "ModerationReason" NOT NULL,
  details TEXT,
  status "ModerationStatus" NOT NULL DEFAULT 'OPEN',
  reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  action_taken TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS moderation_items_status_idx ON public.moderation_items (status);
CREATE INDEX IF NOT EXISTS moderation_items_target_idx ON public.moderation_items (target_type, target_id);
CREATE INDEX IF NOT EXISTS moderation_items_reporter_idx ON public.moderation_items (reporter_id);

-- ==================== 007: Device Attestation ====================

ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS attest_key_id TEXT,
  ADD COLUMN IF NOT EXISTS attest_public_key TEXT,
  ADD COLUMN IF NOT EXISTS attest_counter INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS attested BOOLEAN NOT NULL DEFAULT false;

-- ==================== 008: RLS Hardening ====================

ALTER TABLE public.moderation_items ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'moderation_items' AND policyname = 'Service role can manage all moderation items') THEN
    CREATE POLICY "Service role can manage all moderation items"
      ON public.moderation_items FOR ALL
      USING (auth.role() = 'service_role');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'profiles' AND policyname = 'Service role can insert profiles') THEN
    CREATE POLICY "Service role can insert profiles"
      ON public.profiles FOR INSERT
      WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Users can update own captures') THEN
    CREATE POLICY "Users can update own captures"
      ON public.captures FOR UPDATE
      USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Service role can update capture objects') THEN
    CREATE POLICY "Service role can update capture objects"
      ON storage.objects FOR UPDATE
      USING (bucket_id = 'captures' AND auth.role() = 'service_role');
  END IF;
END $$;

-- ==================== 009: Admin Sessions ====================

CREATE TABLE IF NOT EXISTS public.admin_sessions (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  email TEXT,
  role TEXT NOT NULL,
  supabase_token TEXT NOT NULL,
  csrf_token TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS admin_sessions_user_id_idx ON public.admin_sessions (user_id);
CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON public.admin_sessions (expires_at);

ALTER TABLE public.admin_sessions ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'admin_sessions' AND policyname = 'Service role can manage admin sessions') THEN
    CREATE POLICY "Service role can manage admin sessions"
      ON public.admin_sessions FOR ALL
      USING (auth.role() = 'service_role');
  END IF;
END $$;

-- ==================== 011: Word-code indexed lookup ====================

ALTER TABLE public.captures ADD COLUMN IF NOT EXISTS word_code text;
ALTER TABLE public.captures ADD COLUMN IF NOT EXISTS word_code_version integer NOT NULL DEFAULT 1;
ALTER TABLE public.captures ALTER COLUMN word_code SET NOT NULL;
DROP INDEX IF EXISTS captures_word_code_idx;
CREATE UNIQUE INDEX IF NOT EXISTS captures_word_code_key ON public.captures (word_code);

ALTER TABLE public.captures
  DROP CONSTRAINT IF EXISTS captures_verified_status_consistency;

ALTER TABLE public.captures
  ADD CONSTRAINT captures_verified_status_consistency
  CHECK (verified = (verification_status = 'VERIFIED'));
