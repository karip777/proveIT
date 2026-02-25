-- ============================================
-- Add attribution columns for author opt-in
-- ============================================

-- Profile-level default: registered users default to showing their name
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS attribution_default BOOLEAN NOT NULL DEFAULT TRUE;

-- Per-capture opt-in: overrides profile default on a capture-by-capture basis
ALTER TABLE public.captures
  ADD COLUMN IF NOT EXISTS show_attribution BOOLEAN NOT NULL DEFAULT FALSE;
