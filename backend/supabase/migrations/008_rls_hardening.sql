-- RLS hardening: enable RLS on moderation_items and tighten policies

-- ==================== moderation_items ====================
-- Only the backend (service_role) manages the moderation queue.
-- Regular users submit reports through the API, not directly via Supabase client.

ALTER TABLE public.moderation_items ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'moderation_items' AND policyname = 'Service role can manage all moderation items') THEN
    CREATE POLICY "Service role can manage all moderation items"
      ON public.moderation_items FOR ALL
      USING (auth.role() = 'service_role');
  END IF;
END $$;

-- ==================== profiles: add missing INSERT policy ====================
-- The handle_new_user trigger runs as SECURITY DEFINER so it bypasses RLS,
-- but if the backend ever inserts via service_role it's already covered.
-- Add an explicit INSERT policy for completeness.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'profiles' AND policyname = 'Service role can insert profiles') THEN
    CREATE POLICY "Service role can insert profiles"
      ON public.profiles FOR INSERT
      WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;

-- ==================== captures: add UPDATE policy ====================
-- Users should be able to update their own captures (e.g., show_attribution toggle).
-- Service role can already do everything.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'captures' AND policyname = 'Users can update own captures') THEN
    CREATE POLICY "Users can update own captures"
      ON public.captures FOR UPDATE
      USING (auth.uid() = user_id);
  END IF;
END $$;

-- ==================== verification_logs: add INSERT policy ====================
-- Backend inserts verification logs via service_role (already covered by the ALL policy).
-- Explicitly block regular users from inserting logs.
-- No additional policy needed — the existing service_role ALL policy + no user INSERT policy
-- means only service_role can insert, which is correct.

-- ==================== storage.objects: tighten UPDATE policy ====================
-- Prevent users from overwriting/modifying uploaded capture files.
-- No UPDATE policy exists — good. But let's add one for service_role only.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Service role can update capture objects') THEN
    CREATE POLICY "Service role can update capture objects"
      ON storage.objects FOR UPDATE
      USING (bucket_id = 'captures' AND auth.role() = 'service_role');
  END IF;
END $$;
