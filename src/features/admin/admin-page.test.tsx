// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminAccessDeniedError } from '../rooms/access-error';
import { AdminPage } from './admin-page';
import type { AdminMember, ChatReport, ChatReports, ChatReportStatus, ModerationEvent } from './admin-model';

const gateway = vi.hoisted(() => ({
  getAccount: vi.fn(),
  subscribeAccount: vi.fn(),
  isAdmin: vi.fn(),
  getAdminSummary: vi.fn(),
  getAdminMembers: vi.fn(),
  getModerationLog: vi.fn(),
  setMemberBan: vi.fn(),
  listAdminChatReports: vi.fn(),
  reviewAdminChatReport: vi.fn(),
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
  expect(gateway.listAdminChatReports).not.toHaveBeenCalled();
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
  expect(screen.queryByRole('button', { name: 'Bildirimleri aç' })).toBeNull();
  expect(gateway.listAdminChatReports).not.toHaveBeenCalled();
  fireEvent.change(code, { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
  await screen.findByText('Toplam üye');
  const accountSignal: AbortSignal = mfa.verifyAdminTotp.mock.lastCall?.[3];
  expect(accountSignal.aborted).toBe(false);
  expect(mfa.verifyAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', 'verified-factor', '012345', accountSignal);
  const previousCheck: AbortSignal = mfa.getAdminMfaState.mock.calls[0][1];
  const currentCheck: AbortSignal = mfa.getAdminMfaState.mock.calls[1][1];
  expect(previousCheck.aborted).toBe(true);
  expect(currentCheck.aborted).toBe(false);
  expect(mfa.getAdminMfaState.mock.calls).toEqual([['admin', previousCheck], ['admin', currentCheck]]);
  expect(gateway.getAdminSummary).toHaveBeenCalledExactlyOnceWith('admin', expect.any(AbortSignal));
  expect(gateway.getAdminMembers).toHaveBeenCalledExactlyOnceWith('admin', '', 0, expect.any(AbortSignal));
  expect(gateway.getModerationLog).toHaveBeenCalledExactlyOnceWith('admin', expect.any(AbortSignal));
});

it('keeps pending enrollment open when the same session is announced after returning to the tab', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing' });
  mfa.enrollAdminTotp.mockResolvedValue({ factorId: 'pending', secret: 'TESTBASE32KEY', qrCode: '' });
  mfa.verifyAdminTotp.mockResolvedValue(undefined);

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  const code = await screen.findByLabelText('Altı haneli doğrulama kodu');
  const accountSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(mfa.enrollAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', undefined, accountSignal);
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount(account));
  expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2);
  expect(accountSignal.aborted).toBe(false);
  expect(screen.getByLabelText('Altı haneli doğrulama kodu')).toBe(code);
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();

  fireEvent.change(code, { target: { value: '012345' } });
  await act(() => fireEvent.click(screen.getByRole('button', { name: 'Doğrula' })));
  expect(mfa.verifyAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', 'pending', '012345', accountSignal);
});

it('cancels pending enrollment when a role recheck denies the same account', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  const previousEnrollment = { factorId: 'previous-factor', secret: 'PREVIOUSKEY', qrCode: '' };
  const freshEnrollment = { factorId: 'fresh-factor', secret: 'FRESHKEY', qrCode: '' };
  const pendingEnrollment = Promise.withResolvers<typeof previousEnrollment>();
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing' });
  mfa.enrollAdminTotp.mockReturnValueOnce(pendingEnrollment.promise).mockResolvedValueOnce(freshEnrollment);

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  const previousSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(previousSignal.aborted).toBe(false);
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  gateway.isAdmin.mockResolvedValueOnce(false);
  await act(() => notifyAccount(account));

  expect(await screen.findByText('Bu panele yönetici hesabıyla erişebilirsin.')).toBeTruthy();
  expect(previousSignal.aborted).toBe(true);
  expect(mfa.getAdminMfaState).toHaveBeenCalledOnce();

  await act(() => notifyAccount(account));
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  expect(await screen.findByText(freshEnrollment.secret)).toBeTruthy();
  const freshSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(freshSignal).not.toBe(previousSignal);
  expect(freshSignal.aborted).toBe(false);
  await act(() => pendingEnrollment.resolve(previousEnrollment));
  expect(screen.queryByText(previousEnrollment.secret)).toBeNull();
  expect(screen.getByText(freshEnrollment.secret)).toBeTruthy();
});

it('rechecks a restored dashboard before showing any current member data', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  const email = 'member@example.test';
  const member: AdminMember = {
    id: 'member', email, username: 'ogrenci_17', createdAt: '2026-12-03T15:00:00Z',
    verified: true, bannedAt: null, isAdmin: false,
  };
  const report: ChatReport = {
    messageId: '00000000-0000-4000-8000-000000000001', message: 'Özel sohbet bildirimi',
    sentAt: '2026-12-08T10:30:00Z', roomName: 'Etüt', senderLabel: 'Öğrenci', reporterCount: 1, review: null,
  };
  const restoredAccount = Promise.withResolvers<typeof account>();
  const restoredRole = Promise.withResolvers<boolean>();
  const restoredMfa = Promise.withResolvers<{ status: 'challenge'; factorId: string }>();
  const previousAudit = Promise.withResolvers<ModerationEvent[]>();
  const previousReports = Promise.withResolvers<ChatReports>();
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 1, verifiedMembers: 1, bannedMembers: 0, rooms: 0, occupiedSeats: 0, reports: 1,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 1, members: [member] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports.mockResolvedValue({ reports: [report], nextCursor: null });

  render(<AdminPage />);
  await screen.findByText(email);
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri aç' }));
  await screen.findByText(report.message);
  await act(() => window.dispatchEvent(new PageTransitionEvent('pageshow')));
  expect(gateway.getAccount).toHaveBeenCalledOnce();
  expect(screen.getByText(email)).toBeTruthy();

  gateway.getModerationLog.mockReturnValueOnce(previousAudit.promise);
  gateway.listAdminChatReports.mockReturnValueOnce(previousReports.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri yenile' }));
  const auditSignal: AbortSignal = gateway.getModerationLog.mock.lastCall?.[1];
  const reportsSignal: AbortSignal = gateway.listAdminChatReports.mock.lastCall?.[3];
  expect(auditSignal.aborted).toBe(false);
  expect(reportsSignal.aborted).toBe(false);
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(auditSignal.aborted).toBe(true);
    expect(reportsSignal.aborted).toBe(true);
  });
  expect(screen.queryByText(email)).toBeNull();
  expect(screen.queryByText(report.message)).toBeNull();
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount(account));
  expect(gateway.isAdmin).toHaveBeenCalledOnce();

  gateway.getAccount.mockReturnValueOnce(restoredAccount.promise);
  gateway.isAdmin.mockReturnValueOnce(restoredRole.promise);
  mfa.getAdminMfaState.mockReturnValueOnce(restoredMfa.promise);
  await act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(gateway.getAccount).toHaveBeenCalledTimes(2);
  expect(gateway.isAdmin).toHaveBeenCalledOnce();

  await act(() => restoredAccount.resolve(account));
  expect(gateway.isAdmin).toHaveBeenCalledTimes(2);
  const restoredSignal: AbortSignal = gateway.isAdmin.mock.lastCall?.[1];
  expect(restoredSignal.aborted).toBe(false);
  expect(restoredSignal).not.toBe(auditSignal);
  expect(mfa.getAdminMfaState).toHaveBeenCalledOnce();
  await act(() => restoredRole.resolve(true));
  expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2);
  await act(() => previousAudit.resolve([]));
  await act(() => previousReports.resolve({ reports: [report], nextCursor: null }));
  expect(screen.queryByText(email)).toBeNull();
  expect(screen.queryByText(report.message)).toBeNull();

  await act(() => restoredMfa.resolve({ status: 'challenge', factorId: 'saved-factor' }));
  expect(screen.getByLabelText('Altı haneli doğrulama kodu')).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Site istatistikleri' })).toBeNull();
  expect(gateway.getAdminMembers).toHaveBeenCalledTimes(2);
});

