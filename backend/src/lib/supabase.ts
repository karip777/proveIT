import { createClient, SupabaseClient, User } from '@supabase/supabase-js';
import { config } from '../config';

// Supabase client for server-side operations (with service role key)
// Use this for admin operations that bypass RLS
export const supabaseAdmin = createClient(
  config.supabase.url,
  config.supabase.serviceRoleKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

// Supabase client with anon key (for server-side password verification only).
// persistSession disabled to prevent session accumulation on the server.
export const supabaseAnon = createClient(
  config.supabase.url,
  config.supabase.anonKey,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

/**
 * Create a Supabase client authenticated as a specific user
 */
export function createUserClient(accessToken: string): SupabaseClient {
  return createClient(
    config.supabase.url,
    config.supabase.anonKey,
    {
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
    }
  );
}

/**
 * Verify a Supabase JWT and return the user
 */
export async function verifySupabaseToken(token: string): Promise<User | null> {
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  
  if (error || !user) {
    return null;
  }
  
  return user;
}

/**
 * Get user profile from profiles table
 */
export async function getUserProfile(userId: string) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .single();
  
  if (error) {
    return null;
  }
  
  return data;
}

/**
 * Create or update user profile
 */
export async function upsertUserProfile(
  userId: string,
  profile: { display_name?: string; avatar_url?: string }
) {
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .upsert({
      id: userId,
      ...profile,
      updated_at: new Date().toISOString(),
    })
    .select()
    .single();
  
  if (error) {
    throw error;
  }
  
  return data;
}

export type { User, SupabaseClient };

