// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EmailDeliveryError } from './email-delivery';
import { AuthPage } from './auth-page';
import type { Account } from '../rooms/rooms-gateway';

const mocks = vi.hoisted(() => ({
  query: '',
  router: { replace: vi.fn() },
  getGateway: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => new URLSearchParams(mocks.query),
}));

vi.mock('next/link', () => ({
  default: (props: ComponentProps<'a'>) => <a {...props} />,
}));

vi.mock('../rooms/rooms-gateway', () => ({
  getRoomsGateway: mocks.getGateway,
}));

const invite = 'b'.repeat(48);
const account = { id: 'student-1', email: 'melih@example.com' };

function makeGateway(initialAccount: Account | null = null) {
  let accountChanged: ((account: Account | null) => void) | undefined;
  let recovery: ((accountId: string) => void) | undefined;
  const unsubscribeAccount = vi.fn();
  const unsubscribeRecovery = vi.fn();
  const gateway = {
    getAccount: vi.fn().mockResolvedValue(initialAccount),
    authenticate: vi.fn().mockResolvedValue('signed-in'),
    resendConfirmation: vi.fn().mockResolvedValue(undefined),
    requestPasswordReset: vi.fn().mockResolvedValue(undefined),
    updatePassword: vi.fn().mockResolvedValue(undefined),
    subscribeAccount: vi.fn((listener: (account: Account | null) => void) => {
      accountChanged = listener;
      return unsubscribeAccount;
    }),
    subscribeRecovery: vi.fn((listener: (accountId: string) => void) => {
      recovery = listener;
      return unsubscribeRecovery;
    }),
  };

  mocks.getGateway.mockReturnValue(gateway);
  return {
    gateway,
    emitAccount: (next: Account | null) => accountChanged?.(next),
    emitRecovery: (accountId = account.id) => recovery?.(accountId),
    unsubscribeAccount,
    unsubscribeRecovery,
  };
}

