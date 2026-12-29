import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  getClient: vi.fn(),
  createAuthClient: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  dispose: vi.fn(),
  mfa: {
    getAuthenticatorAssuranceLevel: vi.fn(),
    enroll: vi.fn(),
    challenge: vi.fn(),
    verify: vi.fn(),
    unenroll: vi.fn(),
  },
}));

vi.mock('@supabase/supabase-js', () => ({ AuthClient: sdk.createAuthClient }));
vi.mock('../rooms/rooms-gateway', () => ({ getBrowserSupabaseClient: sdk.getClient }));

import { cancelAdminTotp, enrollAdminTotp, getAdminMfaState, verifyAdminTotp } from './admin-mfa-gateway';

const accountId = 'admin-account';
const supabaseUrl = 'https://supabase.example.test';
const publishableKey = 'sb_publishable_test';
const session = { user: { id: accountId }, access_token: 'fixture-admin-token' };
const otherSession = { user: { id: 'other-account' }, access_token: 'fixture-other-token' };
const challenge = { data: { id: 'fixture-challenge' }, error: null };
const missingSession = 'İki adımlı doğrulamayı kullanmak için tekrar giriş yap.';
const friendlyName = 'ETÜT yönetim paneli';
const verified = { id: 'registered-factor', factor_type: 'totp', status: 'verified', friendly_name: friendlyName };
const pending = { id: 'pending-factor', factor_type: 'totp', status: 'unverified', friendly_name: friendlyName };
const unnamed = { id: 'unnamed-factor', factor_type: 'totp', status: 'unverified' };
const unrelated = { ...unnamed, id: 'another-app-factor', friendly_name: 'Başka uygulama' };