it('clears the MFA setup key and code input when a page enters the history cache', async () => {
  gateway.isAdmin.mockResolvedValue(true);
  const enrollment = { factorId: 'pending', secret: 'TESTBASE32KEY', qrCode: '' };
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing' });
  mfa.enrollAdminTotp.mockResolvedValue(enrollment);

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  await screen.findByText(enrollment.secret);
  const previousSignal: AbortSignal = mfa.enrollAdminTotp.mock.calls[0][2];
  fireEvent.change(screen.getByLabelText('Altı haneli doğrulama kodu'), { target: { value: '012345' } });
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(previousSignal.aborted).toBe(true);
  });
  expect(screen.queryByText(enrollment.secret)).toBeNull();
  expect(screen.queryByLabelText('Altı haneli doğrulama kodu')).toBeNull();

  mfa.getAdminMfaState.mockResolvedValueOnce({ status: 'missing', pendingFactorId: enrollment.factorId });
  await act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(await screen.findByRole('button', { name: 'Kurulumu yeniden başlat' })).toBeTruthy();
  const previousCheck: AbortSignal = mfa.getAdminMfaState.mock.calls[0][1];
  const restoredSignal: AbortSignal = mfa.getAdminMfaState.mock.lastCall?.[1];
  expect(previousCheck.aborted).toBe(true);
  expect(restoredSignal).not.toBe(previousCheck);
  expect(restoredSignal.aborted).toBe(false);
  expect(screen.queryByText(enrollment.secret)).toBeNull();
  expect(mfa.enrollAdminTotp).toHaveBeenCalledOnce();
  expect(mfa.cancelAdminTotp).not.toHaveBeenCalled();
});

