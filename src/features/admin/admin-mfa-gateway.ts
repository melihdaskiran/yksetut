import type { AuthError } from '@supabase/supabase-js';
import { getBrowserSupabaseClient } from '../rooms/rooms-gateway';

export type AdminMfaState =
  | { status: 'verified' }
  | { status: 'challenge'; factorId: string }
  | { status: 'missing' };

export type AdminTotpEnrollment = { factorId: string; secret: string; qrCode: string };

const rejectedCode = 'Kod doğrulanamadı. Uygulamadaki yeni kodu dene.';
const mfaUnavailable = 'Doğrulama uygulaması şu anda kullanılamıyor.';
const mfaErrors: Readonly<Record<string, string>> = {
  mfa_challenge_expired: 'Doğrulama isteğinin süresi doldu. Yeni bir kodla tekrar dene.',
  mfa_factor_not_found: 'Doğrulama yöntemi bulunamadı. Tekrar giriş yap.',
  mfa_totp_enroll_not_enabled: mfaUnavailable,
  mfa_totp_verify_not_enabled: mfaUnavailable,
  mfa_verification_failed: rejectedCode,
  mfa_verification_rejected: rejectedCode,
  over_request_rate_limit: 'Kısa bir süre bekleyip tekrar dene.',
};

function adminMfa() {
  const client = getBrowserSupabaseClient();
  if (!client) throw new Error('İki adımlı doğrulama bağlantısı kurulamadı.');
  return client.auth.mfa;
}

function toMfaError(error: AuthError, fallback: string) {
  const code = error.code;
  return new Error(code && Object.hasOwn(mfaErrors, code) ? mfaErrors[code] : fallback);
}

async function listFactors(mfa: ReturnType<typeof adminMfa>) {
  const { data, error } = await mfa.listFactors();
  if (error) throw toMfaError(error, 'Doğrulama yöntemleri yüklenemedi. Tekrar dene.');
  return data;
}

export async function getAdminMfaState(): Promise<AdminMfaState> {
  const mfa = adminMfa();
  const { data: assurance, error } = await mfa.getAuthenticatorAssuranceLevel();
  if (error) throw toMfaError(error, 'Oturumun doğrulama düzeyi kontrol edilemedi. Tekrar dene.');
  const { currentLevel } = assurance;
  if (currentLevel !== 'aal1' && currentLevel !== 'aal2') {
    throw new Error('İki adımlı doğrulamayı kullanmak için tekrar giriş yap.');
  }

  const factors = await listFactors(mfa);
  const totp = factors.totp[0];
  if (totp) {
    return currentLevel === 'aal2' ? { status: 'verified' } : { status: 'challenge', factorId: totp.id };
  }
  if (currentLevel === 'aal1' && factors.all.some(factor => factor.status === 'verified')) {
    throw new Error('Bu hesaba kayıtlı doğrulama yöntemi bu ekranda kullanılamıyor.');
  }
  return { status: 'missing' };
}

export async function enrollAdminTotp(): Promise<AdminTotpEnrollment> {
  const { data, error } = await adminMfa().enroll({ factorType: 'totp', issuer: 'ETÜT' });
  if (error) throw toMfaError(error, 'Doğrulama uygulaması kurulamadı. Tekrar dene.');
  const { qr_code: qrCode, secret } = data.totp;
  if (!secret) {
    throw new Error('Doğrulama kurulum bilgileri alınamadı. Tekrar dene.');
  }
  const inlineQrCode = qrCode?.startsWith('data:image/svg+xml;utf-8,') ? qrCode : '';
  return { factorId: data.id, secret, qrCode: inlineQrCode };
}

export async function verifyAdminTotp(factorId: string, code: string): Promise<void> {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('Doğrulama uygulamasındaki altı haneli kodu gir.');
  const { error } = await adminMfa().challengeAndVerify({ factorId, code });
  if (error) throw toMfaError(error, 'İki adımlı doğrulama tamamlanamadı. Tekrar dene.');
}

export async function cancelAdminTotp(factorId: string): Promise<void> {
  const mfa = adminMfa();
  const factors = await listFactors(mfa);
  const pending = factors.all.find(factor => factor.id === factorId);
  if (pending?.factor_type !== 'totp' || pending.status !== 'unverified') return;
  const { error } = await mfa.unenroll({ factorId });
  if (error && error.code !== 'mfa_factor_not_found') {
    throw toMfaError(error, 'Doğrulama kurulumu iptal edilemedi. Tekrar dene.');
  }
}
