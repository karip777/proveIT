-- ============================================
-- ProveIT Supabase Database Setup
-- ============================================
-- Run this in the Supabase SQL Editor to set up your database

-- ==================== Profiles Table ====================
-- This table extends Supabase auth.users with app-specific data
-- Automatically created when a user signs up via trigger

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- Enable RLS
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON public.profiles
  FOR UPDATE USING (auth.uid() = id);

CREATE POLICY "Service role can manage all profiles" ON public.profiles
  FOR ALL USING (auth.role() = 'service_role');

-- ==================== Devices Table ====================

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

-- Enable RLS
ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;

-- Devices policies
CREATE POLICY "Users can view own devices" ON public.devices
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own devices" ON public.devices
  FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own devices" ON public.devices
  FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY "Users can delete own devices" ON public.devices
  FOR DELETE USING (auth.uid() = user_id);

CREATE POLICY "Service role can manage all devices" ON public.devices
  FOR ALL USING (auth.role() = 'service_role');

-- ==================== Captures Table ====================

CREATE TYPE verification_status AS ENUM ('PENDING', 'VERIFIED', 'FAILED', 'EXPIRED');
CREATE TYPE blockchain_status AS ENUM ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'DISABLED');

CREATE TABLE IF NOT EXISTS public.captures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id UUID REFERENCES public.devices(id),
  
  -- File info
  file_path TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  
  -- Timestamps
  captured_at TIMESTAMPTZ NOT NULL,
  uploaded_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  
  -- Verification
  signature TEXT NOT NULL,
  signature_algorithm TEXT DEFAULT 'SHA256withECDSA' NOT NULL,
  verified BOOLEAN DEFAULT FALSE NOT NULL,
  verification_status verification_status DEFAULT 'PENDING' NOT NULL,
  
  -- C2PA
  c2pa_enabled BOOLEAN DEFAULT TRUE NOT NULL,
  c2pa_manifest_path TEXT,
  c2pa_manifest_hash TEXT,
  c2pa_claim_generator TEXT,
  c2pa_timestamp TIMESTAMPTZ,
  c2pa_cert_issuer TEXT,
  c2pa_ingredients JSONB, 
  
  -- Blockchain
  blockchain_enabled BOOLEAN DEFAULT FALSE NOT NULL,
  blockchain_tx_hash TEXT,
  blockchain_block_num INTEGER,
  blockchain_timestamp TIMESTAMPTZ,
  blockchain_network TEXT,
  blockchain_status blockchain_status DEFAULT 'PENDING' NOT NULL,
  
  -- Location
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION
);

-- Indexes
CREATE INDEX captures_user_id_idx ON public.captures(user_id);
CREATE INDEX captures_captured_at_idx ON public.captures(captured_at);
CREATE INDEX captures_verification_status_idx ON public.captures(verification_status);
CREATE INDEX captures_blockchain_status_idx ON public.captures(blockchain_status);
CREATE INDEX captures_file_hash_idx ON public.captures(file_hash);
CREATE INDEX captures_verified_captured_at_idx ON public.captures(verified, captured_at);

-- Enable RLS
ALTER TABLE public.captures ENABLE ROW LEVEL SECURITY;

-- Captures policies
CREATE POLICY "Users can view own captures" ON public.captures
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "Users can insert own captures" ON public.captures
  FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own captures" ON public.captures
  FOR DELETE USING (auth.uid() = user_id);

CREATE POLICY "Service role can manage all captures" ON public.captures
  FOR ALL USING (auth.role() = 'service_role');

-- ==================== Verification Logs Table ====================

CREATE TABLE IF NOT EXISTS public.verification_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id UUID NOT NULL REFERENCES public.captures(id) ON DELETE CASCADE,
  check_name TEXT NOT NULL,
  passed BOOLEAN NOT NULL,
  details JSONB,
  checked_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX verification_logs_capture_id_idx ON public.verification_logs(capture_id);

-- Enable RLS
ALTER TABLE public.verification_logs ENABLE ROW LEVEL SECURITY;

-- Verification logs policies
CREATE POLICY "Users can view own verification logs" ON public.verification_logs
  FOR SELECT USING (
    capture_id IN (SELECT id FROM public.captures WHERE user_id = auth.uid())
  );

CREATE POLICY "Service role can manage all verification logs" ON public.verification_logs
  FOR ALL USING (auth.role() = 'service_role');

-- ==================== Trigger: Auto-create profile on signup ====================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, is_anonymous, created_at, updated_at)
  VALUES (
    NEW.id,
    CASE
      WHEN NEW.email IS NULL OR NEW.email = '' THEN NULL
      ELSE COALESCE(NEW.raw_user_meta_data->>'display_name', split_part(NEW.email, '@', 1))
    END,
    CASE WHEN NEW.email IS NULL OR NEW.email = '' THEN TRUE ELSE FALSE END,
    NOW(),
    NOW()
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Create trigger
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ==================== Trigger: Update updated_at on profiles ====================

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ==================== Storage Bucket ====================
-- NOTE: Storage bucket setup requires the storage schema to exist (Supabase provides this).
-- If running via Supabase CLI, this will work automatically.
-- If running manually, ensure Supabase storage extension is enabled first.

INSERT INTO storage.buckets (id, name, public)
VALUES ('captures', 'captures', true)
ON CONFLICT (id) DO NOTHING;

-- Storage policies: users can upload to their own folder, anyone can read public captures
CREATE POLICY "Users can upload captures" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Users can read own captures" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]
  );

CREATE POLICY "Public read access for captures" ON storage.objects
  FOR SELECT USING (bucket_id = 'captures');

CREATE POLICY "Users can delete own captures" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'captures' AND auth.uid()::text = (storage.foldername(name))[1]
  );