it('aborts an in-flight MFA check when entering history and ignores its verified result', async () => {
  const previousCheck = Promise.withResolvers<{ status: 'verified' }>();
  const restoredCheck = Promise.withResolvers<{ status: 'challenge'; factorId: string }>();
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockReturnValueOnce(previousCheck.promise).mockReturnValueOnce(restoredCheck.promise);

  render(<AdminPage />);
  await waitFor(() => expect(mfa.getAdminMfaState).toHaveBeenCalledOnce());
  const previousSignal: AbortSignal = mfa.getAdminMfaState.mock.calls[0][1];
  expect(previousSignal.aborted).toBe(false);
  act(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(previousSignal.aborted).toBe(true);
  });

  await act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await waitFor(() => expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2));
  const restoredSignal: AbortSignal = mfa.getAdminMfaState.mock.lastCall?.[1];
  expect(restoredSignal).not.toBe(previousSignal);
  expect(restoredSignal.aborted).toBe(false);
  await act(() => previousCheck.resolve({ status: 'verified' }));
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
  expect(screen.getByText('Yönetici erişimi kontrol ediliyor…')).toBeTruthy();

  await act(() => restoredCheck.resolve({ status: 'challenge', factorId: 'saved-factor' }));
  expect(await screen.findByLabelText('Altı haneli doğrulama kodu')).toBeTruthy();
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();
});

it('ignores a restored account lookup that finishes after sign-out', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  const restoredAccount = Promise.withResolvers<typeof account>();
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'challenge', factorId: 'saved-factor' });

  render(<AdminPage />);
  await screen.findByLabelText('Altı haneli doğrulama kodu');
  act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  gateway.getAccount.mockReturnValueOnce(restoredAccount.promise);
  await act(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(gateway.getAccount).toHaveBeenCalledTimes(2);

  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount(null));
  await act(() => restoredAccount.resolve(account));
  expect(screen.getByRole('link', { name: 'Giriş yap' })).toBeTruthy();
  expect(screen.queryByLabelText('Altı haneli doğrulama kodu')).toBeNull();
  expect(gateway.isAdmin).toHaveBeenCalledOnce();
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
  const accountSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(mfa.enrollAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', 'abandoned', accountSignal);
  expect(gateway.getAdminMembers).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(await screen.findByRole('button', { name: 'Doğrulamayı kur' })).toBeTruthy();
  expect(mfa.cancelAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', 'replacement', accountSignal);
});

