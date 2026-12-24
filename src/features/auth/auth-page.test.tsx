// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
  mocks.query = '';
  mocks.router.replace.mockReset();
  mocks.getGateway.mockReset();
  window.history.replaceState(null, '', '/');
});

afterEach(cleanup);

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
    expect(gateway.updatePassword).toHaveBeenCalledExactlyOnceWith(account.id, '  gece-odasi  ');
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

  it('invalidates recovery when the verified account changes', async () => {
    const { gateway, emitRecovery, emitAccount } = makeGateway(account);
    render(<AuthPage mode="reset" />);
    await screen.findByRole('alert');
    act(emitRecovery);
    await screen.findByLabelText('Yeni şifre');

    const next = { ...account, id: 'another-student' };
    gateway.getAccount.mockResolvedValue(next);
    act(() => emitAccount(next));
    expect(screen.getByRole('alert').textContent).toContain('bağlantısı doğrulanamadı');
    expect(screen.queryByLabelText('Yeni şifre')).toBeNull();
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
    fireEvent.change(await screen.findByLabelText('Yeni şifre'), { target: { value: 'gece-odasi' } });
    fireEvent.change(screen.getByLabelText('Yeni şifreyi doğrula'), { target: { value: 'gece-odasi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Şifreyi güncelle' }));
    expect(gateway.updatePassword).toHaveBeenCalledExactlyOnceWith(account.id, 'gece-odasi');

    gateway.getAccount.mockResolvedValue(null);
    act(() => emitAccount(null));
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
});
