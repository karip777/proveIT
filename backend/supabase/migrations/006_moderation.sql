-- Moderation system: roles, suspension, content hiding, moderation queue

-- Profile: add role and suspension
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

-- Capture: add hidden_at for moderation hiding
ALTER TABLE public.captures
  ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;

-- Moderation enums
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

-- Moderation queue table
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