it('discards an old enrollment after another administrator signs in', async () => {
  const rejectedEnrollment = { factorId: 'previous-factor', secret: 'PREVIOUSKEY', qrCode: '' };
  const nextEnrollment = { factorId: 'next-factor', secret: 'NEXTKEY', qrCode: '' };
  const pendingEnrollment = Promise.withResolvers<typeof rejectedEnrollment>();
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValue({ status: 'missing' });
  mfa.enrollAdminTotp.mockReturnValueOnce(pendingEnrollment.promise).mockResolvedValueOnce(nextEnrollment);

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Doğrulamayı kur' }));
  const originalSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(mfa.enrollAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', undefined, originalSignal);

  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  const nextAccount = { id: 'other-admin', email: 'other-admin@example.test' };
  await act(() => {
    notifyAccount(nextAccount);
    expect(originalSignal.aborted).toBe(true);
  });
  const nextSetup = await screen.findByRole('button', { name: 'Doğrulamayı kur' });
  await act(() => pendingEnrollment.resolve(rejectedEnrollment));
  expect(screen.queryByText(rejectedEnrollment.secret)).toBeNull();
  expect(screen.getByRole('button', { name: 'Doğrulamayı kur' })).toBe(nextSetup);

  fireEvent.click(nextSetup);
  await screen.findByText(nextEnrollment.secret);
  const nextSignal: AbortSignal = mfa.enrollAdminTotp.mock.lastCall?.[2];
  expect(nextSignal).not.toBe(originalSignal);
  expect(nextSignal.aborted).toBe(false);
  expect(mfa.enrollAdminTotp).toHaveBeenLastCalledWith(nextAccount.id, undefined, nextSignal);
});

it.each([
  { nextId: 'other-admin', batched: false },
  { nextId: 'admin', batched: true },
])('cancels a delayed verification before returning as $nextId', async ({ nextId, batched }) => {
  const pendingVerification = Promise.withResolvers<void>();
  gateway.isAdmin.mockResolvedValue(true);
  mfa.getAdminMfaState.mockResolvedValueOnce({ status: 'challenge', factorId: 'verified-factor' });
  mfa.verifyAdminTotp.mockReturnValueOnce(pendingVerification.promise);
  gateway.getAdminSummary.mockResolvedValue({
    members: 1, verifiedMembers: 1, bannedMembers: 0, rooms: 0, occupiedSeats: 0, reports: 0,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);

  render(<AdminPage />);
  const code = await screen.findByLabelText('Altı haneli doğrulama kodu');
  fireEvent.change(code, { target: { value: '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Doğrula' }));
  const originalSignal: AbortSignal = mfa.verifyAdminTotp.mock.lastCall?.[3];
  expect(mfa.verifyAdminTotp).toHaveBeenCalledExactlyOnceWith('admin', 'verified-factor', '012345', originalSignal);
  expect(originalSignal.aborted).toBe(false);

  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  const nextAccount = { id: nextId, email: `${nextId}@example.test` };
  await act(() => {
    notifyAccount(null);
    expect(originalSignal.aborted).toBe(true);
    if (batched) notifyAccount(nextAccount);
  });
  if (!batched) {
    await screen.findByRole('link', { name: 'Giriş yap' });
    await act(() => notifyAccount(nextAccount));
  }
  const dashboard = await screen.findByRole('region', { name: 'Site istatistikleri' });

  await act(() => pendingVerification.resolve());
  expect(screen.getByRole('region', { name: 'Site istatistikleri' })).toBe(dashboard);
  expect(screen.queryByText('Doğrulama tamamlandı.')).toBeNull();
  expect(mfa.getAdminMfaState.mock.calls).toEqual([['admin', expect.any(AbortSignal)], [nextId, expect.any(AbortSignal)]]);
  expect(gateway.getAdminSummary).toHaveBeenCalledExactlyOnceWith(nextId, expect.any(AbortSignal));
});

it('shows an authorized dashboard and refreshes moderation state after a ban and reinstatement', async () => {
  let member: AdminMember = {
    id: 'member', email: 'member@example.test', username: 'ogrenci_17', createdAt: '2026-12-03T15:00:00Z',
    verified: true, bannedAt: null, isAdmin: false,
  };
  const legacyMember = { ...member, id: 'legacy-member', email: null, username: null, createdAt: null };
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 2, verifiedMembers: 2, bannedMembers: 0, rooms: 1, occupiedSeats: 1, reports: 0,
  });
  gateway.getAdminMembers.mockImplementation(async () => ({ total: 2, members: [member, legacyMember] }));
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.setMemberBan.mockImplementation(async (_accountId, _id, banned: boolean) => {
    member = { ...member, bannedAt: banned ? '2026-12-03T16:00:00Z' : null };
  });

  render(<AdminPage />);
  await screen.findByText('ogrenci_17');
  expect(screen.getByText('Toplam üye')).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Tarih bilgisi yok' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /member@example.test için erişimi engelle/ }));
  fireEvent.click(await screen.findByRole('button', { name: /member@example.test için engeli kaldır/ }));
  await screen.findByRole('button', { name: /member@example.test için erişimi engelle/ });
  expect(gateway.setMemberBan.mock.calls).toEqual([
    ['admin', 'member', true, expect.any(AbortSignal)],
    ['admin', 'member', false, expect.any(AbortSignal)],
  ]);
});

