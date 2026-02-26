-- Database-backed admin session store.
-- Survives process restarts / deployments and works across multiple ECS containers.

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
