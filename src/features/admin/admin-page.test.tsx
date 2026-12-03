// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
vi.mock('../rooms/rooms-gateway', () => ({ getRoomsGateway: () => gateway }));

beforeEach(() => {
  vi.resetAllMocks();
  gateway.getAccount.mockResolvedValue({ id: 'admin', email: 'admin@example.test' });
  gateway.subscribeAccount.mockReturnValue(vi.fn());
});
afterEach(cleanup);

it('does not fetch member information when the account has no administrator role', async () => {
  gateway.isAdmin.mockResolvedValue(false);
  render(<AdminPage />);
  await screen.findByText('Bu panele yönetici hesabıyla erişebilirsin.');
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
  expect(gateway.getAdminSummary).not.toHaveBeenCalled();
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
