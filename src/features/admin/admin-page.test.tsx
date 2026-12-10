// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminPage } from './admin-page';
import type { AdminMember } from './admin-model';

const gateway = vi.hoisted(() => ({
  getAccount: vi.fn(),
  subscribeAccount: vi.fn(),
  isAdmin: vi.fn(),
  getAdminSummary: vi.fn(),
  getAdminMembers: vi.fn(),
  getModerationLog: vi.fn(),
  setMemberBan: vi.fn(),
}));
const mfa = vi.hoisted(() => ({
  getAdminMfaState: vi.fn(), enrollAdminTotp: vi.fn(), verifyAdminTotp: vi.fn(), cancelAdminTotp: vi.fn(),
}));
vi.mock('../rooms/rooms-gateway', () => ({ getRoomsGateway: () => gateway }));
vi.mock('./admin-mfa-gateway', () => mfa);

beforeEach(() => {
  vi.resetAllMocks();
  gateway.getAccount.mockResolvedValue({ id: 'admin', email: 'admin@example.test' });
  gateway.subscribeAccount.mockReturnValue(vi.fn());
  mfa.getAdminMfaState.mockResolvedValue({ status: 'verified' });
});
afterEach(cleanup);

it('does not fetch member information when the account has no administrator role', async () => {
  gateway.isAdmin.mockResolvedValue(false);
  render(<AdminPage />);
  await screen.findByText('Bu panele yönetici hesabıyla erişebilirsin.');
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
  expect(gateway.getAdminSummary).not.toHaveBeenCalled();
  expect(mfa.getAdminMfaState).not.toHaveBeenCalled();
});

it('rechecks the privileged session after a code is verified before loading dashboard data', async () => {
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValueOnce({ status: 'challenge', factorId: 'verified-factor' });
  mfa.verifyAdminTotp.mockResolvedValue(undefined);
  gateway.getAdminSummary.mockResolvedValue({
    members: 1, verifiedMembers: 1, bannedMembers: 0, rooms: 0, occupiedSeats: 0, reports: 0,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);

  render(<AdminPage />);
  const code = await screen.findByLabelText('Altı haneli doğrulama kodu');
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
  fireEvent.change(code, { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
  await screen.findByText('Toplam üye');
  expect(mfa.verifyAdminTotp).toHaveBeenCalledExactlyOnceWith('verified-factor', '012345');
  expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2);
});

it('keeps pending enrollment open when the same session is announced after returning to the tab', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing' });
  mfa.enrollAdminTotp.mockResolvedValue({ factorId: 'pending', secret: 'TESTBASE32KEY', qrCode: '' });

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  const code = await screen.findByLabelText('Altı haneli doğrulama kodu');
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount(account));
  expect(screen.getByLabelText('Altı haneli doğrulama kodu')).toBe(code);
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
});

it('offers an explicit restart for an abandoned setup and displays its replacement key', async () => {
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing', pendingFactorId: 'abandoned' });
  mfa.enrollAdminTotp.mockResolvedValue({ factorId: 'replacement', secret: 'TESTNEWBASE32KEY', qrCode: '' });
  mfa.cancelAdminTotp.mockResolvedValue(undefined);

  render(<AdminPage />);
  const restart = await screen.findByRole('button', { name: 'Kurulumu yeniden başlat' });
  expect(mfa.enrollAdminTotp).not.toHaveBeenCalled();
  fireEvent.click(restart);
  expect(await screen.findByText('TESTNEWBASE32KEY')).toBeTruthy();
  expect(mfa.enrollAdminTotp).toHaveBeenCalledExactlyOnceWith('abandoned');
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(await screen.findByRole('button', { name: 'Doğrulamayı kur' })).toBeTruthy();
  expect(mfa.cancelAdminTotp).toHaveBeenCalledExactlyOnceWith('replacement');
});

it('shows an authorized dashboard and refreshes moderation state after a ban and reinstatement', async () => {
  let member: AdminMember = {
    id: 'member', email: 'member@example.test', username: 'ogrenci_17', createdAt: '2026-12-03T15:00:00Z',
    verified: true, bannedAt: null, isAdmin: false,
  };
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 2, verifiedMembers: 2, bannedMembers: 0, rooms: 1, occupiedSeats: 1, reports: 0,
  });
  gateway.getAdminMembers.mockImplementation(async () => ({ total: 1, members: [member] }));
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.setMemberBan.mockImplementation(async (_id, banned: boolean) => {
    member = { ...member, bannedAt: banned ? '2026-12-03T16:00:00Z' : null };
  });

  render(<AdminPage />);
  await screen.findByText('ogrenci_17');
  expect(screen.getByText('Toplam üye')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /member@example.test için erişimi engelle/ }));
  fireEvent.click(await screen.findByRole('button', { name: /member@example.test için engeli kaldır/ }));
  await screen.findByRole('button', { name: /member@example.test için erişimi engelle/ });
  expect(gateway.setMemberBan.mock.calls).toEqual([['member', true], ['member', false]]);
});