function userFactors(factors: Array<typeof unnamed & { friendly_name?: string }>, id = accountId) {
  return { data: { user: { id, factors } }, error: null };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', supabaseUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', publishableKey);
  const { verify, ...providerMfa } = sdk.mfa;
  sdk.getClient.mockReturnValue({ auth: { getSession: sdk.getSession, mfa: { verify } } });
  sdk.createAuthClient.mockImplementation(function () {
    return { getUser: sdk.getUser, dispose: sdk.dispose, mfa: providerMfa };
  });
  sdk.getSession.mockResolvedValue({ data: { session }, error: null });
  sdk.getUser.mockResolvedValue(userFactors([verified, pending]));
  sdk.mfa.challenge.mockResolvedValue(challenge);
  sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Administrator authenticator state', () => {
  it('requires an authenticator verification at AAL1 even with a registered factor', async () => {
    await expect(getAdminMfaState(accountId)).resolves.toEqual({ status: 'challenge', factorId: verified.id });
    expect(sdk.createAuthClient).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      url: `${supabaseUrl}/auth/v1`,
      headers: expect.objectContaining({ apikey: publishableKey, Authorization: `Bearer ${session.access_token}` }),
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    }));
    expect(sdk.getUser).toHaveBeenCalledExactlyOnceWith(session.access_token);
    expect(sdk.mfa.getAuthenticatorAssuranceLevel).toHaveBeenCalledExactlyOnceWith(session.access_token);
    expect(sdk.createAuthClient.mock.calls[0][0]).not.toHaveProperty('fetch');
    expect(sdk.mfa.enroll).not.toHaveBeenCalled();
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it('requires a currently registered TOTP factor when the session is AAL2', async () => {
    sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal2' }, error: null });
    await expect(getAdminMfaState(accountId)).resolves.toEqual({ status: 'verified' });

    sdk.getUser.mockResolvedValue(userFactors([]));
    await expect(getAdminMfaState(accountId)).resolves.toEqual({ status: 'missing' });
    expect(sdk.getUser).toHaveBeenCalledTimes(2);
  });

  it('offers enrollment without discarding unnamed or unrelated pending TOTP factors', async () => {
    sdk.getUser.mockResolvedValue(userFactors([unnamed, unrelated]));
    await expect(getAdminMfaState(accountId)).resolves.toEqual({ status: 'missing' });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('offers to restart only the pending ETÜT enrollment', async () => {
    const phone = { ...pending, id: 'phone-factor', factor_type: 'phone' };
    sdk.getUser.mockResolvedValue(userFactors([unnamed, unrelated, phone, pending]));
    await expect(getAdminMfaState(accountId)).resolves.toEqual({ status: 'missing', pendingFactorId: pending.id });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('gives guidance when an existing verified factor needs a different challenge', async () => {
    const phone = { id: 'phone-factor', factor_type: 'phone', status: 'verified' };
    sdk.getUser.mockResolvedValue(userFactors([phone]));
    await expect(getAdminMfaState(accountId)).rejects.toThrow('Bu hesaba kayıtlı doğrulama yöntemi bu ekranda kullanılamıyor.');
  });

  it('rejects a missing session before loading factors', async () => {
    sdk.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(getAdminMfaState(accountId)).rejects.toThrow(missingSession);
    expect(sdk.getUser).not.toHaveBeenCalled();
    expect(sdk.mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it('starts no MFA operation when another account is active', async () => {
    sdk.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });

    await expect(getAdminMfaState(accountId)).rejects.toThrow(missingSession);
    await expect(enrollAdminTotp(accountId)).rejects.toThrow(missingSession);
    await expect(verifyAdminTotp(accountId, verified.id, '012345')).rejects.toThrow(missingSession);
    await expect(cancelAdminTotp(accountId, pending.id)).rejects.toThrow(missingSession);

    expect(sdk.createAuthClient).not.toHaveBeenCalled();
    expect(sdk.getUser).not.toHaveBeenCalled();
    for (const operation of Object.values(sdk.mfa)) expect(operation).not.toHaveBeenCalled();
  });

  it('starts no auth preflight for an already aborted operation', async () => {
    await expect(getAdminMfaState(accountId, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.getSession).not.toHaveBeenCalled();
    expect(sdk.createAuthClient).not.toHaveBeenCalled();
  });

  it('starts no isolated operation after a pending auth preflight is aborted', async () => {
    const controller = new AbortController();
    const preflight = Promise.withResolvers<unknown>();
    sdk.getSession.mockReturnValueOnce(preflight.promise);

    const outcome = getAdminMfaState(accountId, controller.signal);
    controller.abort();
    preflight.resolve({ data: { session }, error: null });

    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.createAuthClient).not.toHaveBeenCalled();
  });

  it('forwards the MFA operation signal to fetch and stops before factor lookup when aborted', async () => {
    const controller = new AbortController();
    const providerRequest = Promise.withResolvers<Response>();
    const fetching = Promise.withResolvers<void>();
    const fetchMock = vi.fn(() => {
      fetching.resolve();
      return providerRequest.promise;
    });
    vi.stubGlobal('fetch', fetchMock);
    const url = `${supabaseUrl}/auth/v1/user`;
    sdk.mfa.getAuthenticatorAssuranceLevel.mockImplementation(async () => {
      const options = sdk.createAuthClient.mock.calls[0][0];
      await options.fetch(url, { method: 'GET' });
      return { data: { currentLevel: 'aal1' }, error: null };
    });

    const outcome = getAdminMfaState(accountId, controller.signal);
    await fetching.promise;
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(url, { method: 'GET', signal: controller.signal });
    controller.abort();
    providerRequest.resolve(new Response());

    await expect(outcome).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.getUser).not.toHaveBeenCalled();
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it('discards factors when the provider user differs from the expected account', async () => {
    sdk.getUser.mockResolvedValue(userFactors([verified], otherSession.user.id));
    await expect(getAdminMfaState(accountId)).rejects.toThrow(missingSession);
    expect(sdk.getUser).toHaveBeenCalledExactlyOnceWith(session.access_token);
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it('fails closed without the configured browser client', async () => {
    sdk.getClient.mockReturnValue(null);
    await expect(getAdminMfaState(accountId)).rejects.toThrow('İki adımlı doğrulama bağlantısı kurulamadı.');
    expect(sdk.mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it('translates assurance and factor errors without exposing provider details', async () => {
    const providerError = { data: null, error: { code: 'unknown', message: 'Private provider error' } };
    sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce(providerError);
    await expect(getAdminMfaState(accountId)).rejects.toMatchObject({
      message: 'Oturumun doğrulama düzeyi kontrol edilemedi. Tekrar dene.',
    });
    sdk.getUser.mockResolvedValueOnce({ ...providerError, data: { user: null } });
    await expect(getAdminMfaState(accountId)).rejects.toMatchObject({
      message: 'Doğrulama yöntemleri yüklenemedi. Tekrar dene.',
    });
  });
});

describe('Administrator authenticator enrollment and verification', () => {
  it('keeps only the enrollment data required by the local form', async () => {
    const qrCode = 'data:image/svg+xml;utf-8,<svg/>';
    sdk.mfa.enroll.mockResolvedValue({
      data: { id: pending.id, totp: { qr_code: qrCode, secret: 'TESTSETUP', uri: 'otpauth://totp/test' } },
      error: null,
    });

    await expect(enrollAdminTotp(accountId)).resolves.toEqual({ factorId: pending.id, secret: 'TESTSETUP', qrCode });
    expect(sdk.mfa.enroll).toHaveBeenCalledExactlyOnceWith({ factorType: 'totp', issuer: 'ETÜT', friendlyName });
  });

  it('does not return pending enrollment data to a different account', async () => {
    const started = Promise.withResolvers<void>();
    const completion = Promise.withResolvers<unknown>();
    sdk.mfa.enroll.mockImplementation(() => {
      started.resolve();
      return completion.promise;
    });

    const enrollment = enrollAdminTotp(accountId);
    await started.promise;
    sdk.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
    completion.resolve({ data: { id: pending.id, totp: { secret: 'TESTSETUP' } }, error: null });

    await expect(enrollment).rejects.toThrow(missingSession);
  });

  it('discards enrollment data that completes after an operation is aborted', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const completion = Promise.withResolvers<unknown>();
    sdk.mfa.enroll.mockImplementationOnce(() => {
      started.resolve();
      return completion.promise;
    });

    const enrollment = enrollAdminTotp(accountId, undefined, controller.signal);
    await started.promise;
    controller.abort();
    completion.resolve({ data: { id: pending.id, totp: { secret: 'TESTSETUP' } }, error: null });

    await expect(enrollment).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it('replaces a still-pending ETÜT factor before enrolling its replacement', async () => {
    sdk.getUser.mockResolvedValue(userFactors([unnamed, unrelated, pending]));
    sdk.mfa.unenroll.mockResolvedValue({ data: { id: pending.id }, error: null });
    sdk.mfa.enroll.mockResolvedValue({ data: { id: 'new-factor', totp: { secret: 'NEWSETUP' } }, error: null });

    await expect(enrollAdminTotp(accountId, pending.id)).resolves.toMatchObject({ factorId: 'new-factor', secret: 'NEWSETUP' });
    expect(sdk.mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: pending.id });
    expect(sdk.mfa.unenroll.mock.invocationCallOrder[0]).toBeLessThan(sdk.mfa.enroll.mock.invocationCallOrder[0]);
  });

  it('does not create a replacement when a pending restart is aborted during factor removal', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const removal = Promise.withResolvers<unknown>();
    sdk.mfa.unenroll.mockImplementationOnce(() => {
      started.resolve();
      return removal.promise;
    });

    const enrollment = enrollAdminTotp(accountId, pending.id, controller.signal);
    await started.promise;
    controller.abort();
    removal.resolve({ data: { id: pending.id }, error: null });

    await expect(enrollment).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.mfa.enroll).not.toHaveBeenCalled();
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it.each([verified, unnamed, unrelated])('does not replace $id', async factor => {
    sdk.getUser.mockResolvedValue(userFactors([factor]));
    await expect(enrollAdminTotp(accountId, factor.id)).rejects.toThrow('Doğrulama kurulumu değişti.');
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
    expect(sdk.mfa.enroll).not.toHaveBeenCalled();
  });

  it('starts a new enrollment after the old ETÜT factor expires', async () => {
    sdk.getUser.mockResolvedValue(userFactors([]));
    sdk.mfa.enroll.mockResolvedValue({ data: { id: 'new-factor', totp: { secret: 'NEWSETUP' } }, error: null });
    await expect(enrollAdminTotp(accountId, pending.id)).resolves.toMatchObject({ factorId: 'new-factor' });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('offers the manual key when the QR source is not an inline image', async () => {
    sdk.mfa.enroll.mockResolvedValue({
      data: { id: pending.id, totp: { qr_code: 'https://example.test/code', secret: 'TESTSETUP' } },
      error: null,
    });
    await expect(enrollAdminTotp(accountId)).resolves.toEqual({ factorId: pending.id, secret: 'TESTSETUP', qrCode: '' });
  });

  it('reports unavailable enrollment data when the SDK provides no setup key', async () => {
    sdk.mfa.enroll.mockResolvedValue({ data: { id: pending.id, totp: { secret: '' } }, error: null });
    await expect(enrollAdminTotp(accountId)).rejects.toThrow('Doğrulama kurulum bilgileri alınamadı.');
  });

  it('gives clear feedback when TOTP enrollment is disabled', async () => {
    sdk.mfa.enroll.mockResolvedValue({ data: null, error: { code: 'mfa_totp_enroll_not_enabled' } });
    await expect(enrollAdminTotp(accountId)).rejects.toThrow('Doğrulama uygulaması şu anda kullanılamıyor.');
  });

  it('sends an exact six digit string and preserves leading zeroes', async () => {
    sdk.mfa.verify.mockResolvedValue({ data: { access_token: 'verified-fixture', user: session.user }, error: null });
    await expect(verifyAdminTotp(accountId, verified.id, '012345')).resolves.toBeUndefined();
    expect(sdk.mfa.verify).toHaveBeenCalledExactlyOnceWith({ factorId: verified.id, challengeId: challenge.data.id, code: '012345' });
    expect(sdk.mfa.challenge).toHaveBeenCalledExactlyOnceWith({ factorId: verified.id });
  });

  it('stops before code verification if the account changes after the challenge', async () => {
    sdk.mfa.challenge.mockImplementationOnce(async () => {
      sdk.getSession.mockResolvedValue({ data: { session: otherSession }, error: null });
      return challenge;
    });

    await expect(verifyAdminTotp(accountId, verified.id, '012345')).rejects.toThrow(missingSession);
    expect(sdk.mfa.challenge).toHaveBeenCalledExactlyOnceWith({ factorId: verified.id });
    expect(sdk.mfa.verify).not.toHaveBeenCalled();
  });

  it('never submits the code after its pending challenge is aborted', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    const completion = Promise.withResolvers<typeof challenge>();
    sdk.mfa.challenge.mockImplementationOnce(() => {
      started.resolve();
      return completion.promise;
    });

    const verification = verifyAdminTotp(accountId, verified.id, '012345', controller.signal);
    await started.promise;
    controller.abort();
    completion.resolve(challenge);

    await expect(verification).rejects.toMatchObject({ name: 'AbortError' });
    expect(sdk.mfa.verify).not.toHaveBeenCalled();
    expect(sdk.dispose).toHaveBeenCalledOnce();
  });

  it.each(['12345', '1234567', '123abc'])('does not submit an invalid code %s', async code => {
    await expect(verifyAdminTotp(accountId, verified.id, code)).rejects.toThrow('altı haneli kodu gir');
    expect(sdk.mfa.challenge).not.toHaveBeenCalled();
    expect(sdk.mfa.verify).not.toHaveBeenCalled();
  });

  it('translates a rejected code without exposing provider details', async () => {
    sdk.mfa.verify.mockResolvedValue({
      data: null, error: { code: 'mfa_verification_failed', message: 'Sensitive provider error' },
    });
    await expect(verifyAdminTotp(accountId, verified.id, '012345')).rejects.toMatchObject({
      message: 'Kod doğrulanamadı. Uygulamadaki yeni kodu dene.',
    });
  });

  it('cancels only an unverified TOTP factor named by ETÜT', async () => {
    const phone = { ...pending, id: 'phone-factor', factor_type: 'phone' };
    sdk.getUser.mockResolvedValue(userFactors([verified, pending, phone, unnamed, unrelated]));
    sdk.mfa.unenroll.mockResolvedValue({ data: { id: pending.id }, error: null });

    await cancelAdminTotp(accountId, verified.id);
    await cancelAdminTotp(accountId, phone.id);
    await cancelAdminTotp(accountId, unnamed.id);
    await cancelAdminTotp(accountId, unrelated.id);
    await cancelAdminTotp(accountId, 'absent-factor');
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();

    await cancelAdminTotp(accountId, pending.id);
    expect(sdk.mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: pending.id });
  });

  it('treats a no-longer-present pending factor as already canceled', async () => {
    sdk.mfa.unenroll.mockResolvedValue({ data: null, error: { code: 'mfa_factor_not_found' } });
    await expect(cancelAdminTotp(accountId, pending.id)).resolves.toBeUndefined();
  });

  it('reports a retryable error when cancellation fails', async () => {
    sdk.mfa.unenroll.mockResolvedValue({ data: null, error: { message: 'Sensitive provider error' } });
    await expect(cancelAdminTotp(accountId, pending.id)).rejects.toMatchObject({
      message: 'Doğrulama kurulumu iptal edilemedi. Tekrar dene.',
    });
  });
});
