import { Router } from 'express';
import { z } from 'zod';
import type { Session } from '@supabase/supabase-js';
import { supabaseAnon } from '../../lib/supabase';
import { config } from '../../config';

export const webappAuthRouter = Router();

const webAuthCredentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(128),
});

const webAuthRefreshSchema = z.object({
  refresh_token: z.string().min(1).max(4096),
});

webappAuthRouter.post('/anonymous', async (_req, res) => {
  const { data, error } = await supabaseAnon.auth.signInAnonymously();
  if (error || !data.session) {
    res.status(401).json({
      error: error?.message || 'Anonymous sign-in is unavailable',
    });
    return;
  }
  res.json({ session: mapWebSession(data.session) });
});

webappAuthRouter.post('/sign-in', async (req, res) => {
  const parsed = webAuthCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sign-in payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.signInWithPassword(parsed.data);
  if (error || !data.session) {
    res.status(401).json({ error: error?.message || 'Sign in failed' });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

webappAuthRouter.post('/sign-up', async (req, res) => {
  const parsed = webAuthCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sign-up payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.signUp({
    ...parsed.data,
    options: {
      emailRedirectTo: `${config.appBaseUrl}/auth/confirmed`,
    },
  });
  if (error) {
    res.status(400).json({ error: error.message || 'Sign up failed' });
    return;
  }

  if (!data.session) {
    res.json({
      session: null,
      needs_confirmation: true,
      message: 'Account created. Check your email to confirm, then sign in.',
    });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

webappAuthRouter.post('/refresh', async (req, res) => {
  const parsed = webAuthRefreshSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid refresh payload' });
    return;
  }

  const { data, error } = await supabaseAnon.auth.refreshSession({
    refresh_token: parsed.data.refresh_token,
  });
  if (error || !data.session) {
    res.status(401).json({ error: error?.message || 'Session refresh failed' });
    return;
  }

  res.json({ session: mapWebSession(data.session) });
});

webappAuthRouter.post('/sign-out', async (_req, res) => {
  res.json({ ok: true });
});

function mapWebSession(session: Session) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    expires_in: session.expires_in,
    user: {
      id: session.user.id,
      email: session.user.email ?? null,
      is_anonymous: session.user.is_anonymous ?? false,
    },
  };
}
