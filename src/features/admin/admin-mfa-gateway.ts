import type { AuthError, Factor, Session } from '@supabase/supabase-js';
import { createIsolatedSupabaseAuth } from '../auth/isolated-supabase-auth';
import { getSupabaseConfig } from '../auth/supabase-config';
import { getBrowserSupabaseClient } from '../rooms/rooms-gateway';

export type AdminMfaState =
  | { status: 'verified' }
  | { status: 'challenge'; factorId: string }
  | { status: 'missing'; pendingFactorId?: string };

export type AdminTotpEnrollment = { factorId: string; secret: string; qrCode: string };

const rejectedCode = 'Kod doğrulanamadı. Uygulamadaki yeni kodu dene.';
const mfaUnavailable = 'Doğrulama uygulaması şu anda kullanılamıyor.';
const adminTotpName = 'ETÜT yönetim paneli';
const setupChanged = 'Doğrulama kurulumu değişti. Sayfayı yenileyip tekrar dene.';
const loginRequired = 'İki adımlı doğrulamayı kullanmak için tekrar giriş yap.';
const mfaErrors: Readonly<Record<string, string>> = {
  mfa_challenge_expired: 'Doğrulama isteğinin süresi doldu. Yeni bir kodla tekrar dene.',
  mfa_factor_not_found: 'Doğrulama yöntemi bulunamadı. Tekrar giriş yap.',
  mfa_factor_name_conflict: setupChanged,
  mfa_totp_enroll_not_enabled: mfaUnavailable,
  mfa_totp_verify_not_enabled: mfaUnavailable,
  mfa_verification_failed: rejectedCode,
  mfa_verification_rejected: rejectedCode,
  over_request_rate_limit: 'Kısa bir süre bekleyip tekrar dene.',
  too_many_enrolled_mfa_factors: 'Bu hesap doğrulama yöntemi sınırına ulaştı.',
};

function browserAuth() {
  const client = getBrowserSupabaseClient();
  if (!client) throw new Error('İki adımlı doğrulama bağlantısı kurulamadı.');
  return client.auth;
}

function toMfaError(error: AuthError, fallback: string) {
  const code = error.code;
  return new Error(code && Object.hasOwn(mfaErrors, code) ? mfaErrors[code] : fallback);
}

type SupabaseAuth = ReturnType<typeof createIsolatedSupabaseAuth>;

async function requireAccountSession(auth: SupabaseAuth, accountId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { data, error } = await auth.getSession();
  signal?.throwIfAborted();
  if (error || !data.session || data.session.user.id !== accountId) throw new Error(loginRequired);
  return data.session;
}

type MfaRequest = {
  provider: SupabaseAuth;
  token: string;
  ensureCurrent: () => Promise<Session>;
  signal?: AbortSignal;
};

