import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedUrl = '';
let cachedAnonKey = '';
let cachedClient: SupabaseClient | null = null;

/**
 * Returns a configured Supabase client when VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY are both set, or null for local-first standalone mode.
 */
export function getSupabaseClient(): SupabaseClient | null {
  const rawUrl = import.meta.env.VITE_SUPABASE_URL;
  const rawAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

  const url =
    typeof rawUrl === 'string'
      ? rawUrl
          .trim()
          .replace(/\/rest\/v1\/?$/i, '')
          .replace(/\/+$/, '')
      : '';
  const anonKey = typeof rawAnonKey === 'string' ? rawAnonKey.trim() : '';

  if (!url || !anonKey) {
    cachedUrl = '';
    cachedAnonKey = '';
    cachedClient = null;
    return null;
  }

  if (cachedClient && cachedUrl === url && cachedAnonKey === anonKey) {
    return cachedClient;
  }

  cachedUrl = url;
  cachedAnonKey = anonKey;
  cachedClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedClient;
}
