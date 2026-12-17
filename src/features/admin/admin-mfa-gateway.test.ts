import { beforeEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  getClient: vi.fn(),
  mfa: {
    getAuthenticatorAssuranceLevel: vi.fn(),
    listFactors: vi.fn(),
    enroll: vi.fn(),
    challengeAndVerify: vi.fn(),
    unenroll: vi.fn(),
  },
}));

vi.mock('../rooms/rooms-gateway', () => ({ getBrowserSupabaseClient: sdk.getClient }));

import { cancelAdminTotp, enrollAdminTotp, getAdminMfaState, verifyAdminTotp } from './admin-mfa-gateway';

const friendlyName = 'ETÜT yönetim paneli';
const verified = { id: 'registered-factor', factor_type: 'totp', status: 'verified', friendly_name: friendlyName };
const pending = { id: 'pending-factor', factor_type: 'totp', status: 'unverified', friendly_name: friendlyName };
const unnamed = { id: 'unnamed-factor', factor_type: 'totp', status: 'unverified' };
const unrelated = { ...unnamed, id: 'another-app-factor', friendly_name: 'Başka uygulama' };

beforeEach(() => {
  vi.resetAllMocks();
  sdk.getClient.mockReturnValue({ auth: { mfa: sdk.mfa } });
  sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal1' }, error: null });
  sdk.mfa.listFactors.mockResolvedValue({ data: { all: [verified, pending], totp: [verified] }, error: null });
});