async function withMfaRequest<T>(
  accountId: string,
  signal: AbortSignal | undefined,
  run: (request: MfaRequest) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const auth = browserAuth();
  const ensureCurrent = () => requireAccountSession(auth, accountId, signal);
  const { access_token: token } = await ensureCurrent();
  signal?.throwIfAborted();
  const config = getSupabaseConfig(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  if (!config) throw new Error('İki adımlı doğrulama bağlantısı kurulamadı.');
  // Bind these requests to this token without letting Auth change the browser's shared session.
  const provider = createIsolatedSupabaseAuth(config, token, signal);
  const value = await run({ provider, token, ensureCurrent, signal }).finally(() => provider.dispose());
  await ensureCurrent();
  signal?.throwIfAborted();
  return value;
}

async function listFactors({ provider, token, signal }: MfaRequest, accountId: string) {
  signal?.throwIfAborted();
  const { data, error } = await provider.getUser(token);
  signal?.throwIfAborted();
  if (error) throw toMfaError(error, 'Doğrulama yöntemleri yüklenemedi. Tekrar dene.');
  if (data.user?.id !== accountId) throw new Error(loginRequired);
  return data.user.factors ?? [];
}

function isPendingAdminTotp(factor: Factor) {
  return factor.factor_type === 'totp' && factor.status === 'unverified' && factor.friendly_name === adminTotpName;
}

async function cancelPendingAdminTotp(request: MfaRequest, accountId: string, factorId: string) {
  const factors = await listFactors(request, accountId);
  const factor = factors.find(entry => entry.id === factorId);
  if (!factor) return true;
  if (!isPendingAdminTotp(factor)) return false;

  await request.ensureCurrent();
  request.signal?.throwIfAborted();
  const { error } = await request.provider.mfa.unenroll({ factorId });
  request.signal?.throwIfAborted();
  if (error && error.code !== 'mfa_factor_not_found') {
    throw toMfaError(error, 'Doğrulama kurulumu iptal edilemedi. Tekrar dene.');
  }
  return true;
}

export async function getAdminMfaState(accountId: string, signal?: AbortSignal): Promise<AdminMfaState> {
  return withMfaRequest(accountId, signal, async request => {
    const { data: assurance, error } = await request.provider.mfa.getAuthenticatorAssuranceLevel(request.token);
    signal?.throwIfAborted();
    if (error) throw toMfaError(error, 'Oturumun doğrulama düzeyi kontrol edilemedi. Tekrar dene.');
    const { currentLevel } = assurance;
    if (currentLevel !== 'aal1' && currentLevel !== 'aal2') throw new Error(loginRequired);

    const factors = await listFactors(request, accountId);
    const totp = factors.find(factor => factor.factor_type === 'totp' && factor.status === 'verified');
    if (totp) {
      return currentLevel === 'aal2' ? { status: 'verified' } : { status: 'challenge', factorId: totp.id };
    }
    if (currentLevel === 'aal1' && factors.some(factor => factor.status === 'verified')) {
      throw new Error('Bu hesaba kayıtlı doğrulama yöntemi bu ekranda kullanılamıyor.');
    }
    const pending = factors.find(isPendingAdminTotp);
    return pending ? { status: 'missing', pendingFactorId: pending.id } : { status: 'missing' };
  });
}

export async function enrollAdminTotp(
  accountId: string,
  pendingFactorId?: string,
  signal?: AbortSignal,
): Promise<AdminTotpEnrollment> {
  return withMfaRequest(accountId, signal, async request => {
    if (pendingFactorId && !await cancelPendingAdminTotp(request, accountId, pendingFactorId)) {
      throw new Error(setupChanged);
    }
    await request.ensureCurrent();
    signal?.throwIfAborted();
    const { data, error } = await request.provider.mfa.enroll({ factorType: 'totp', issuer: 'ETÜT', friendlyName: adminTotpName });
    signal?.throwIfAborted();
    if (error) throw toMfaError(error, 'Doğrulama uygulaması kurulamadı. Tekrar dene.');
    const { qr_code: qrCode, secret } = data.totp;
    if (!secret) throw new Error('Doğrulama kurulum bilgileri alınamadı. Tekrar dene.');
    const inlineQrCode = qrCode?.startsWith('data:image/svg+xml;utf-8,') ? qrCode : '';
    return { factorId: data.id, secret, qrCode: inlineQrCode };
  });
}

export async function verifyAdminTotp(accountId: string, factorId: string, code: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!/^[0-9]{6}$/.test(code)) throw new Error('Doğrulama uygulamasındaki altı haneli kodu gir.');
  const fallback = 'İki adımlı doğrulama tamamlanamadı. Tekrar dene.';
  const challengeId = await withMfaRequest(accountId, signal, async ({ provider }) => {
    const { data, error } = await provider.mfa.challenge({ factorId });
    signal?.throwIfAborted();
    if (error) throw toMfaError(error, fallback);
    return data.id;
  });
  signal?.throwIfAborted();
  const auth = browserAuth();
  await requireAccountSession(auth, accountId, signal);
  signal?.throwIfAborted();
  // The shared SDK installs the elevated session and does not accept a signal for verify.
  const { error } = await auth.mfa.verify({ factorId, challengeId, code });
  signal?.throwIfAborted();
  await requireAccountSession(auth, accountId, signal);
  signal?.throwIfAborted();
  if (error) throw toMfaError(error, fallback);
}

export async function cancelAdminTotp(accountId: string, factorId: string, signal?: AbortSignal): Promise<void> {
  await withMfaRequest(accountId, signal, request => cancelPendingAdminTotp(request, accountId, factorId));
}
