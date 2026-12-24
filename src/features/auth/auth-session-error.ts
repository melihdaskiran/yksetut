import { isAuthError, isAuthRetryableFetchError, isAuthSessionMissingError } from '@supabase/supabase-js';

const missingSessionCodes = new Set([
  'bad_jwt', 'invalid_jwt', 'no_authorization', 'user_not_found', 'session_not_found', 'session_expired',
  'refresh_token_not_found', 'refresh_token_already_used', 'user_banned',
]);

export function isMissingAuthSession(error: unknown): boolean {
  if (!isAuthError(error) || isAuthRetryableFetchError(error)) return false;
  const { code, status } = error;
  if (status === 0 || status === 408 || status === 429 || (status ?? 0) >= 500) return false;
  return isAuthSessionMissingError(error) || (code !== undefined && missingSessionCodes.has(code));
}