describe('Administrator authenticator state', () => {
  it('requires an authenticator verification at AAL1 even with a registered factor', async () => {
    await expect(getAdminMfaState()).resolves.toEqual({ status: 'challenge', factorId: verified.id });
    expect(sdk.mfa.listFactors).toHaveBeenCalledOnce();
    expect(sdk.mfa.enroll).not.toHaveBeenCalled();
  });

  it('requires a currently registered TOTP factor when the session is AAL2', async () => {
    sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: 'aal2' }, error: null });
    await expect(getAdminMfaState()).resolves.toEqual({ status: 'verified' });

    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [] }, error: null });
    await expect(getAdminMfaState()).resolves.toEqual({ status: 'missing' });
    expect(sdk.mfa.listFactors).toHaveBeenCalledTimes(2);
  });

  it('offers enrollment without discarding unnamed or unrelated pending TOTP factors', async () => {
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [unnamed, unrelated], totp: [] }, error: null });
    await expect(getAdminMfaState()).resolves.toEqual({ status: 'missing' });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('offers to restart only the pending ETÜT enrollment', async () => {
    const phone = { ...pending, id: 'phone-factor', factor_type: 'phone' };
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [unnamed, unrelated, phone, pending], totp: [] }, error: null });
    await expect(getAdminMfaState()).resolves.toEqual({ status: 'missing', pendingFactorId: pending.id });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('gives guidance when an existing verified factor needs a different challenge', async () => {
    const phone = { id: 'phone-factor', factor_type: 'phone', status: 'verified' };
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [phone], totp: [] }, error: null });
    await expect(getAdminMfaState()).rejects.toThrow('Bu hesaba kayıtlı doğrulama yöntemi bu ekranda kullanılamıyor.');
  });

  it('rejects a missing session before loading factors', async () => {
    sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({ data: { currentLevel: null }, error: null });
    await expect(getAdminMfaState()).rejects.toThrow('İki adımlı doğrulamayı kullanmak için tekrar giriş yap.');
    expect(sdk.mfa.listFactors).not.toHaveBeenCalled();
  });

  it('fails closed without the configured browser client', async () => {
    sdk.getClient.mockReturnValue(null);
    await expect(getAdminMfaState()).rejects.toThrow('İki adımlı doğrulama bağlantısı kurulamadı.');
    expect(sdk.mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it('translates assurance and factor errors without exposing provider details', async () => {
    const providerError = { data: null, error: { code: 'unknown', message: 'Private provider error' } };
    sdk.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce(providerError);
    await expect(getAdminMfaState()).rejects.toMatchObject({
      message: 'Oturumun doğrulama düzeyi kontrol edilemedi. Tekrar dene.',
    });
    sdk.mfa.listFactors.mockResolvedValueOnce(providerError);
    await expect(getAdminMfaState()).rejects.toMatchObject({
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

    await expect(enrollAdminTotp()).resolves.toEqual({ factorId: pending.id, secret: 'TESTSETUP', qrCode });
    expect(sdk.mfa.enroll).toHaveBeenCalledExactlyOnceWith({ factorType: 'totp', issuer: 'ETÜT', friendlyName });
  });

  it('replaces a still-pending ETÜT factor before enrolling its replacement', async () => {
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [unnamed, unrelated, pending], totp: [] }, error: null });
    sdk.mfa.unenroll.mockResolvedValue({ data: { id: pending.id }, error: null });
    sdk.mfa.enroll.mockResolvedValue({ data: { id: 'new-factor', totp: { secret: 'NEWSETUP' } }, error: null });

    await expect(enrollAdminTotp(pending.id)).resolves.toMatchObject({ factorId: 'new-factor', secret: 'NEWSETUP' });
    expect(sdk.mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: pending.id });
    expect(sdk.mfa.unenroll.mock.invocationCallOrder[0]).toBeLessThan(sdk.mfa.enroll.mock.invocationCallOrder[0]);
  });

  it.each([verified, unnamed, unrelated])('does not replace $id', async factor => {
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [factor], totp: [] }, error: null });
    await expect(enrollAdminTotp(factor.id)).rejects.toThrow('Doğrulama kurulumu değişti.');
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
    expect(sdk.mfa.enroll).not.toHaveBeenCalled();
  });

  it('starts a new enrollment after the old ETÜT factor expires', async () => {
    sdk.mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [] }, error: null });
    sdk.mfa.enroll.mockResolvedValue({ data: { id: 'new-factor', totp: { secret: 'NEWSETUP' } }, error: null });
    await expect(enrollAdminTotp(pending.id)).resolves.toMatchObject({ factorId: 'new-factor' });
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();
  });

  it('offers the manual key when the QR source is not an inline image', async () => {
    sdk.mfa.enroll.mockResolvedValue({
      data: { id: pending.id, totp: { qr_code: 'https://example.test/code', secret: 'TESTSETUP' } },
      error: null,
    });
    await expect(enrollAdminTotp()).resolves.toEqual({ factorId: pending.id, secret: 'TESTSETUP', qrCode: '' });
  });

  it('reports unavailable enrollment data when the SDK provides no setup key', async () => {
    sdk.mfa.enroll.mockResolvedValue({ data: { id: pending.id, totp: { secret: '' } }, error: null });
    await expect(enrollAdminTotp()).rejects.toThrow('Doğrulama kurulum bilgileri alınamadı.');
  });

  it('gives clear feedback when TOTP enrollment is disabled', async () => {
    sdk.mfa.enroll.mockResolvedValue({ data: null, error: { code: 'mfa_totp_enroll_not_enabled' } });
    await expect(enrollAdminTotp()).rejects.toThrow('Doğrulama uygulaması şu anda kullanılamıyor.');
  });

  it('sends an exact six digit string and preserves leading zeroes', async () => {
    sdk.mfa.challengeAndVerify.mockResolvedValue({ data: { access_token: 'fixture' }, error: null });
    await expect(verifyAdminTotp(verified.id, '012345')).resolves.toBeUndefined();
    expect(sdk.mfa.challengeAndVerify).toHaveBeenCalledExactlyOnceWith({ factorId: verified.id, code: '012345' });
  });

  it.each(['12345', '1234567', '123abc'])('does not submit an invalid code %s', async code => {
    await expect(verifyAdminTotp(verified.id, code)).rejects.toThrow('altı haneli kodu gir');
    expect(sdk.mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it('translates a rejected code without exposing provider details', async () => {
    sdk.mfa.challengeAndVerify.mockResolvedValue({
      data: null, error: { code: 'mfa_verification_failed', message: 'Sensitive provider error' },
    });
    await expect(verifyAdminTotp(verified.id, '012345')).rejects.toMatchObject({
      message: 'Kod doğrulanamadı. Uygulamadaki yeni kodu dene.',
    });
  });

  it('cancels only an unverified TOTP factor named by ETÜT', async () => {
    const phone = { ...pending, id: 'phone-factor', factor_type: 'phone' };
    sdk.mfa.listFactors.mockResolvedValue({
      data: { all: [verified, pending, phone, unnamed, unrelated], totp: [verified] }, error: null,
    });
    sdk.mfa.unenroll.mockResolvedValue({ data: { id: pending.id }, error: null });

    await cancelAdminTotp(verified.id);
    await cancelAdminTotp(phone.id);
    await cancelAdminTotp(unnamed.id);
    await cancelAdminTotp(unrelated.id);
    await cancelAdminTotp('absent-factor');
    expect(sdk.mfa.unenroll).not.toHaveBeenCalled();

    await cancelAdminTotp(pending.id);
    expect(sdk.mfa.unenroll).toHaveBeenCalledExactlyOnceWith({ factorId: pending.id });
  });

  it('treats a no-longer-present pending factor as already canceled', async () => {
    sdk.mfa.unenroll.mockResolvedValue({ data: null, error: { code: 'mfa_factor_not_found' } });
    await expect(cancelAdminTotp(pending.id)).resolves.toBeUndefined();
  });

  it('reports a retryable error when cancellation fails', async () => {
    sdk.mfa.unenroll.mockResolvedValue({ data: null, error: { message: 'Sensitive provider error' } });
    await expect(cancelAdminTotp(pending.id)).rejects.toMatchObject({
      message: 'Doğrulama kurulumu iptal edilemedi. Tekrar dene.',
    });
  });
});