function submitRecovery(password = 'gece-odasi') {
  fireEvent.change(screen.getByLabelText('Yeni şifre'), { target: { value: password } });
  fireEvent.change(screen.getByLabelText('Yeni şifreyi doğrula'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Şifreyi güncelle' }));
}

beforeEach(() => {
  sessionStorage.clear();
  mocks.query = '';
  mocks.router.replace.mockReset();
  mocks.getGateway.mockReset();
  window.history.replaceState(null, '', '/');
});

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('AuthPage', () => {
  it('keeps the invite on account links and redirects an existing verified account', async () => {
    const { gateway, unsubscribeAccount } = makeGateway(account);
    mocks.query = `davet=${invite}`;
    const { unmount } = render(<AuthPage mode="sign-in" />);

    expect(screen.getByRole('link', { name: 'Salona dön' }).getAttribute('href')).toBe(`/salon?davet=${invite}`);
    expect(screen.getByRole('link', { name: 'Üye ol' }).getAttribute('href')).toBe(`/uye-ol?davet=${invite}`);
    expect(screen.getByRole('link', { name: 'Şifremi unuttum' }).getAttribute('href')).toBe(`/sifremi-unuttum?davet=${invite}`);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith(`/salon?davet=${invite}`));
    expect(gateway.subscribeAccount).toHaveBeenCalledOnce();
    unmount();
    expect(unsubscribeAccount).toHaveBeenCalledOnce();
  });

  it('treats the failed confirmation hint only as guidance and requires password verification before resend', async () => {
    const { gateway } = makeGateway();
    mocks.query = 'onay=gecersiz&email=private@example.test&error_description=private&davet=' + invite;
    gateway.authenticate.mockRejectedValueOnce(new EmailDeliveryError('unconfirmed'));
    render(<AuthPage mode="sign-in" />);
    await screen.findByText('Onay bağlantısı geçersiz');
    const email = screen.getByRole<HTMLInputElement>('textbox', { name: 'E-posta' });
    expect(email.value).toBe('');
    expect(screen.queryByText(/private/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Onay e-postasını tekrar iste/ })).toBeNull();
    expect(gateway.authenticate).not.toHaveBeenCalled();
    expect(gateway.resendConfirmation).not.toHaveBeenCalled();
    fireEvent.change(email, { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.submit(email.form!);
    const resend = await screen.findByRole('button', { name: /Onay e-postasını tekrar iste/ });
    expect(screen.queryByText('Onay bağlantısı geçersiz')).toBeNull();
    await act(async () => { fireEvent.click(resend); });
    expect(gateway.resendConfirmation).toHaveBeenCalledExactlyOnceWith(account.email, invite);
  });

  it('keeps the selected salon theme on the account screen', async () => {
    makeGateway();
    localStorage.setItem('etut-theme', 'north');
    try {
      const { container } = render(<AuthPage mode="sign-up" />);
      await waitFor(() => expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'E-posta' }).disabled).toBe(false));
      expect(container.querySelector<HTMLElement>('.auth-shell')?.style.getPropertyValue('--et-accent')).toBe('#51f3c4');
    } finally {
      localStorage.removeItem('etut-theme');
    }
  });

  it('shows a helpful unavailable state without sending credentials', async () => {
    mocks.getGateway.mockReturnValue(null);
    render(<AuthPage mode="sign-in" />);
    expect((await screen.findByText(/Hesap bağlantısı henüz kurulmadı/)).getAttribute('role')).toBe('status');
    expect((screen.getByRole('textbox', { name: 'E-posta' }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Giriş yap' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'Salona dön' }).getAttribute('href')).toBe('/salon');
  });

  it('supports retrying a session check and forwards the exact password on login', async () => {
    const { gateway } = makeGateway();
    gateway.getAccount.mockRejectedValueOnce(new Error('Oturum doğrulanamadı.'));
    gateway.authenticate.mockRejectedValueOnce(new Error('Şifre yanlış.'));
    render(<AuthPage mode="sign-in" />);

    expect((await screen.findByRole('alert')).textContent).toBe('Oturum doğrulanamadı.');
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    const email = await screen.findByRole('textbox', { name: 'E-posta' }) as HTMLInputElement;
    await waitFor(() => expect(email.disabled).toBe(false));

    const password = screen.getByLabelText('Şifre') as HTMLInputElement;
    fireEvent.change(email, { target: { value: '  melih@example.com ' } });
    fireEvent.change(password, { target: { value: '  örnek şifre  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Şifreyi göster' }));
    expect(password.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    expect(gateway.authenticate).toHaveBeenCalledExactlyOnceWith('sign-in', 'melih@example.com', '  örnek şifre  ', null);
    expect(password.type).toBe('password');
    expect((await screen.findByRole('alert')).textContent).toBe('Şifre yanlış.');

    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith('/salon'));
  });

  it('allows a fresh sign-in after a failed session check and only redirects after authentication', async () => {
    const { gateway } = makeGateway();
    mocks.query = `davet=${invite}`;
    gateway.getAccount.mockRejectedValue(new Error('Oturum kontrol edilemedi.'));
    gateway.authenticate.mockRejectedValueOnce(new Error('E-posta adresi veya şifre yanlış.'));
    render(<AuthPage mode="sign-in" />);

    fireEvent.click(await screen.findByRole('button', { name: 'E-posta ve şifreyle giriş yap' }));
    expect(gateway.authenticate).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('E-posta'), { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'yanlış-şifre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    expect((await screen.findByRole('alert')).textContent).toBe('E-posta adresi veya şifre yanlış.');
    expect(mocks.router.replace).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    expect(gateway.authenticate).toHaveBeenLastCalledWith('sign-in', account.email, 'gece-odasi', invite);
    await waitFor(() => expect(mocks.router.replace).toHaveBeenCalledExactlyOnceWith(`/salon?davet=${invite}`));
  });

  it.each(['reset', 'forgot', 'sign-up'] as const)('keeps a failed %s check closed', async mode => {
    const { gateway } = makeGateway();
    gateway.getAccount.mockRejectedValueOnce(new Error('Oturum kontrol edilemedi.'));
    render(<AuthPage mode={mode} />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'E-posta ve şifreyle giriş yap' })).toBeNull();
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
  });

  it('shows signup confirmation and preserves the signed-up invite', async () => {
    const { gateway } = makeGateway();
    gateway.authenticate.mockResolvedValue('confirm-email');
    mocks.query = `davet=${invite}`;
    render(<AuthPage mode="sign-up" />);
    const email = screen.getByRole('textbox', { name: 'E-posta' }) as HTMLInputElement;
    await waitFor(() => expect(email.disabled).toBe(false));
    expect(screen.getByRole('link', { name: /Aydınlatma metnini aç/ }).getAttribute('href')).toBe('/gizlilik');

    fireEvent.change(email, { target: { value: 'melih@example.com' } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.change(screen.getByLabelText('Kullanıcı adı'), { target: { value: 'Ogrenci_17' } });
    fireEvent.change(screen.getByLabelText('Yaş'), { target: { value: '17' } });
    const checkbox = screen.getByRole('checkbox', { name: /aydınlatma metnini okudum/ });
    expect(checkbox.getAttribute('aria-required')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Hesap oluştur' }));
    expect(gateway.authenticate).not.toHaveBeenCalled();
    const acknowledgementError = screen.getByRole('alert');
    expect(acknowledgementError.textContent).toContain('kutucuğu işaretle');
    expect(document.activeElement).toBe(checkbox);
    expect(checkbox.getAttribute('aria-describedby')).toBe(acknowledgementError.id);
    fireEvent.click(screen.getByText('Kişisel verilerin işlenmesine ilişkin aydınlatma metnini okudum.'));
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hesap oluştur' }));
    expect(gateway.authenticate).toHaveBeenCalledExactlyOnceWith('sign-up', 'melih@example.com', 'gece-odasi', invite, {
      username: 'ogrenci_17', age: 17, noticeVersion: '2026-12-03',
    });
    expect((await screen.findByRole('status')).textContent).toContain('melih@example.com');
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Girişe dön' }).getAttribute('href')).toBe(`/giris?davet=${invite}`);
  });

  it('prevents repeated signup while the email service is limited and keeps the completed form', async () => {
    const { gateway } = makeGateway();
    gateway.authenticate.mockRejectedValueOnce(new EmailDeliveryError('rate-limit')).mockResolvedValueOnce('confirm-email');
    render(<AuthPage mode="sign-up" />);
    const email = screen.getByRole<HTMLInputElement>('textbox', { name: 'E-posta' });
    await waitFor(() => expect(email.disabled).toBe(false));
    fireEvent.change(email, { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.change(screen.getByLabelText('Kullanıcı adı'), { target: { value: 'student' } });
    fireEvent.change(screen.getByLabelText('Yaş'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('checkbox'));
    vi.useFakeTimers();
    const form = email.form!;
    await act(async () => { fireEvent.submit(form); });
    expect(screen.getByRole('alert').textContent).toContain('gönderim sınırına');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Tekrar dene/ }).disabled).toBe(true);
    fireEvent.submit(form);
    expect(gateway.authenticate).toHaveBeenCalledTimes(1);
    expect(email.value).toBe(account.email);
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('true');
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(gateway.authenticate).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.submit(form); });
    const resend = screen.getByRole<HTMLButtonElement>('button', { name: /Onay e-postasını tekrar iste/ });
    expect(resend.disabled).toBe(true);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(gateway.resendConfirmation).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(resend); });
    expect(gateway.resendConfirmation).toHaveBeenCalledExactlyOnceWith(account.email, null);
    expect(resend.disabled).toBe(true);
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('allows a manual resend only for the submitted unconfirmed account and keeps its invite', async () => {
    const { gateway } = makeGateway();
    mocks.query = 'davet=' + invite;
    gateway.authenticate.mockRejectedValueOnce(new EmailDeliveryError('unconfirmed'));
    gateway.resendConfirmation.mockRejectedValueOnce(new EmailDeliveryError('rate-limit'));
    render(<AuthPage mode="sign-in" />);
    const email = screen.getByRole<HTMLInputElement>('textbox', { name: 'E-posta' });
    await waitFor(() => expect(email.disabled).toBe(false));
    fireEvent.change(email, { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.submit(email.form!);
    const resend = await screen.findByRole<HTMLButtonElement>('button', { name: /Onay e-postasını tekrar iste/ });
    expect(gateway.resendConfirmation).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(resend); });
    expect(gateway.resendConfirmation).toHaveBeenCalledExactlyOnceWith(account.email, invite);
    expect(resend.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Giriş yap' }).disabled).toBe(false);
    fireEvent.change(email, { target: { value: 'another@example.test' } });
    expect(screen.queryByRole('button', { name: /Onay e-postasını tekrar iste/ })).toBeNull();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('retains the confirmation pause across screens without storing an email or blocking sign-in', async () => {
    const { gateway } = makeGateway();
    gateway.authenticate.mockRejectedValueOnce(new EmailDeliveryError('unconfirmed'));
    sessionStorage.setItem('etut-confirmation-until', String(Date.now() + 30_000));
    render(<AuthPage mode="sign-in" />);
    const email = screen.getByRole<HTMLInputElement>('textbox', { name: 'E-posta' });
    await waitFor(() => expect(email.disabled).toBe(false));
    fireEvent.change(email, { target: { value: account.email } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.submit(email.form!);
    const resend = await screen.findByRole<HTMLButtonElement>('button', { name: /Onay e-postasını tekrar iste/ });
    expect(resend.disabled).toBe(true);
    expect(JSON.stringify(sessionStorage)).not.toContain(account.email);
    expect(gateway.resendConfirmation).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Giriş yap' }).disabled).toBe(false);
  });

  it('rejects a non-ASCII username even when native form validation is bypassed', async () => {
    const { gateway } = makeGateway();
    render(<AuthPage mode="sign-up" />);
    const email = screen.getByRole('textbox', { name: 'E-posta' }) as HTMLInputElement;
    await waitFor(() => expect(email.disabled).toBe(false));

    fireEvent.change(email, { target: { value: 'melih@example.com' } });
    fireEvent.change(screen.getByLabelText('Şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.change(screen.getByLabelText('Kullanıcı adı'), { target: { value: 'Kullanici' } });
    fireEvent.change(screen.getByLabelText('Yaş'), { target: { value: '17' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /aydınlatma metnini okudum/ }));
    const form = email.form;
    if (!form) throw new Error('Expected a signup form.');
    fireEvent.submit(form);

    expect(screen.getByRole('alert').textContent).toContain('İngilizce harf');
    expect(gateway.authenticate).not.toHaveBeenCalled();
  });

  it('sends a password reset request without revealing account existence', async () => {
    const { gateway } = makeGateway();
    mocks.query = `davet=${invite}`;
    render(<AuthPage mode="forgot" />);
    const email = screen.getByRole('textbox', { name: 'E-posta' }) as HTMLInputElement;
    await waitFor(() => expect(email.disabled).toBe(false));

    fireEvent.change(email, { target: { value: 'melih@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yenileme bağlantısı gönder' }));
    expect(gateway.requestPasswordReset).toHaveBeenCalledExactlyOnceWith('melih@example.com', invite);
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('Bu adresle bir hesap varsa');
    expect(notice.textContent).not.toContain('melih@example.com');
  });

  it('rejects a raw recovery fragment even when a normal account session is active', async () => {
    const { gateway } = makeGateway(account);
    window.history.replaceState(null, '', '/sifre-yenile#type=recovery');
    mocks.getGateway.mockImplementation(() => {
      window.history.replaceState(null, '', '/sifre-yenile');
      return gateway;
    });
    render(<AuthPage mode="reset" />);

    expect((await screen.findByRole('alert')).textContent).toContain('bağlantısı doğrulanamadı');
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
    expect(screen.getByRole('link', { name: 'Yeni bağlantı iste' }).getAttribute('href')).toBe('/sifremi-unuttum');
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(gateway.updatePassword).not.toHaveBeenCalled();
  });

  it('accepts a verified recovery event, validates the repeated password and confirms a real update', async () => {
    const { gateway, emitRecovery, unsubscribeRecovery } = makeGateway(account);
    mocks.query = `davet=${invite}`;
    const { unmount } = render(<AuthPage mode="reset" />);
    expect(gateway.subscribeRecovery.mock.invocationCallOrder[0]).toBeLessThan(gateway.getAccount.mock.invocationCallOrder[0]);
    expect((await screen.findByRole('alert')).textContent).toContain('e-postandaki yenileme bağlantısını');

    act(emitRecovery);
    const password = await screen.findByLabelText('Yeni şifre');
    const repeated = screen.getByLabelText('Yeni şifreyi doğrula');
    fireEvent.change(password, { target: { value: '  gece-odasi  ' } });
    fireEvent.change(repeated, { target: { value: 'gece-odasi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Şifreyi güncelle' }));
    expect(screen.getByRole('alert').textContent).toBe('Şifreler eşleşmiyor.');
    expect(gateway.updatePassword).not.toHaveBeenCalled();

    fireEvent.change(repeated, { target: { value: '  gece-odasi  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Şifreyi güncelle' }));
    expect(gateway.updatePassword).toHaveBeenCalledExactlyOnceWith(account.id, '  gece-odasi  ', expect.any(AbortSignal));
    expect((await screen.findByRole('status')).textContent).toContain('Şifren güncellendi');
    expect(screen.getByRole('link', { name: 'Salona geç' }).getAttribute('href')).toBe(`/salon?davet=${invite}`);
    unmount();
    expect(unsubscribeRecovery).toHaveBeenCalledOnce();
  });

  it('uses actionable retry guidance for an expired link without showing provider details', async () => {
    makeGateway();
    window.history.replaceState(null, '', '/sifre-yenile#error=access_denied&error_code=otp_expired');
    render(<AuthPage mode="reset" />);
    const error = await screen.findByRole('alert');
    expect(error.textContent).toContain('Yeni bir bağlantı iste.');
    expect(error.textContent).not.toContain('otp_expired');
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
  });

  it('retries a transient account check without requiring another verified recovery event', async () => {
    const { gateway, emitRecovery } = makeGateway(account);
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    gateway.getAccount.mockRejectedValueOnce(new Error('Oturum kontrolü geçici olarak başarısız oldu.'));

    act(emitRecovery);
    const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
    fireEvent.click(retry);

    await screen.findByLabelText('Yeni şifre');
    submitRecovery();
    expect(gateway.subscribeRecovery).toHaveBeenCalledOnce();
    expect(gateway.updatePassword).toHaveBeenCalledExactlyOnceWith(account.id, 'gece-odasi', expect.any(AbortSignal));
    expect((await screen.findByRole('status')).textContent).toContain('Şifren güncellendi');
  });

  it('invalidates recovery when the verified account changes', async () => {
    const { gateway, emitRecovery, emitAccount } = makeGateway(account);
    const pending = Promise.withResolvers<void>();
    gateway.updatePassword.mockReturnValueOnce(pending.promise);
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    await screen.findByLabelText('Yeni şifre');
    submitRecovery();
    const signal: AbortSignal = gateway.updatePassword.mock.calls[0]?.[2];
    expect(signal.aborted).toBe(false);

    const next = { ...account, id: 'another-student' };
    gateway.getAccount.mockResolvedValue(next);
    act(() => emitAccount(next));
    expect(signal.aborted).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('bağlantısı doğrulanamadı');
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
    await act(() => pending.resolve());
    expect(screen.queryByText('Şifren güncellendi')).toBeNull();
  });

  it('keeps the reset form closed when a recovery event belongs to a different account', async () => {
    const { gateway, emitRecovery } = makeGateway({ ...account, id: 'another-student' });
    render(<AuthPage mode="reset" />);
    await screen.findByText(/e-postandaki yenileme bağlantısını/);

    act(emitRecovery);

    await screen.findByText(/bağlantısı doğrulanamadı/);
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
    expect(gateway.updatePassword).not.toHaveBeenCalled();
  });

  it.each(['success', 'failure'] as const)('ignores a previous recovery %s after signing out and reopening the same account', async (result) => {
    const { gateway, emitRecovery, emitAccount } = makeGateway(account);
    const pending = Promise.withResolvers<void>();
    gateway.updatePassword.mockReturnValueOnce(pending.promise);
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    await screen.findByLabelText('Yeni şifre');
    submitRecovery();
    expect(gateway.updatePassword).toHaveBeenCalledExactlyOnceWith(account.id, 'gece-odasi', expect.any(AbortSignal));
    const signal: AbortSignal = gateway.updatePassword.mock.calls[0]?.[2];

    gateway.getAccount.mockResolvedValue(null);
    act(() => emitAccount(null));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
    gateway.getAccount.mockResolvedValue(account);
    act(() => {
      emitAccount(account);
      emitRecovery();
    });
    const newPassword = await screen.findByLabelText('Yeni şifre') as HTMLInputElement;
    expect(newPassword.value).toBe('');
    expect(newPassword.disabled).toBe(false);

    await act(() => {
      if (result === 'success') pending.resolve();
      else pending.reject(new Error('Önceki şifre işlemi başarısız oldu.'));
    });

    expect(screen.getByLabelText('Yeni şifre')).toBe(newPassword);
    expect(screen.queryByText('Şifren güncellendi')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a recovery request through a routine account event and cancels it for a new verified recovery', async () => {
    const { gateway, emitRecovery, emitAccount } = makeGateway(account);
    const pending = Promise.withResolvers<void>();
    gateway.updatePassword.mockReturnValueOnce(pending.promise);
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    const original = await screen.findByLabelText('Yeni şifre') as HTMLInputElement;
    submitRecovery();
    const originalSignal: AbortSignal = gateway.updatePassword.mock.calls[0]?.[2];

    const previousChecks = gateway.getAccount.mock.calls.length;
    act(() => emitAccount(account));
    await waitFor(() => expect(gateway.getAccount).toHaveBeenCalledTimes(previousChecks + 1));
    expect(originalSignal.aborted).toBe(false);
    expect(screen.getByLabelText('Yeni şifre')).toBe(original);
    expect(original.disabled).toBe(true);

    act(emitRecovery);
    const replacement = await screen.findByLabelText('Yeni şifre') as HTMLInputElement;
    expect(originalSignal.aborted).toBe(true);
    expect(replacement).not.toBe(original);
    expect(replacement.value).toBe('');
    expect(replacement.disabled).toBe(false);

    await act(() => pending.reject(new Error('Önceki yenileme işlemi tamamlanamadı.')));
    expect(screen.queryByRole('alert')).toBeNull();
    submitRecovery('yeni-gece-odasi');
    const replacementSignal: AbortSignal = gateway.updatePassword.mock.calls[1]?.[2];
    expect(replacementSignal).not.toBe(originalSignal);
    expect(replacementSignal.aborted).toBe(false);
    expect((await screen.findByRole('status')).textContent).toContain('Şifren güncellendi');
  });

  it('aborts password recovery when cached by history and requires a new verified recovery event on return', async () => {
    const { gateway, emitRecovery } = makeGateway(account);
    const pending = Promise.withResolvers<void>();
    gateway.updatePassword.mockReturnValueOnce(pending.promise);
    mocks.query = `davet=${invite}`;
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    await screen.findByLabelText('Yeni şifre');
    submitRecovery();
    const signal: AbortSignal = gateway.updatePassword.mock.calls[0]?.[2];

    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    });
    expect(signal.aborted).toBe(true);
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();

    act(() => {
      emitRecovery();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await act(() => pending.resolve());
    expect((await screen.findByRole('alert')).textContent).toContain('bağlantısı doğrulanamadı');
    expect(screen.queryByText('Şifren güncellendi')).toBeNull();
    expect(screen.getByRole('link', { name: 'Yeni bağlantı iste' }).getAttribute('href')).toBe(`/sifremi-unuttum?davet=${invite}`);
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();

    act(emitRecovery);
    const password = await screen.findByLabelText('Yeni şifre') as HTMLInputElement;
    expect(password.value).toBe('');
    expect(password.disabled).toBe(false);
  });

  it('aborts password recovery requests when leaving the reset screen', async () => {
    const { gateway, emitRecovery } = makeGateway(account);
    const pending = Promise.withResolvers<void>();
    gateway.updatePassword.mockReturnValueOnce(pending.promise);
    const { unmount } = render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    await screen.findByLabelText('Yeni şifre');
    submitRecovery();
    const signal: AbortSignal = gateway.updatePassword.mock.calls[0]?.[2];

    unmount();
    expect(signal.aborted).toBe(true);
    await act(() => pending.resolve());
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });
});
