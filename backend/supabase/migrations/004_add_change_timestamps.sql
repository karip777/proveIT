-- Track when display name and email were last changed (for rate limiting)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS display_name_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_changed_at TIMESTAMPTZ;