it.each([
  {
    action: 'İşlem gerekmez', decision: 'no_action', savedDecision: 'no_action',
    notice: 'Bildirim kararı kaydedildi.', reviewedLabel: 'İşlem gerekmez',
  },
  {
    action: 'İhlal olarak işaretle ve gizle', decision: 'violation', savedDecision: 'violation',
    notice: 'Mesaj sohbetten gizlendi.', reviewedLabel: 'İhlal · Sohbetten gizlendi',
  },
  {
    action: 'İhlal olarak işaretle ve gizle', decision: 'violation', savedDecision: 'no_action',
    notice: 'Bildirim daha önce “İşlem gerekmez” kararıyla incelendi.', reviewedLabel: 'İşlem gerekmez',
  },
] as const)('retains the original report until MFA is lost when the outcome is $notice', async ({
  action, decision, savedDecision, notice, reviewedLabel,
}) => {
  const pending: ChatReport = {
    messageId: '00000000-0000-4000-8000-000000000001', message: '<b>Deneme bildirimi</b>',
    sentAt: '2026-12-08T10:30:00Z', roomName: 'Deneme odası', senderLabel: 'Öğrenci 01',
    reporterCount: 2, review: null,
  };
  const review = { decision: savedDecision, reviewedAt: '2026-12-08T10:35:00Z' } as const;
  let reviewed = false;
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 2, verifiedMembers: 2, bannedMembers: 0, rooms: 1, occupiedSeats: 0, reports: 2,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports.mockImplementation(async (_accountId, status: ChatReportStatus) => ({
    reports: status === 'pending' ? (reviewed ? [] : [pending]) : [{ ...pending, review }], nextCursor: null,
  }));
  gateway.reviewAdminChatReport.mockImplementation(async () => {
    reviewed = true;
    return review;
  });

  render(<AdminPage />);
  const open = await screen.findByRole('button', { name: 'Bildirimleri aç' });
  expect(gateway.listAdminChatReports).not.toHaveBeenCalled();
  fireEvent.click(open);
  const message = await screen.findByText(pending.message);
  expect(message.querySelector('b')).toBeNull();
  expect(gateway.listAdminChatReports).toHaveBeenCalledExactlyOnceWith('admin', 'pending', null, expect.any(AbortSignal));

  fireEvent.click(screen.getByRole('button', { name: action }));
  await screen.findByText(notice);
  expect(gateway.reviewAdminChatReport).toHaveBeenCalledExactlyOnceWith('admin', pending.messageId, decision, expect.any(AbortSignal));
  fireEvent.click(screen.getByRole('button', { name: 'İncelenen' }));
  expect((await screen.findByText(pending.message)).querySelector('b')).toBeNull();
  expect(screen.getByText(reviewedLabel)).toBeTruthy();

  mfa.getAdminMfaState.mockResolvedValue({ status: 'challenge', factorId: 'verified-factor' });
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount({ id: 'admin', email: 'admin@example.test' }));
  await screen.findByLabelText('Altı haneli doğrulama kodu');
  expect(screen.queryByText(pending.message)).toBeNull();
});

