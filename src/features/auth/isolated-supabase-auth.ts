import { AuthClient } from '@supabase/supabase-js';
import type { getSupabaseConfig } from './supabase-config';

type SupabaseConfig = NonNullable<ReturnType<typeof getSupabaseConfig>>;
let requestNumber = 0;

export function createIsolatedSupabaseAuth(config: SupabaseConfig, accessToken: string, signal?: AbortSignal) {
  return new AuthClient({
    url: `${config.url}/auth/v1`,
    headers: { apikey: config.key, Authorization: `Bearer ${accessToken}` },
    storageKey: `etut-auth-request-${++requestNumber}`,
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    ...(signal && {
      fetch: (input, init) => {
        signal.throwIfAborted();
        return fetch(input, { ...init, signal });
      },
    }),
  });
}
