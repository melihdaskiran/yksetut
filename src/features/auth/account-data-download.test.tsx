// @vitest-environment jsdom

import { Blob as NodeBlob } from 'node:buffer';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountDataDownload } from './account-data-download';
import type { Account, AccountData } from '../rooms/rooms-gateway';

const getGateway = vi.hoisted(() => vi.fn());
vi.mock('../rooms/rooms-gateway', () => ({ getRoomsGateway: getGateway }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const account = { id: 'first-account', email: 'ogrenci@example.test' };
const summary: AccountData = {
  email: account.email,
  createdAt: '2026-11-01T12:00:00Z',
  profile: null,
  dailyGoalMinutes: 35,
  completedRounds: [{ focusEndedAt: '2026-12-09T12:00:00Z', creditedMinutes: 25 }],
};
const methods = ['createObjectURL', 'revokeObjectURL'] as const;
const originalMethods = methods.map(method => Object.getOwnPropertyDescriptor(URL, method));
const createUrl = vi.fn<(blob: NodeBlob) => string>();
const revokeUrl = vi.fn();
const objectUrl = 'blob:https://etut.example.test/summary';

function mockGateway(initialAccount: Account | null = account) {
  let listener: ((account: Account | null) => void) | undefined;
  const unsubscribe = vi.fn();
  const gateway = {
    getAccount: vi.fn().mockResolvedValue(initialAccount),
    getAccountData: vi.fn().mockResolvedValue(summary),
    subscribeAccount: vi.fn((next: typeof listener) => {
      listener = next;
      return unsubscribe;
    }),
  };
  getGateway.mockReturnValue(gateway);
  return { ...gateway, emit: (account: Account | null) => listener?.(account), unsubscribe };
}

beforeEach(() => {
  getGateway.mockReset();
  createUrl.mockReset().mockReturnValue(objectUrl);
  revokeUrl.mockReset();
  Object.defineProperty(URL, 'createObjectURL', { value: createUrl, configurable: true });
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeUrl, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  methods.forEach((method, index) => {
    const descriptor = originalMethods[index];
    if (descriptor) Object.defineProperty(URL, method, descriptor);
    else Reflect.deleteProperty(URL, method);
  });
});

describe('AccountDataDownload', () => {
  it('explains the capped summary and offers sign in without requesting the export', async () => {
    const gateway = mockGateway(null);
    render(<AccountDataDownload />);

    const signIn = await screen.findByRole('link', { name: 'Giriş yap' });
    expect(signIn.getAttribute('href')).toBe('/giris');
    expect(screen.getByText('Hesap bilgilerin, varsa günlük hedefin ve en son tamamladığın 100 çalışma turu.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verilerimi indir' })).toBeNull();
    expect(gateway.getAccountData).not.toHaveBeenCalled();
  });

  it('shows a useful unavailable state when the account gateway is unconfigured', async () => {
    getGateway.mockReturnValue(null);
    render(<AccountDataDownload />);

    expect((await screen.findByText('Hesap verisi indirme şu anda kullanılamıyor.')).getAttribute('role')).toBe('status');
    expect(screen.queryByRole('button', { name: 'Verilerimi indir' })).toBeNull();
  });

  it('recovers from a failed session check and keeps the download explicit', async () => {
    const gateway = mockGateway();
    gateway.getAccount.mockRejectedValueOnce(new Error('Session unavailable.'));
    render(<AccountDataDownload />);
    expect((await screen.findByRole('alert')).textContent).toBe('Oturum bilgisi yüklenemedi.');
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));

    expect(await screen.findByRole('button', { name: 'Verilerimi indir' })).toBeTruthy();
    expect(gateway.getAccountData).not.toHaveBeenCalled();
    expect(gateway.unsubscribe).toHaveBeenCalledOnce();
  });

  it('downloads precisely one JSON file for a pending click and revokes the object URL', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const request = Promise.withResolvers<AccountData>();
    const gateway = mockGateway();
    gateway.getAccountData.mockReturnValueOnce(request.promise);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.getAttribute('href')).toBe(objectUrl);
      expect(this.download).toBe('etut-hesap-verileri.json');
      expect(this.isConnected).toBe(true);
    });
    const { container } = render(<AccountDataDownload />);
    const button = await screen.findByRole('button', { name: 'Verilerimi indir' }) as HTMLButtonElement;
    expect(gateway.getAccountData).not.toHaveBeenCalled();
    vi.useFakeTimers();

    fireEvent.click(button);
    fireEvent.click(button);
    expect(gateway.getAccountData).toHaveBeenCalledExactlyOnceWith(account.id, expect.any(AbortSignal));
    const signal = gateway.getAccountData.mock.calls[0][1] as AbortSignal;
    expect(button.disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('Hesap verileri hazırlanıyor…');

    act(() => gateway.emit({ ...account }));
    expect(signal.aborted).toBe(false);
    await act(async () => request.resolve(summary));
    expect(click).toHaveBeenCalledOnce();
    expect(createUrl).toHaveBeenCalledOnce();
    const [blob] = createUrl.mock.calls[0];
    expect(blob.type).toBe('application/json');
    expect(JSON.parse(await blob.text())).toEqual(summary);
    expect(container.textContent).not.toContain(summary.email);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('JSON dosyasının indirilmesi başlatıldı.');
    expect(button.disabled).toBe(false);

    vi.advanceTimersByTime(1_000);
    expect(revokeUrl).toHaveBeenCalledExactlyOnceWith(objectUrl);
  });

  it('shows a failed export and permits a fresh retry without exposing server details', async () => {
    vi.stubGlobal('Blob', NodeBlob);
    const gateway = mockGateway();
    gateway.getAccountData.mockRejectedValueOnce(new Error('Unexpected internal data.'));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<AccountDataDownload />);
    const button = await screen.findByRole('button', { name: 'Verilerimi indir' }) as HTMLButtonElement;
    fireEvent.click(button);

    expect((await screen.findByRole('alert')).textContent).toBe('Hesap verileri indirilemedi. Tekrar dene.');
    expect(button.disabled).toBe(false);
    expect(createUrl).not.toHaveBeenCalled();

    vi.useFakeTimers();
    await act(async () => { fireEvent.click(button); });
    expect(gateway.getAccountData).toHaveBeenCalledTimes(2);
    expect(click).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
    vi.advanceTimersByTime(1_000);
  });

  it('aborts and discards an in-flight export after sign-out even if the same account returns', async () => {
    const request = Promise.withResolvers<AccountData>();
    const gateway = mockGateway();
    gateway.getAccountData.mockReturnValueOnce(request.promise);
    render(<AccountDataDownload />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verilerimi indir' }));
    const signal = gateway.getAccountData.mock.calls[0][1] as AbortSignal;
    act(() => gateway.emit(null));
    expect(signal.aborted).toBe(true);
    expect(screen.getByRole('link', { name: 'Giriş yap' })).toBeTruthy();
    act(() => gateway.emit(account));

    await act(async () => request.resolve(summary));
    expect(createUrl).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Verilerimi indir' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/indirilmesi başlatıldı/)).toBeNull();
  });

  it('cancels a cached page export and verifies the account before allowing another download', async () => {
    const pendingDownload = Promise.withResolvers<AccountData>();
    const restoredSession = Promise.withResolvers<Account | null>();
    const gateway = mockGateway();
    gateway.getAccountData.mockReturnValueOnce(pendingDownload.promise);
    render(<AccountDataDownload />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verilerimi indir' }));
    const signal = gateway.getAccountData.mock.calls[0][1] as AbortSignal;

    act(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
    expect(gateway.getAccount).toHaveBeenCalledOnce();
    expect(signal.aborted).toBe(false);

    act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    expect(signal.aborted).toBe(true);
    act(() => gateway.emit(account));
    expect(screen.queryByRole('button', { name: 'Verilerimi indir' })).toBeNull();

    gateway.getAccount.mockReturnValueOnce(restoredSession.promise);
    act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    expect(gateway.getAccount).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toBe('Oturum kontrol ediliyor…');
    await act(async () => { pendingDownload.resolve(summary); });
    expect(createUrl).not.toHaveBeenCalled();
    await act(async () => { restoredSession.resolve(null); });
    expect(screen.getByRole('link', { name: 'Giriş yap' })).toBeTruthy();
    expect(gateway.getAccountData).toHaveBeenCalledOnce();
  });

  it('aborts and discards late data after switching accounts or leaving the privacy page', async () => {
    const first = Promise.withResolvers<AccountData>();
    const second = Promise.withResolvers<AccountData>();
    const gateway = mockGateway();
    gateway.getAccountData.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { unmount } = render(<AccountDataDownload />);
    fireEvent.click(await screen.findByRole('button', { name: 'Verilerimi indir' }));
    const firstSignal = gateway.getAccountData.mock.calls[0][1] as AbortSignal;
    act(() => gateway.emit({ id: 'different-account', email: 'baska@example.test' }));
    expect(firstSignal.aborted).toBe(true);

    const button = screen.getByRole('button', { name: 'Verilerimi indir' }) as HTMLButtonElement;
    fireEvent.click(button);
    const [secondAccountId, secondSignal] = gateway.getAccountData.mock.calls[1] as [string, AbortSignal];
    expect(secondAccountId).toBe('different-account');
    expect(secondSignal).not.toBe(firstSignal);
    expect(secondSignal.aborted).toBe(false);

    await act(async () => first.resolve(summary));
    expect(createUrl).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    unmount();
    expect(secondSignal.aborted).toBe(true);
    await act(async () => second.resolve({ ...summary, email: 'baska@example.test' }));
    expect(gateway.unsubscribe).toHaveBeenCalledOnce();
    expect(createUrl).not.toHaveBeenCalled();
  });

  it('does not resurrect a signed-out user when an earlier session query completes', async () => {
    const session = Promise.withResolvers<Account | null>();
    const gateway = mockGateway();
    gateway.getAccount.mockReturnValueOnce(session.promise);
    render(<AccountDataDownload />);
    act(() => gateway.emit(null));
    await act(async () => session.resolve(account));

    expect(screen.getByRole('link', { name: 'Giriş yap' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Verilerimi indir' })).toBeNull();
    expect(gateway.getAccountData).not.toHaveBeenCalled();
  });
});