it.each(['other-admin', 'admin'])('cancels the previous report read before returning as %s', async nextId => {
  const firstReport: ChatReport = {
    messageId: '00000000-0000-4000-8000-000000000001', message: 'İlk oturumun bildirimi',
    sentAt: '2026-12-08T10:30:00Z', roomName: 'Etüt', senderLabel: 'Öğrenci', reporterCount: 1, review: null,
  };
  const nextReport: ChatReport = { ...firstReport, message: 'Yeni oturumun bildirimi' };
  const lateRead = Promise.withResolvers<ChatReports>();
  const freshVerification = Promise.withResolvers<{ status: 'verified' }>();
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 2, verifiedMembers: 2, bannedMembers: 0, rooms: 1, occupiedSeats: 0, reports: 1,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports
    .mockResolvedValueOnce({ reports: [firstReport], nextCursor: null })
    .mockReturnValueOnce(lateRead.promise)
    .mockResolvedValueOnce({ reports: [nextReport], nextCursor: null });

  render(<AdminPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Bildirimleri aç' }));
  await screen.findByText(firstReport.message);
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri yenile' }));
  expect(gateway.listAdminChatReports).toHaveBeenLastCalledWith('admin', 'pending', null, expect.any(AbortSignal));
  const reportSignal: AbortSignal = gateway.listAdminChatReports.mock.lastCall?.[3];
  expect(reportSignal.aborted).toBe(false);

  mfa.getAdminMfaState.mockReturnValueOnce(freshVerification.promise);
  const nextAccount = { id: nextId, email: `${nextId}@example.test` };
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => {
    if (nextId === 'admin') notifyAccount(null);
    notifyAccount(nextAccount);
    expect(reportSignal.aborted).toBe(true);
  });
  expect(screen.queryByText(firstReport.message)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Bildirimleri aç' })).toBeNull();
  expect(gateway.getAdminMembers).toHaveBeenCalledOnce();
  expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2);

  await act(() => freshVerification.resolve({ status: 'verified' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Bildirimleri aç' }));
  await screen.findByText(nextReport.message);
  await act(() => lateRead.resolve({ reports: [firstReport], nextCursor: null }));
  expect(screen.queryByText(firstReport.message)).toBeNull();
  expect(screen.getByText(nextReport.message)).toBeTruthy();
  expect(gateway.listAdminChatReports).toHaveBeenLastCalledWith(nextAccount.id, 'pending', null, expect.any(AbortSignal));
});

it('cancels a closed report queue read without revoking the current dashboard', async () => {
  const lateRead = Promise.withResolvers<ChatReports>();
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 1, verifiedMembers: 1, bannedMembers: 0, rooms: 0, occupiedSeats: 0, reports: 0,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports.mockReturnValueOnce(lateRead.promise).mockResolvedValue({ reports: [], nextCursor: null });

  render(<AdminPage />);
  const statistics = await screen.findByRole('region', { name: 'Site istatistikleri' });
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri aç' }));
  await waitFor(() => expect(gateway.listAdminChatReports).toHaveBeenCalledOnce());
  const reportSignal: AbortSignal = gateway.listAdminChatReports.mock.lastCall?.[3];
  expect(reportSignal.aborted).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri kapat' }));
  expect(reportSignal.aborted).toBe(true);
  expect(gateway.getAdminSummary.mock.lastCall?.[1].aborted).toBe(false);
  await act(() => lateRead.reject(new AdminAccessDeniedError('etut_auth_required', 'Eski bildirim erişimi kapandı.')));

  expect(screen.getByRole('region', { name: 'Site istatistikleri' })).toBe(statistics);
  expect(screen.queryByText('Eski bildirim erişimi kapandı.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri aç' }));
  await screen.findByText('Bu sayfada bildirim yok.');
  const nextSignal: AbortSignal = gateway.listAdminChatReports.mock.lastCall?.[3];
  expect(nextSignal).not.toBe(reportSignal);
  expect(nextSignal.aborted).toBe(false);
});

it('cancels a pending report decision when the same administrator signs in again', async () => {
  const account = { id: 'admin', email: 'admin@example.test' };
  const report: ChatReport = {
    messageId: '00000000-0000-4000-8000-000000000001', message: 'Önceki oturumun bildirimi',
    sentAt: '2026-12-08T10:30:00Z', roomName: 'Etüt', senderLabel: 'Öğrenci', reporterCount: 1, review: null,
  };
  const saved = { decision: 'violation', reviewedAt: report.sentAt } as const;
  const lateDecision = Promise.withResolvers<typeof saved>();
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 1, verifiedMembers: 1, bannedMembers: 0, rooms: 0, occupiedSeats: 0, reports: 1,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 0, members: [] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports.mockResolvedValueOnce({ reports: [report], nextCursor: null });
  gateway.reviewAdminChatReport.mockReturnValueOnce(lateDecision.promise);
  render(<AdminPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Bildirimleri aç' }));
  fireEvent.click(await screen.findByRole('button', { name: 'İhlal olarak işaretle ve gizle' }));
  const decisionSignal: AbortSignal = gateway.reviewAdminChatReport.mock.lastCall?.[3];
  expect(decisionSignal.aborted).toBe(false);
  mfa.getAdminMfaState.mockResolvedValueOnce({ status: 'challenge', factorId: 'saved-factor' });
  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => {
    notifyAccount(null);
    expect(decisionSignal.aborted).toBe(true);
    notifyAccount(account);
  });
  await screen.findByLabelText('Altı haneli doğrulama kodu');
  await act(() => lateDecision.resolve(saved));

  expect(screen.queryByText(report.message)).toBeNull();
  expect(screen.queryByText('Mesaj sohbetten gizlendi.')).toBeNull();
  expect(gateway.listAdminChatReports).toHaveBeenCalledOnce();
});

it.each([
  { operation: 'listAdminChatReports', action: 'Bildirimleri yenile', code: 'etut_auth_required' },
  { operation: 'reviewAdminChatReport', action: 'İhlal olarak işaretle ve gizle', code: 'etut_admin_mfa_required' },
  { operation: 'getAdminSummary', action: 'Yenile', code: 'etut_admin_required' },
  { operation: 'setMemberBan', action: 'member@example.test için erişimi engelle', code: 'etut_admin_required' },
] as const)('closes restricted data when $operation denies access without an auth event', async ({ operation, action, code }) => {
  const email = 'member@example.test';
  const report: ChatReport = {
    messageId: '00000000-0000-4000-8000-000000000001', message: 'Kapalı yönetim kanıtı',
    sentAt: '2026-12-08T10:30:00Z', roomName: 'Etüt', senderLabel: 'Öğrenci', reporterCount: 1, review: null,
  };
  const member: AdminMember = {
    id: 'member', email, username: 'ogrenci_17', createdAt: '2026-12-03T15:00:00Z',
    verified: true, bannedAt: null, isAdmin: false,
  };
  const denied = new AdminAccessDeniedError(code, 'Yönetim erişimini tekrar doğrula.');
  gateway.isAdmin.mockResolvedValue(true);
  gateway.getAdminSummary.mockResolvedValue({
    members: 2, verifiedMembers: 2, bannedMembers: 0, rooms: 1, occupiedSeats: 0, reports: 1,
  });
  gateway.getAdminMembers.mockResolvedValue({ total: 1, members: [member] });
  gateway.getModerationLog.mockResolvedValue([]);
  gateway.listAdminChatReports.mockResolvedValue({ reports: [report], nextCursor: null });

  render(<AdminPage />);
  await screen.findByText(email);
  fireEvent.click(screen.getByRole('button', { name: 'Bildirimleri aç' }));
  await screen.findByText(report.message);

  const lateAudit = Promise.withResolvers<ModerationEvent[]>();
  gateway.getModerationLog.mockReturnValueOnce(lateAudit.promise);
  if (operation !== 'getAdminSummary') fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  gateway[operation].mockRejectedValueOnce(denied);
  fireEvent.click(screen.getByRole('button', { name: action }));
  const auditSignal: AbortSignal = gateway.getModerationLog.mock.lastCall?.[1];
  const reportSignal: AbortSignal = gateway.listAdminChatReports.mock.lastCall?.[3];
  await screen.findByText(denied.message);
  expect(auditSignal.aborted).toBe(true);
  expect(reportSignal.aborted).toBe(true);
  await act(() => lateAudit.resolve([]));
  expect(screen.queryByText(report.message)).toBeNull();
  expect(screen.queryByText(email)).toBeNull();
  expect(screen.queryByRole('region', { name: 'Site istatistikleri' })).toBeNull();
  expect(gateway.isAdmin).toHaveBeenCalledOnce();

  const [notifyAccount] = gateway.subscribeAccount.mock.calls[0];
  await act(() => notifyAccount({ id: 'admin', email: 'admin@example.test' }));
  expect(screen.getByRole('alert').textContent).toBe(denied.message);
  expect(gateway.isAdmin).toHaveBeenCalledOnce();

  mfa.getAdminMfaState.mockResolvedValue({ status: 'challenge', factorId: 'existing-factor' });
  fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
  await screen.findByLabelText('Altı haneli doğrulama kodu');
  expect(gateway.isAdmin).toHaveBeenCalledTimes(2);
  expect(mfa.getAdminMfaState).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(report.message)).toBeNull();
});
