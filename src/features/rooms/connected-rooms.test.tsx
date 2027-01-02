// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AccountAccessDeniedError, RoomAccessDeniedError, SeatUnavailableError } from './access-error';
import type { RoomPlaylist } from './playlist-model';
import type { Account, ConnectedRoom, ProgressSummary, RoomDirectory, RoomDirectoryCursors, RoomInvite } from './rooms-gateway';
import EtutApp from './etut-app';

const gateway = vi.hoisted(() => ({
  getAccount: vi.fn(),
  getProfile: vi.fn(),
  completeProfile: vi.fn(),
  isAdmin: vi.fn(),
  subscribeAccount: vi.fn(),
  authenticate: vi.fn(),
  signOut: vi.fn(),
  listRoomDirectory: vi.fn(),
  createRoom: vi.fn(),
  joinRoom: vi.fn(),
  leaveRoom: vi.fn(),
  getInvite: vi.fn(),
  rotateRoomInvite: vi.fn(),
  subscribeRooms: vi.fn(),
  getRound: vi.fn(),
  getRoundProgress: vi.fn(),
  startRound: vi.fn(),
  getChat: vi.fn(),
  sendMessage: vi.fn(),
  reportMessage: vi.fn(),
  setChatBlock: vi.fn(),
  getPlaylist: vi.fn(),
  subscribeSession: vi.fn(),
  getProgress: vi.fn(),
  setGoal: vi.fn(),
}));

vi.mock('./rooms-gateway', () => ({
  isRoomsGatewayConfigured: () => true,
  getRoomsGateway: () => gateway,
}));

const account: Account = { id: 'student', email: 'student@example.test' };
const profile = { username: 'ogrenci_17', age: 17, noticeVersion: '2026-12-03', acknowledgedAt: '2026-12-03T15:00:00Z' };
const progressSummary: ProgressSummary = {
  targetMinutes: 60,
  todayMinutes: 25,
  weekStart: '2026-11-30',
  myRank: 1,
  myPoints: 12,
  leaderboard: [{ rank: 1, label: 'Öğrenci AA', points: 12, isMe: true }],
  feedback: [{ tag: 'helpful', count: 1 }],
};
const publicRoom: ConnectedRoom = {
  id: 'public-room',
  name: 'Matematik etüdü',
  subject: 'Matematik',
  capacity: 5,
  participants: 2,
  visibility: 'public',
  workMinutes: 30,
  breakMinutes: 5,
  status: 'waiting',
  occupiedSeats: [1, 4],
  ownerId: 'host',
  mySeat: null,
  inviteToken: null,
};
const token = 'a'.repeat(48);
const invitation: RoomInvite = {
  id: 'private-room', name: 'Arkadaşlarla fizik', subject: 'Fizik', capacity: 6, requiresPassword: true,
};
const ownedPrivateRoom: ConnectedRoom = {
  ...publicRoom,
  id: invitation.id,
  name: invitation.name,
  subject: invitation.subject,
  capacity: invitation.capacity,
  participants: 1,
  visibility: 'private',
  occupiedSeats: [1],
  ownerId: account.id,
  mySeat: 1,
  inviteToken: token,
};
let authUpdate: (account: Account | null) => void;
let roomUpdate: () => void;
let sessionUpdate: () => void;
let database: ConnectedRoom[];

function directoryFor(rooms: ConnectedRoom[]): RoomDirectory {
  return {
    publicPage: { rooms: rooms.filter(room => room.visibility === 'public'), nextCursor: null },
    privatePage: {
      rooms: rooms.filter(room => room.visibility === 'private' && room.ownerId === account.id), nextCursor: null,
    },
    activeRoom: rooms.find(room => room.mySeat !== null) ?? null,
  };
}

function expectDirectoryCounts(rooms: number, seats: number) {
  expect(screen.getByText('açık oda').textContent?.trim()).toBe(`${rooms} açık oda`);
  expect(screen.getByText('boş sandalye').textContent?.trim()).toBe(`${seats} boş sandalye`);
}

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState({}, '', '/salon');
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  for (const [method, value] of [
    ['showModal', function (this: HTMLDialogElement) { this.setAttribute('open', ''); }],
    ['close', function (this: HTMLDialogElement) { this.removeAttribute('open'); }],
  ] as const) {
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value });
  }
  database = [publicRoom];
  gateway.getAccount.mockResolvedValue(account);
  gateway.getProfile.mockResolvedValue(profile);
  gateway.isAdmin.mockResolvedValue(false);
  gateway.subscribeAccount.mockImplementation((listener: typeof authUpdate) => {
    authUpdate = listener;
    return vi.fn();
  });
  gateway.subscribeRooms.mockImplementation((listener: typeof roomUpdate) => {
    roomUpdate = listener;
    return vi.fn();
  });
  gateway.listRoomDirectory.mockImplementation(async () => directoryFor(database));
  gateway.getRound.mockImplementation(async () => ({
    round: 0,
    startedAt: null,
    serverNow: Date.now(),
    workMinutes: 30,
    breakMinutes: 5,
  }));
  gateway.getPlaylist.mockImplementation(async () => ({ tracks: [], selectedId: null, startedAt: null, serverNow: Date.now() }));
  gateway.subscribeSession.mockImplementation((_roomId, listener: typeof sessionUpdate) => {
    sessionUpdate = listener;
    return vi.fn();
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('waits for an account, lists current rooms, and removes room data at sign-out', async () => {
  gateway.getAccount.mockResolvedValue(null);
  gateway.signOut.mockImplementation(async () => {
    authUpdate(null);
    return true;
  });
  render(<EtutApp />);
  await screen.findByText(/Ortak odaları görmek/);
  expect(gateway.listRoomDirectory).not.toHaveBeenCalled();

  act(() => authUpdate(account));
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(screen.queryByRole('button', { name: /Matematik etüdü, A4 sandalyesi/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
  await waitFor(() => expect(gateway.signOut).toHaveBeenCalledOnce());
  await screen.findByText(/Ortak odaları görmek/);
});

it.each([false, true])('preserves a new session when the old room exit completes (same account: %s)', async (sameAccount) => {
  const leave = Promise.withResolvers<void>();
  const nextAccount = sameAccount ? account : { id: 'other-student', email: 'new@example.test' };
  database = [ownedPrivateRoom];
  gateway.leaveRoom.mockReturnValueOnce(leave.promise);
  gateway.getInvite.mockResolvedValue(invitation);
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
  expect(gateway.leaveRoom).toHaveBeenCalledExactlyOnceWith(account.id, ownedPrivateRoom.id, expect.any(AbortSignal));
  const leaveSignal = gateway.leaveRoom.mock.lastCall?.[2] as AbortSignal;
  expect(leaveSignal.aborted).toBe(false);
  expect(gateway.signOut).not.toHaveBeenCalled();

  database = [publicRoom];
  act(() => {
    authUpdate(null);
    expect(leaveSignal.aborted).toBe(true);
    authUpdate(nextAccount);
    window.history.replaceState({}, '', `/salon?davet=${token}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await screen.findByRole('dialog', { name: 'Özel oda daveti' });
  await act(async () => leave.resolve());

  expect(gateway.signOut).not.toHaveBeenCalled();
  expect(gateway.getInvite).toHaveBeenCalledWith(nextAccount.id, token, expect.any(AbortSignal));
  expect(screen.getByRole('dialog', { name: 'Özel oda daveti' })).toBeTruthy();
  expect(window.location.search).toBe(`?davet=${token}`);
});

it('lets the same session sign out after the room access check denies it', async () => {
  database = [ownedPrivateRoom];
  gateway.leaveRoom.mockRejectedValueOnce(new RoomAccessDeniedError(
    'etut_member_banned', 'Hesabının salona erişimi durduruldu.',
  ));
  gateway.signOut.mockImplementation(async () => {
    authUpdate(null);
    return true;
  });
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));

  await screen.findByRole('link', { name: 'Giriş yap' });
  expect(gateway.leaveRoom).toHaveBeenCalledExactlyOnceWith(account.id, ownedPrivateRoom.id, expect.any(AbortSignal));
  expect(gateway.signOut).toHaveBeenCalledExactlyOnceWith(account.id, expect.any(AbortSignal));
});

it('reloads the profile, directory and unchanged invite after batched same-account reauthentication', async () => {
  const refreshedProfile = Promise.withResolvers<typeof profile>();
  const oldDirectoryRead = Promise.withResolvers<RoomDirectory>();
  const oldInviteRead = Promise.withResolvers<RoomInvite>();
  const refreshedInvite = { ...invitation, name: 'Güncel fizik etüdü' };
  const oldPrivateRoom = { ...ownedPrivateRoom, mySeat: null, participants: 0, occupiedSeats: [] };
  database = [publicRoom, oldPrivateRoom];
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getProfile.mockResolvedValueOnce(profile).mockReturnValueOnce(refreshedProfile.promise);
  gateway.isAdmin.mockResolvedValueOnce(true).mockResolvedValue(false);
  gateway.getInvite.mockResolvedValueOnce(invitation).mockResolvedValue(refreshedInvite);
  render(<EtutApp />);
  await screen.findByRole('link', { name: 'Yönetim' });
  await screen.findByRole('dialog', { name: 'Özel oda daveti' });
  gateway.listRoomDirectory.mockReturnValueOnce(oldDirectoryRead.promise);
  gateway.getInvite.mockReturnValueOnce(oldInviteRead.promise);
  act(() => { window.dispatchEvent(new Event('focus')); });
  const directorySignal = gateway.listRoomDirectory.mock.lastCall?.[2] as AbortSignal;
  const inviteSignal = gateway.getInvite.mock.lastCall?.[2] as AbortSignal;
  expect(directorySignal.aborted).toBe(false);
  expect(inviteSignal.aborted).toBe(false);
  const previousReads = gateway.listRoomDirectory.mock.calls.length;

  database = [publicRoom];
  act(() => {
    authUpdate(null);
    expect(directorySignal.aborted).toBe(true);
    expect(inviteSignal.aborted).toBe(true);
    authUpdate(account);
  });
  expect(screen.queryByRole('link', { name: 'Yönetim' })).toBeNull();
  expect(screen.queryByRole('dialog', { name: 'Özel oda daveti' })).toBeNull();
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(previousReads);
  await waitFor(() => expect(gateway.getProfile).toHaveBeenCalledTimes(2));

  await act(async () => refreshedProfile.resolve(profile));
  const dialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  expect(dialog.getByRole('heading', { name: refreshedInvite.name })).toBeTruthy();
  expect(gateway.getInvite).toHaveBeenNthCalledWith(3, account.id, token, expect.any(AbortSignal));
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(previousReads + 1);

  await act(async () => {
    oldDirectoryRead.resolve(directoryFor([ownedPrivateRoom]));
    oldInviteRead.reject(new AccountAccessDeniedError('Eski oturum artık geçerli değil.'));
  });
  expect(dialog.getByRole('heading', { name: refreshedInvite.name })).toBeTruthy();
  expect(screen.queryByRole('button', { name: invitation.name })).toBeNull();
  expect(screen.queryByRole('heading', { name: invitation.name })).toBeNull();
  expect(screen.queryByRole('main', { name: 'Salon erişimi' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Yönetim' })).toBeNull();
});

it('discards a profile response from before same-account reauthentication', async () => {
  const oldProfile = Promise.withResolvers<null>();
  gateway.getProfile.mockReturnValueOnce(oldProfile.promise).mockResolvedValue(profile);
  gateway.isAdmin.mockResolvedValueOnce(true).mockResolvedValue(false);
  render(<EtutApp />);
  await waitFor(() => expect(gateway.getProfile).toHaveBeenCalledOnce());

  act(() => {
    authUpdate(null);
    authUpdate(account);
  });
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  await act(async () => oldProfile.resolve(null));

  expect(screen.queryByRole('heading', { name: 'Profilini tamamla' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Yönetim' })).toBeNull();
});

it('keeps only the current session action pending after a delayed room exit', async () => {
  const oldLeave = Promise.withResolvers<void>();
  const newSignOut = Promise.withResolvers<boolean>();
  database = [ownedPrivateRoom];
  gateway.leaveRoom.mockReturnValueOnce(oldLeave.promise);
  gateway.signOut.mockReturnValueOnce(newSignOut.promise);
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  const signOut = screen.getByRole<HTMLButtonElement>('button', { name: 'Çıkış yap' });
  fireEvent.click(signOut);
  expect(signOut.disabled).toBe(true);

  database = [publicRoom];
  act(() => {
    authUpdate(null);
    authUpdate(account);
  });
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(signOut.disabled).toBe(false);
  fireEvent.click(signOut);
  expect(gateway.signOut).toHaveBeenCalledOnce();
  expect(signOut.disabled).toBe(true);

  await act(async () => oldLeave.resolve());
  expect(gateway.signOut).toHaveBeenCalledOnce();
  expect(signOut.disabled).toBe(true);
  await act(async () => newSignOut.resolve(true));
  expect(signOut.disabled).toBe(false);
});

it('hides a room action error after same-account reauthentication', async () => {
  const message = 'Oda bağlantısı şu anda kullanılamıyor.';
  database = [ownedPrivateRoom];
  gateway.leaveRoom.mockRejectedValueOnce(new Error(message));
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
  await screen.findByText(message);

  database = [publicRoom];
  act(() => {
    authUpdate(null);
    authUpdate(account);
  });
  expect(screen.queryByText(message)).toBeNull();
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(screen.queryByText(message)).toBeNull();
});

it('lets an existing account complete its private profile before showing the salon', async () => {
  gateway.getProfile.mockResolvedValue(null);
  gateway.completeProfile.mockResolvedValue(profile);
  render(<EtutApp />);
  await screen.findByRole('heading', { name: 'Profilini tamamla' });
  expect(screen.queryByRole('heading', { name: 'Etüt salonu' })).toBeNull();
  expect(gateway.listRoomDirectory).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Kullanıcı adı'), { target: { value: profile.username } });
  fireEvent.change(screen.getByLabelText('Yaş'), { target: { value: String(profile.age) } });
  fireEvent.click(screen.getByRole('checkbox', { name: /aydınlatma metnini okudum/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet ve salona geç' }));
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  expect(gateway.completeProfile).toHaveBeenCalledWith(account.id, {
    username: profile.username, age: profile.age, noticeVersion: profile.noticeVersion,
  }, expect.any(AbortSignal));
});

it('keeps the room invitation on the link to sign in', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getAccount.mockResolvedValue(null);
  render(<EtutApp />);

  const signIn = await screen.findByRole('link', { name: 'Giriş yap' });
  expect(signIn.getAttribute('href')).toBe(`/giris?davet=${token}`);
  expect(gateway.getInvite).not.toHaveBeenCalled();
});

it('replaces the initial directory loader with one retry alert in both views and restores the room counts', async () => {
  const initial = Promise.withResolvers<RoomDirectory>();
  const retry = Promise.withResolvers<RoomDirectory>();
  const message = 'Odalar geçici olarak yüklenemedi.';
  gateway.listRoomDirectory.mockReturnValueOnce(initial.promise).mockReturnValueOnce(retry.promise);
  render(<EtutApp />);
  await screen.findByText('Odalar yükleniyor…');
  await act(async () => initial.reject(new Error(message)));

  const discovery = within(screen.getByRole('region', { name: 'Etüt odalarını bul' }));
  for (const view of ['Plan', 'Liste']) {
    fireEvent.click(discovery.getByRole('button', { name: view }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(message);
    expect(screen.queryByText(/Odalar yükleniyor|Henüz herkese açık oda yok|Bu sayfada açık oda yok/)).toBeNull();
    expect(screen.getByRole('main').textContent).not.toMatch(/\d+\s+(açık oda|boş sandalye)/);
    expect(discovery.getByRole('alert')).toBe(alert);
  }

  const button = within(screen.getByRole('alert')).getByRole<HTMLButtonElement>('button', { name: 'Tekrar dene' });
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(2);

  await act(async () => retry.resolve(directoryFor(database)));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(discovery.getByRole('button', { name: /Matematik etüdü/ })).toBeTruthy();
  expectDirectoryCounts(1, 3);
});

it('shows zero counts and the empty state when the directory confirms there are no public rooms', async () => {
  database = [];
  render(<EtutApp />);
  await screen.findByText(/Henüz herkese açık oda yok/);
  expect(screen.queryByRole('alert')).toBeNull();
  expectDirectoryCounts(0, 0);
});

it('localizes a network interruption and recovers when the browser comes online', async () => {
  gateway.listRoomDirectory.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  render(<EtutApp />);

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('İnternet bağlantını kontrol et.');
  expect(alert.textContent).not.toContain('Failed to fetch');
  act(() => { window.dispatchEvent(new Event('online')); });
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the last room counts and seat selection usable when a directory refresh fails', async () => {
  render(<EtutApp />);
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  const message = 'Oda listesi güncellenemedi.';
  gateway.listRoomDirectory.mockRejectedValueOnce(new Error(message));
  act(() => roomUpdate());

  expect((await screen.findByRole('alert')).textContent).toContain(message);
  expectDirectoryCounts(1, 3);
  fireEvent.click(screen.getByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'A3 sandalyesine otur' }).disabled).toBe(false);
});

it('filters the plan and list without renumbering desks or moving a student when the last chair fills', async () => {
  const full = { ...publicRoom, id: 'full', name: 'Fizik', participants: 5, occupiedSeats: [1, 2, 3, 4, 5] };
  const alternate = { ...publicRoom, id: 'other', name: 'Kimya' };
  database = [full, publicRoom, alternate, { ...ownedPrivateRoom, mySeat: null }];
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Matematik etüdü, B3 sandalyesi' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Dolu odaları gizle' }));
  expect(screen.queryByRole('button', { name: /Fizik/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Kimya, C2 sandalyesi' })).toBeTruthy();
  expect(screen.getByRole('button', { name: invitation.name })).toBeTruthy();
  expectDirectoryCounts(3, 6);
  fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
  expect(screen.queryByRole('button', { name: /Fizik/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'B3 sandalyesine otur' })).toBeTruthy();

  database = [full, { ...full, id: publicRoom.id, name: publicRoom.name }, alternate];
  await act(async () => roomUpdate());
  expect(screen.getByText(/Başka bir masa seç/).textContent).toContain('B3');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Oda dolu' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Kimya/ }));
  expect(screen.getByRole('button', { name: 'C2 sandalyesine otur' })).toBeTruthy();
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('keeps pagination usable when the availability filter hides an entire public page', async () => {
  const full = { ...publicRoom, participants: 5, occupiedSeats: [1, 2, 3, 4, 5] };
  const cursor = { id: full.id, createdAt: '2026-12-08T01:30:00.001521+00:00' };
  gateway.listRoomDirectory.mockResolvedValueOnce({
    ...directoryFor([]), publicPage: { rooms: [full], nextCursor: cursor },
  }).mockResolvedValueOnce(directoryFor([{ ...publicRoom, id: 'older-room' }]));
  render(<EtutApp />);
  const filter = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'Dolu odaları gizle' });
  fireEvent.click(filter);
  expect(screen.getByText('Bu sayfada boş sandalye yok.')).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: 'Seçilen oda' })).toBeNull();
  expect(gateway.listRoomDirectory).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  expect(filter.checked).toBe(true);
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, {
    publicCursor: cursor, privateCursor: null,
  }, expect.any(AbortSignal));
});

it('navigates public and private pages independently and refreshes the selected pages', async () => {
  const olderPublic = { ...publicRoom, id: 'older-public', name: 'Önceki matematik odası' };
  const privateRoom = { ...publicRoom, id: 'owned-private', name: 'Özel etüt', ownerId: account.id, visibility: 'private' } as const;
  const olderPrivate = { ...privateRoom, id: 'older-private', name: 'Önceki özel oda' };
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.001521+00:00' };
  const privateCursor = { id: privateRoom.id, createdAt: '2026-12-08T01:20:00.001524+00:00' };
  gateway.listRoomDirectory.mockImplementation(async (_accountId: string, cursors: RoomDirectoryCursors) => ({
    publicPage: cursors.publicCursor
      ? { rooms: [olderPublic], nextCursor: null }
      : { rooms: [publicRoom], nextCursor: publicCursor },
    privatePage: cursors.privateCursor
      ? { rooms: [olderPrivate], nextCursor: null }
      : { rooms: [privateRoom], nextCursor: privateCursor },
    activeRoom: null,
  }));

  render(<EtutApp />);
  const openPages = within(await screen.findByRole('navigation', { name: 'Açık oda sayfaları' }));
  fireEvent.click(openPages.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: /Önceki matematik odası, A2 sandalyesi/ });
  expect(screen.getByRole('button', { name: 'Özel etüt' })).toBeTruthy();
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor: null }, expect.any(AbortSignal));

  const ownPages = within(screen.getByRole('navigation', { name: 'Özel oda sayfaları' }));
  fireEvent.click(ownPages.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: 'Önceki özel oda' });
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor }, expect.any(AbortSignal));

  act(() => roomUpdate());
  await waitFor(() => expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(4));
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor }, expect.any(AbortSignal));
  fireEvent.click(openPages.getByRole('button', { name: 'Önceki sayfa' }));
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(screen.getByRole('button', { name: 'Önceki özel oda' })).toBeTruthy();
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor: null, privateCursor }, expect.any(AbortSignal));
});

it('only announces the requested page and can return to the first public page without resetting private rooms', async () => {
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.001521+00:00' };
  const secondCursor = { id: 'second', createdAt: '2026-12-08T01:30:00.001520+00:00' };
  const privateCursor = { id: ownedPrivateRoom.id, createdAt: '2026-12-08T01:20:00.001524+00:00' };
  const first = {
    publicPage: { rooms: [publicRoom], nextCursor: publicCursor },
    privatePage: { rooms: [{ ...ownedPrivateRoom, mySeat: null }], nextCursor: privateCursor },
    activeRoom: null,
  };
  const ownSecond = { ...first, privatePage: { rooms: [], nextCursor: null } };
  const pending = Promise.withResolvers<RoomDirectory>();
  gateway.listRoomDirectory.mockResolvedValueOnce(first).mockResolvedValueOnce(ownSecond)
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({ ...ownSecond, publicPage: { rooms: [], nextCursor: null } })
    .mockResolvedValueOnce(ownSecond);
  render(<EtutApp />);
  const open = await screen.findByRole('navigation', { name: 'Açık oda sayfaları' });
  const own = screen.getByRole('navigation', { name: 'Özel oda sayfaları' });
  const next = (nav: HTMLElement) => within(nav).getByRole('button', { name: 'Sonraki sayfa' });
  expect(open.textContent).toContain('Sayfa 1');
  fireEvent.click(next(own));
  await waitFor(() => expect(own.textContent).toContain('Sayfa 2'));
  fireEvent.click(next(open));
  expect(open.textContent).toContain('Yükleniyor…');
  expect(own.textContent).toContain('Sayfa 2');
  expect(own.textContent).not.toContain('Yükleniyor…');
  await act(async () => pending.resolve({
    ...ownSecond, publicPage: { rooms: [{ ...publicRoom, id: 'second' }], nextCursor: secondCursor },
  }));
  expect(open.textContent).toContain('Sayfa 2');
  fireEvent.click(next(open));
  const firstButton = await within(open).findByRole('button', { name: 'İlk sayfa' });
  expect(open.textContent).toContain('Sayfa 3');
  expect(screen.getByText('Bu sayfada açık oda yok.')).toBeTruthy();
  fireEvent.click(firstButton);
  await waitFor(() => expect(open.textContent).toContain('Sayfa 1'));
  expect(own.textContent).toContain('Sayfa 2');
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor: null, privateCursor }, expect.any(AbortSignal));
});

it('resumes a private guest membership supplied outside the directory pages', async () => {
  const activeRoom = { ...publicRoom, id: 'off-page', name: 'Davetli eski oda', visibility: 'private', mySeat: 4 } as const;
  gateway.listRoomDirectory.mockResolvedValueOnce({
    publicPage: { rooms: [publicRoom], nextCursor: null }, privatePage: { rooms: [], nextCursor: null }, activeRoom,
  });
  gateway.leaveRoom.mockResolvedValue(undefined);
  render(<EtutApp />);

  await screen.findByRole('heading', { name: 'Davetli eski oda', level: 1 });
  const table = within(screen.getByRole('region', { name: 'Masa düzeni' }));
  expect(table.getByText('4. sandalye · Sen')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  expect(gateway.leaveRoom).toHaveBeenCalledWith(account.id, activeRoom.id, expect.any(AbortSignal));
  expect(screen.queryByText(activeRoom.name)).toBeNull();
});

it('keeps the displayed list when a page fails and retries the requested cursor', async () => {
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.050907+00:00' };
  const empty = { privatePage: { rooms: [], nextCursor: null }, activeRoom: null };
  const older = { ...publicRoom, id: 'older-public', name: 'Daha eski açık etüt' };
  gateway.listRoomDirectory
    .mockResolvedValueOnce({ ...empty, publicPage: { rooms: [publicRoom], nextCursor: publicCursor } })
    .mockRejectedValueOnce(new Error('Oda listesi yüklenemedi.'))
    .mockResolvedValueOnce({ ...empty, publicPage: { rooms: [older], nextCursor: null } });

  render(<EtutApp />);
  const pages = within(await screen.findByRole('navigation', { name: 'Açık oda sayfaları' }));
  fireEvent.click(pages.getByRole('button', { name: 'Sonraki sayfa' }));
  const error = await screen.findByRole('alert');
  expect(screen.getByRole('navigation', { name: 'Açık oda sayfaları' }).textContent).toContain('Sayfa 1');
  expect(screen.getByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ })).toBeTruthy();
  fireEvent.click(within(error).getByRole('button', { name: 'Tekrar dene' }));
  await screen.findByRole('button', { name: /Daha eski açık etüt, A2 sandalyesi/ });
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor: null }, expect.any(AbortSignal));
});

it('clears paged results on account denial and restarts recovery on the first pages', async () => {
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.050907+00:00' };
  const detachedPrivateRoom = { ...ownedPrivateRoom, mySeat: null, participants: 0, occupiedSeats: [] };
  const firstDirectory = directoryFor([publicRoom, detachedPrivateRoom]);
  const latePage = Promise.withResolvers<RoomDirectory>();
  gateway.listRoomDirectory
    .mockResolvedValueOnce({ ...firstDirectory, publicPage: { rooms: [publicRoom], nextCursor: publicCursor } })
    .mockReturnValueOnce(latePage.promise)
    .mockRejectedValueOnce(new RoomAccessDeniedError('etut_member_banned', 'Hesabının salona erişimi durduruldu.'));

  render(<EtutApp />);
  expect(await screen.findByRole('button', { name: invitation.name })).toBeTruthy();
  const pages = within(screen.getByRole('navigation', { name: 'Açık oda sayfaları' }));
  fireEvent.click(pages.getByRole('button', { name: 'Sonraki sayfa' }));
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor: null }, expect.any(AbortSignal));
  const pageSignal = gateway.listRoomDirectory.mock.lastCall?.[2] as AbortSignal;
  expect(pageSignal.aborted).toBe(false);
  act(() => roomUpdate());
  expect(pageSignal.aborted).toBe(true);

  const blocked = await screen.findByRole('main', { name: 'Salon erişimi' });
  expect(screen.queryByRole('button', { name: invitation.name })).toBeNull();
  await act(async () => latePage.resolve(directoryFor([ownedPrivateRoom])));
  expect(screen.getByRole('main', { name: 'Salon erişimi' })).toBe(blocked);
  expect(screen.queryByText(invitation.name)).toBeNull();

  fireEvent.click(within(blocked).getByRole('button', { name: 'Tekrar dene' }));
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor: null, privateCursor: null }, expect.any(AbortSignal));
  expect(screen.queryByText(invitation.name)).toBeNull();
});

it('takes the requested available seat, resumes membership, and frees the seat on leave', async () => {
  gateway.joinRoom.mockImplementation(async () => {
    const joined = { ...publicRoom, participants: 3, occupiedSeats: [1, 3, 4], mySeat: 3 };
    database = [joined];
    return joined;
  });
  gateway.leaveRoom.mockImplementation(async () => { database = [publicRoom]; });
  const original = render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'A3 sandalyesine otur' }));
  await screen.findByRole('heading', { name: 'Matematik etüdü', level: 1 });
  const table = within(screen.getByRole('region', { name: 'Masa düzeni' }));
  expect(table.getByText('3. sandalye · Sen')).toBeTruthy();
  expect(table.getByText(profile.username)).toBeTruthy();
  expect(gateway.joinRoom).toHaveBeenCalledWith(account.id, { roomId: publicRoom.id, seat: 3 }, expect.any(AbortSignal));

  original.unmount();
  render(<EtutApp />);
  await screen.findByRole('heading', { name: 'Matematik etüdü', level: 1 });
  expect(screen.getByText('Ortak sayaç')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  expect(await screen.findByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ })).toBeTruthy();
  expect(gateway.leaveRoom).toHaveBeenCalledWith(account.id, publicRoom.id, expect.any(AbortSignal));
});

it('requires a new choice when a selected seat fills, across map and list views', async () => {
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ }));
  database = [{ ...publicRoom, participants: 3, occupiedSeats: [1, 3, 4] }];
  act(() => roomUpdate());

  const details = within(screen.getByRole('complementary', { name: 'Seçilen oda' }));
  expect((await details.findByText(/Başka bir sandalye seç/)).textContent).toContain('A3');
  expect(details.getByRole<HTMLButtonElement>('button', { name: 'Sandalye seç' }).disabled).toBe(true);
  expect(details.queryByRole('button', { name: /sandalyesine otur/ })).toBeNull();
  expect(details.queryByRole('button', { pressed: true })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
  expect(details.queryByRole('button', { name: 'A3 sandalyesi' })).toBeNull();
  fireEvent.click(details.getByRole('button', { name: 'A5 sandalyesi' }));
  expect(details.queryByText(/Başka bir sandalye seç/)).toBeNull();
  expect(gateway.joinRoom).not.toHaveBeenCalled();
  gateway.joinRoom.mockResolvedValue({ ...database[0], participants: 4, occupiedSeats: [1, 3, 4, 5], mySeat: 5 });
  fireEvent.click(details.getByRole('button', { name: 'A5 sandalyesine otur' }));
  await waitFor(() => expect(gateway.joinRoom).toHaveBeenCalledExactlyOnceWith(
    account.id, { roomId: publicRoom.id, seat: 5 }, expect.any(AbortSignal),
  ));
});

it('locks a rejected suggestion during a failed refresh and recovers when the room reopens', async () => {
  gateway.joinRoom.mockRejectedValueOnce(new SeatUnavailableError('Oda doldu.'));
  render(<EtutApp />);
  const join = await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  gateway.listRoomDirectory.mockRejectedValueOnce(new TypeError('offline'));
  fireEvent.click(join);
  const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Güncelleme gerekli' }).disabled).toBe(true);
  database = [{ ...publicRoom, participants: 5, occupiedSeats: [1, 2, 3, 4, 5] }];
  fireEvent.click(retry);
  expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Oda dolu' })).disabled).toBe(true);
  expect(screen.getByText(/Başka bir masa seç/).textContent).toContain('A2');
  database = [{ ...publicRoom }];
  act(() => roomUpdate());
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  expect(gateway.joinRoom).toHaveBeenCalledTimes(1);
});

it('does not overwrite a newer selection when an earlier seat request is rejected', async () => {
  const join = Promise.withResolvers<ConnectedRoom>();
  gateway.joinRoom.mockReturnValueOnce(join.promise);
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'A2 sandalyesine otur' }));
  fireEvent.click(screen.getByRole('button', { name: /Matematik etüdü, A5 sandalyesi/ }));
  database = [{ ...publicRoom, participants: 3, occupiedSeats: [1, 2, 4] }];
  await act(async () => join.reject(new SeatUnavailableError('Bu sandalye doldu.')));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'A5 sandalyesine otur' }).disabled).toBe(false);
  expect(gateway.joinRoom).toHaveBeenCalledTimes(1);

  database = [{ ...publicRoom, capacity: 4 }];
  act(() => roomUpdate());
  expect((await screen.findByText(/Başka bir sandalye seç/)).textContent).toContain('A5');
  expect(screen.queryByRole('button', { name: /sandalyesine otur/ })).toBeNull();
});

it('updates chairs when the shared directory changes and retries on a rejected join', async () => {
  gateway.joinRoom.mockRejectedValue(new Error('Bu sandalye doldu.'));
  render(<EtutApp />);
  const next = await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  database = [{ ...publicRoom, participants: 3, occupiedSeats: [1, 2, 4] }];
  fireEvent.click(next);
  await screen.findByRole('alert');
  await screen.findByRole('button', { name: 'A3 sandalyesine otur' });

  database = [publicRoom];
  act(() => roomUpdate());
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
});

it('joins a private invitation using the exact password and clears it from the address', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockResolvedValue(invitation);
  gateway.joinRoom.mockImplementation(async () => {
    const joined: ConnectedRoom = {
      ...publicRoom,
      id: invitation.id,
      name: invitation.name,
      subject: invitation.subject,
      visibility: 'private',
      mySeat: 2,
      occupiedSeats: [1, 2],
    };
    database = [publicRoom, joined];
    return joined;
  });
  render(<EtutApp />);
  const dialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  fireEvent.change(dialog.getByLabelText('Oda parolası'), { target: { value: ' benimbiletim ' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Odaya katıl' }));

  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  expect(gateway.getInvite).toHaveBeenCalledWith(account.id, token, expect.any(AbortSignal));
  expect(gateway.joinRoom).toHaveBeenCalledWith(
    account.id, { roomId: invitation.id, inviteToken: token, password: ' benimbiletim ' }, expect.any(AbortSignal),
  );
  expect(window.location.search).toBe('');
});

it('keeps a new invitation open when an older join finishes', async () => {
  const nextToken = 'b'.repeat(48);
  const nextInvite = { ...invitation, id: 'another-room', name: 'Yeni fizik etüdü' };
  const olderJoin = Promise.withResolvers<ConnectedRoom>();
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockResolvedValueOnce(invitation).mockResolvedValueOnce(nextInvite);
  gateway.joinRoom.mockReturnValueOnce(olderJoin.promise);
  render(<EtutApp />);
  const originalDialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  fireEvent.change(originalDialog.getByLabelText('Oda parolası'), { target: { value: 'eski parola' } });
  fireEvent.click(originalDialog.getByRole('button', { name: 'Odaya katıl' }));

  act(() => {
    window.history.replaceState({}, '', `/salon?davet=${nextToken}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  const nextDialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  await nextDialog.findByRole('heading', { name: nextInvite.name });
  expect(nextDialog.getByLabelText<HTMLInputElement>('Oda parolası').value).toBe('');

  await act(async () => olderJoin.resolve({ ...ownedPrivateRoom, ownerId: 'host', inviteToken: null }));
  expect(window.location.search).toBe(`?davet=${nextToken}`);
  expect(nextDialog.getByRole('heading', { name: nextInvite.name })).toBeTruthy();
});

it('preserves the invitation when a canceled join settles before same-account reauthentication renders', async () => {
  const lateJoin = Promise.withResolvers<ConnectedRoom>();
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockResolvedValue(invitation);
  gateway.joinRoom.mockReturnValueOnce(lateJoin.promise);
  render(<EtutApp />);
  const previousDialog = await screen.findByRole('dialog', { name: 'Özel oda daveti' });
  const form = within(previousDialog);
  fireEvent.change(form.getByLabelText('Oda parolası'), { target: { value: 'eski parola' } });
  fireEvent.click(form.getByRole('button', { name: 'Odaya katıl' }));
  const joinSignal = gateway.joinRoom.mock.lastCall?.[2] as AbortSignal;
  expect(joinSignal.aborted).toBe(false);

  await act(async () => {
    authUpdate(null);
    expect(joinSignal.aborted).toBe(true);
    authUpdate(account);
    lateJoin.resolve({ ...ownedPrivateRoom, ownerId: 'host', inviteToken: null });
    // Let the old join settle while React still has the auth update batched.
    await new Promise<void>(resolve => window.setTimeout(resolve, 0));
    expect(previousDialog.isConnected).toBe(true);
    expect(window.location.search).toBe(`?davet=${token}`);
  });

  const invitationDialog = await screen.findByRole('dialog', { name: 'Özel oda daveti' });
  expect(invitationDialog).not.toBe(previousDialog);
  expect(within(invitationDialog).getByLabelText<HTMLInputElement>('Oda parolası').value).toBe('');
  expect(screen.queryByRole('heading', { name: invitation.name, level: 1 })).toBeNull();
});

it.each(['focus', 'online', 'pageshow'] as const)('closes a revoked invite after %s and ignores an older lookup', async (type) => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const pending = Promise.withResolvers<RoomInvite>();
  gateway.getInvite.mockResolvedValueOnce(invitation).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(null);
  render(<EtutApp />);
  await screen.findByRole('dialog', { name: 'Özel oda daveti' });

  function revalidate() {
    const event = type === 'pageshow' ? new PageTransitionEvent(type, { persisted: true }) : new Event(type);
    window.dispatchEvent(event);
  }
  act(revalidate);
  expect(gateway.getInvite).toHaveBeenCalledTimes(2);
  const inviteSignal = gateway.getInvite.mock.lastCall?.[2] as AbortSignal;
  expect(inviteSignal.aborted).toBe(false);
  act(revalidate);
  expect(inviteSignal.aborted).toBe(true);

  await screen.findByText('Bu davet bağlantısı geçersiz.');
  await act(async () => pending.resolve(invitation));
  expect(screen.queryByRole('dialog', { name: 'Özel oda daveti' })).toBeNull();
  expect(screen.queryByText(invitation.name)).toBeNull();
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('discards a stale invite and password offline, then checks only the link on manual retry', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const stale = Promise.withResolvers<RoomInvite>();
  const retry = Promise.withResolvers<RoomInvite>();
  gateway.getInvite.mockResolvedValueOnce(invitation).mockReturnValueOnce(stale.promise).mockReturnValueOnce(retry.promise);
  render(<EtutApp />);
  const password = await screen.findByLabelText<HTMLInputElement>('Oda parolası');
  fireEvent.change(password, { target: { value: 'eski parola' } });
  fireEvent.click(screen.getByRole('button', { name: 'Parolayı göster' }));
  act(() => { window.dispatchEvent(new Event('focus')); });
  const signal = gateway.getInvite.mock.lastCall?.[2] as AbortSignal;
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(signal.aborted).toBe(true);
  expect(password.value).toBe('');
  expect(screen.queryByText(invitation.name)).toBeNull();
  expect(screen.queryByLabelText('Oda parolası')).toBeNull();

  const reads = gateway.listRoomDirectory.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Daveti tekrar dene' }));
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(reads);
  expect(gateway.getInvite).toHaveBeenCalledTimes(3);
  await act(async () => stale.resolve(invitation));
  expect(screen.queryByText(invitation.name)).toBeNull();
  await act(async () => retry.resolve(invitation));
  const fresh = screen.getByLabelText<HTMLInputElement>('Oda parolası');
  expect(fresh.value).toBe('');
  expect(fresh.type).toBe('password');
  expect(document.activeElement).toBe(fresh);
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('does not show raw lookup errors and never retries a confirmed revoked link', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockRejectedValueOnce(new Error('request failed ' + token)).mockResolvedValueOnce(null);
  render(<EtutApp />);
  const retry = await screen.findByRole('button', { name: 'Daveti tekrar dene' });
  expect(document.body.textContent).not.toContain(token);
  fireEvent.click(retry);
  await screen.findByText('Bu davet bağlantısı geçersiz.');
  act(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  expect(screen.queryByRole('button', { name: 'Daveti tekrar dene' })).toBeNull();
  expect(gateway.getInvite).toHaveBeenCalledTimes(2);
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('removes an unverified invitation and cancels a retry when dismissed', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const retry = Promise.withResolvers<RoomInvite>();
  gateway.getInvite.mockResolvedValueOnce(invitation).mockRejectedValueOnce(new TypeError()).mockReturnValueOnce(retry.promise);
  render(<EtutApp />);
  await screen.findByLabelText('Oda parolası');
  act(() => { window.dispatchEvent(new Event('focus')); });
  fireEvent.click(await screen.findByRole('button', { name: 'Daveti tekrar dene' }));
  const signal = gateway.getInvite.mock.lastCall?.[2] as AbortSignal;
  expect(screen.queryByText(invitation.name)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Kapat' }));
  expect(signal.aborted).toBe(true);
  await act(async () => retry.resolve(invitation));
  expect(window.location.search).toBe('');
  expect(screen.queryByLabelText('Oda parolası')).toBeNull();
});

it('clears a successfully used link even if the dialog went offline during the join', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const pending = Promise.withResolvers<ConnectedRoom>();
  gateway.getInvite.mockResolvedValueOnce(invitation);
  gateway.joinRoom.mockReturnValueOnce(pending.promise);
  render(<EtutApp />);
  fireEvent.change(await screen.findByLabelText('Oda parolası'), { target: { value: 'gece oturumu' } });
  fireEvent.click(screen.getByRole('button', { name: 'Odaya katıl' }));
  act(() => { window.dispatchEvent(new Event('offline')); });
  expect(screen.queryByLabelText('Oda parolası')).toBeNull();
  await act(async () => pending.resolve({ ...ownedPrivateRoom, ownerId: 'host', inviteToken: null }));
  expect(window.location.search).toBe('');
  expect(screen.queryByText('Daveti tekrar dene')).toBeNull();
});

it('clears the cached invite form and password before checking the link again', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const beforeCache = Promise.withResolvers<RoomInvite>();
  const restoredInvite = Promise.withResolvers<RoomInvite>();
  gateway.getInvite.mockResolvedValueOnce(invitation)
    .mockReturnValueOnce(beforeCache.promise)
    .mockReturnValueOnce(restoredInvite.promise);
  render(<EtutApp />);
  const dialog = await screen.findByRole('dialog', { name: 'Özel oda daveti' });
  fireEvent.change(within(dialog).getByLabelText('Oda parolası'), { target: { value: 'önceki parola' } });
  act(() => { window.dispatchEvent(new Event('focus')); });
  const inviteSignal = gateway.getInvite.mock.lastCall?.[2] as AbortSignal;
  expect(inviteSignal.aborted).toBe(false);

  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
  expect(inviteSignal.aborted).toBe(true);
  expect(screen.queryByRole('dialog', { name: 'Özel oda daveti' })).toBeNull();
  await act(async () => beforeCache.resolve(invitation));
  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  expect(gateway.getInvite).toHaveBeenCalledTimes(3);
  expect(screen.queryByText(invitation.name)).toBeNull();

  await act(async () => { restoredInvite.resolve(invitation); });
  const form = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  expect((form.getByLabelText('Oda parolası') as HTMLInputElement).value).toBe('');
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('clears the submitted password, coalesces duplicate submits, and focuses the field after a limit response', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  const attempt = Promise.withResolvers<ConnectedRoom>();
  gateway.getInvite.mockResolvedValue(invitation);
  gateway.joinRoom.mockReturnValueOnce(attempt.promise);
  render(<EtutApp />);
  const dialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  const password = dialog.getByLabelText<HTMLInputElement>('Oda parolası');
  const form = password.form!;
  fireEvent.change(password, { target: { value: 'sınama parolası' } });

  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });

  expect(gateway.joinRoom).toHaveBeenCalledExactlyOnceWith(
    account.id, { roomId: invitation.id, inviteToken: token, password: 'sınama parolası' }, expect.any(AbortSignal),
  );
  expect(password.value).toBe('');
  expect(password.disabled).toBe(true);

  const message = 'Çok fazla yanlış şifre denedin. Birkaç dakika bekleyip tekrar dene.';
  await act(async () => { attempt.reject(new Error(message)); });
  const alert = dialog.getByRole('alert');
  expect(alert.textContent).toBe(message);
  expect(password.getAttribute('aria-describedby')).toBe(alert.id);
  expect(document.activeElement).toBe(password);
  expect(window.location.search).toBe(`?davet=${token}`);
});

it('keeps the form for a wrong password and closes it when joining a revoked invite', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockResolvedValue(invitation);
  gateway.joinRoom
    .mockRejectedValueOnce(new Error('Oda şifresi yanlış. Tekrar dene.'))
    .mockRejectedValueOnce(new RoomAccessDeniedError('etut_room_not_found', 'Davet bağlantısı artık geçerli değil.'));
  render(<EtutApp />);
  const dialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  const password = dialog.getByLabelText('Oda parolası');
  fireEvent.change(password, { target: { value: 'yanlis' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Odaya katıl' }));
  await dialog.findByText('Oda şifresi yanlış. Tekrar dene.');
  expect(dialog.getByLabelText('Oda parolası')).toBe(password);

  fireEvent.change(password, { target: { value: 'yeniden' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Odaya katıl' }));
  await screen.findByText('Bu davet bağlantısı geçersiz.');
  expect(screen.queryByRole('dialog', { name: 'Özel oda daveti' })).toBeNull();
  expect(gateway.joinRoom).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Kapat' }));
  expect(window.location.search).toBe('');
});

function revealInvite() {
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı göster' }));
  return screen.getByLabelText<HTMLInputElement>('Özel oda davet bağlantısı');
}

it('lets the owner replace a full room’s invitation without taking a seat', async () => {
  const full = { ...ownedPrivateRoom, mySeat: null, participants: 6, occupiedSeats: [1, 2, 3, 4, 5, 6] };
  const replacement = 'b'.repeat(48);
  database = [full];
  gateway.rotateRoomInvite.mockImplementationOnce(async () => {
    database = [{ ...full, inviteToken: replacement }];
    return replacement;
  });
  render(<EtutApp />);
  const manage = await screen.findByRole('button', { name: 'Davet bağlantısı · ' + full.name });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: full.name }).disabled).toBe(true);
  fireEvent.click(manage);
  expect(document.body.innerHTML).not.toContain(token);
  expect(new URL(revealInvite().value).searchParams.get('davet')).toBe(token);
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  expect(document.body.innerHTML).not.toContain(token);
  expect(gateway.rotateRoomInvite).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  await screen.findByText('Davet bağlantısı yenilendi.');
  expect(gateway.rotateRoomInvite).toHaveBeenCalledExactlyOnceWith(account.id, full.id, token, expect.any(AbortSignal));
  expect(new URL(revealInvite().value).searchParams.get('davet')).toBe(replacement);
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('removes a denied private room and its invite before the directory reload completes', async () => {
  database = [{ ...ownedPrivateRoom, mySeat: null }];
  gateway.rotateRoomInvite.mockRejectedValueOnce(new RoomAccessDeniedError('etut_room_not_found', 'Oda bulunamadı.'));
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Davet bağlantısı · ' + invitation.name }));
  gateway.listRoomDirectory.mockReturnValueOnce(Promise.withResolvers<RoomDirectory>().promise);
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  await screen.findByText('Bu odaya erişimin sona erdi.');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText(invitation.name)).toBeNull();
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(2);
});

it.each([null, 1])('conceals the owner link on failed refresh with seat %s', async mySeat => {
  database = [{ ...ownedPrivateRoom, mySeat }];
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', {
    name: mySeat ? 'Davet bağlantısı' : 'Davet bağlantısı · ' + invitation.name,
  }));
  revealInvite();
  gateway.listRoomDirectory.mockRejectedValueOnce(new Error('Odalar geçici olarak yüklenemedi.'));
  await act(async () => roomUpdate());
  expect(document.body.innerHTML).not.toContain(token);
  expect(screen.queryByRole('button', { name: /Davet bağlantısı/ })).toBeNull();
});

it('copies without rendering the token and conceals a revealed link on Escape or tab switch', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const browser = Object.create(navigator);
  Object.defineProperty(browser, 'clipboard', { value: { writeText } });
  vi.stubGlobal('navigator', browser);
  database = [ownedPrivateRoom];
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  expect(document.body.innerHTML).not.toContain(token);
  fireEvent.click(screen.getByRole('button', { name: 'Kopyala' }));
  await screen.findByText('Davet bağlantısı kopyalandı.');
  expect(writeText).toHaveBeenCalledExactlyOnceWith(window.location.origin + '/salon?davet=' + token);
  expect(document.body.innerHTML).not.toContain(token);
  const toggle = screen.getByRole('button', { name: 'Davet bağlantısı' });
  fireEvent.click(toggle);
  fireEvent.keyDown(revealInvite(), { key: 'Escape' });
  expect(document.activeElement).toBe(toggle);
  expect(document.body.innerHTML).not.toContain(token);
  fireEvent.click(toggle);
  revealInvite();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  hidden.mockRestore();
  expect(document.body.innerHTML).not.toContain(token);
});

it('offers manual copy without revealing the private link automatically when clipboard access fails', async () => {
  database = [ownedPrivateRoom];
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByRole('button', { name: 'Kopyala' }));
  await screen.findByText(/Kopyalanamadı/);
  expect(document.body.innerHTML).not.toContain(token);
  const input = revealInvite();
  const url = new URL(input.value);
  expect(url.pathname).toBe('/salon');
  expect([...url.searchParams.entries()]).toEqual([['davet', token]]);
});

it('waits for a fresh directory before restoring an owner’s private room and invite', async () => {
  database = [publicRoom, ownedPrivateRoom];
  const beforeCache = Promise.withResolvers<RoomDirectory>();
  const afterCache = Promise.withResolvers<RoomDirectory>();
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  revealInvite();

  gateway.listRoomDirectory.mockReturnValueOnce(beforeCache.promise).mockReturnValueOnce(afterCache.promise);
  act(() => roomUpdate());
  const directorySignal = gateway.listRoomDirectory.mock.lastCall?.[2] as AbortSignal;
  expect(directorySignal.aborted).toBe(false);
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
  expect(directorySignal.aborted).toBe(true);
  expect(screen.queryByRole('heading', { name: invitation.name, level: 1 })).toBeNull();
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  act(() => roomUpdate());
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(2);

  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(3);
  await act(async () => { beforeCache.resolve(directoryFor(database)); });
  expect(screen.queryByText(invitation.name)).toBeNull();
  await act(async () => { afterCache.reject(new Error('Odalar geçici olarak yüklenemedi.')); });
  expect(screen.queryByText(invitation.name)).toBeNull();

  const replacement = 'b'.repeat(48);
  database = [publicRoom, { ...ownedPrivateRoom, inviteToken: replacement }];
  fireEvent.click(await screen.findByRole('button', { name: 'Tekrar dene' }));
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  const input = revealInvite();
  expect(new URL(input.value).searchParams.get('davet')).toBe(replacement);
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('updates the off-page owner link only after confirmation and keeps the current study session', async () => {
  const otherPrivateRoom = { ...ownedPrivateRoom, id: 'another-private-room', mySeat: null, inviteToken: 'c'.repeat(48) };
  const directory = { ...directoryFor([publicRoom, otherPrivateRoom]), activeRoom: ownedPrivateRoom };
  const refreshed = Promise.withResolvers<RoomDirectory>();
  const replacement = 'b'.repeat(48);
  gateway.listRoomDirectory.mockResolvedValueOnce(directory).mockReturnValueOnce(refreshed.promise);
  gateway.rotateRoomInvite.mockResolvedValueOnce(replacement);
  render(<EtutApp />);
  const heading = await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
  expect(gateway.rotateRoomInvite).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  await screen.findByText('Davet bağlantısı yenilendi.');
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  expect(new URL(revealInvite().value).searchParams.get('davet')).toBe(replacement);
  expect(gateway.rotateRoomInvite).toHaveBeenCalledExactlyOnceWith(account.id, invitation.id, token, expect.any(AbortSignal));
  expect(screen.getByRole('heading', { name: invitation.name, level: 1 })).toBe(heading);
  expect(screen.getByRole('region', { name: 'Masa düzeni' })).toBeTruthy();
  await act(async () => refreshed.resolve({ ...directory, activeRoom: { ...ownedPrivateRoom, inviteToken: replacement } }));
});

it('keeps a newer directory invite when an earlier rotation finishes late', async () => {
  database = [ownedPrivateRoom];
  const lateRotation = Promise.withResolvers<string>();
  gateway.rotateRoomInvite.mockReturnValueOnce(lateRotation.promise);
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  const latest = 'c'.repeat(48);
  database = [{ ...ownedPrivateRoom, inviteToken: latest }];
  await act(async () => roomUpdate());
  expect(screen.queryByRole('button', { name: 'Yeni bağlantı oluştur' })).toBeNull();
  // Observe the local update before a subsequent refresh could repair a stale value.
  gateway.listRoomDirectory.mockReturnValueOnce(Promise.withResolvers<RoomDirectory>().promise);
  await act(async () => lateRotation.resolve('b'.repeat(48)));
  expect(new URL(revealInvite().value).searchParams.get('davet')).toBe(latest);
});

it('recovers the new invite from the directory when the rotation response is lost', async () => {
  const owned: ConnectedRoom = {
    ...publicRoom, id: invitation.id, name: invitation.name, visibility: 'private',
    ownerId: account.id, mySeat: 1, inviteToken: token,
  };
  const replacement = 'b'.repeat(48);
  database = [owned];
  gateway.rotateRoomInvite.mockImplementation(async () => {
    database = [{ ...owned, inviteToken: replacement }];
    throw new Error('Davet bağlantısı yenilenemedi. Tekrar dene.');
  });
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));

  await waitFor(() => expect(screen.queryByRole('button', { name: 'Yeni bağlantı oluştur' })).toBeNull());
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  expect(new URL(revealInvite().value).searchParams.get('davet')).toBe(replacement);
  expect(gateway.rotateRoomInvite).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['account', 'room'] as const)('discards an off-page invitation rotation completed after %s access loss', async (scope) => {
  const beforeRotation = directoryFor([publicRoom]);
  gateway.listRoomDirectory.mockResolvedValueOnce({ ...beforeRotation, activeRoom: ownedPrivateRoom });
  const lateRotation = Promise.withResolvers<string>();
  gateway.rotateRoomInvite.mockReturnValueOnce(lateRotation.promise);
  render(<EtutApp />);

  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  await screen.findByText('Başlamaya hazır');
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  expect(gateway.rotateRoomInvite).toHaveBeenCalledExactlyOnceWith(account.id, invitation.id, token, expect.any(AbortSignal));

  if (scope === 'account') {
    gateway.listRoomDirectory.mockRejectedValueOnce(new RoomAccessDeniedError(
      'etut_member_banned',
      'Hesabının salona erişimi durduruldu.',
    ));
    act(() => roomUpdate());
    await screen.findByRole('main', { name: 'Salon erişimi' });
  } else {
    gateway.getRound.mockRejectedValueOnce(new RoomAccessDeniedError(
      'etut_room_not_found',
      'Oda bulunamadı veya davet bağlantısı artık geçerli değil.',
    ));
    act(() => sessionUpdate());
    await screen.findByText('Bu odaya erişimin sona erdi.');
  }

  const readCount = gateway.listRoomDirectory.mock.calls.length;
  await act(async () => lateRotation.resolve('b'.repeat(48)));
  expect(screen.queryByRole('heading', { name: invitation.name })).toBeNull();
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(readCount);
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('cancels an invite rotation on same-account reauthentication and preserves the reloaded link', async () => {
  const lateRotation = Promise.withResolvers<string>();
  const currentInviteToken = 'c'.repeat(48);
  database = [ownedPrivateRoom];
  gateway.rotateRoomInvite.mockReturnValueOnce(lateRotation.promise);
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });

  fireEvent.click(screen.getByText('Davet bağlantısı'));
  fireEvent.click(screen.getByRole('button', { name: 'Bağlantıyı yenile' }));
  fireEvent.click(screen.getByRole('button', { name: 'Yeni bağlantı oluştur' }));
  const rotationSignal = gateway.rotateRoomInvite.mock.lastCall?.[3] as AbortSignal;
  expect(rotationSignal.aborted).toBe(false);

  database = [{ ...ownedPrivateRoom, inviteToken: currentInviteToken }];
  act(() => {
    authUpdate(null);
    expect(rotationSignal.aborted).toBe(true);
    authUpdate(account);
  });
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  const link = revealInvite();
  expect(new URL(link.value).searchParams.get('davet')).toBe(currentInviteToken);

  await act(async () => lateRotation.resolve('b'.repeat(48)));
  expect(new URL(link.value).searchParams.get('davet')).toBe(currentInviteToken);
  expect(screen.getByRole('heading', { name: invitation.name, level: 1 })).toBeTruthy();
});

it('creates a server-backed private room and claims the owner seat', async () => {
  gateway.createRoom.mockImplementation(async () => {
    const owned: ConnectedRoom = {
      ...publicRoom,
      id: invitation.id,
      name: invitation.name,
      subject: 'Fizik',
      visibility: 'private',
      participants: 1,
      capacity: 6,
      ownerId: account.id,
      mySeat: 1,
      occupiedSeats: [1],
      inviteToken: token,
    };
    database = [publicRoom, owned];
    return owned;
  });
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Oda kur' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Oda oluştur' }));
  fireEvent.change(dialog.getByLabelText('Oda adı'), { target: { value: invitation.name } });
  fireEvent.change(dialog.getByLabelText('Ders veya konu'), { target: { value: 'Fizik' } });
  act(() => dialog.getByRole('radio', { name: 'Özel' }).click());
  fireEvent.change(dialog.getByLabelText(/Oda parolası/), { target: { value: 'fizik-2026' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Odayı oluştur' }));

  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  expect(gateway.createRoom).toHaveBeenCalledWith(account.id, {
    name: invitation.name, subject: 'Fizik', visibility: 'private', capacity: 6,
    workMinutes: 25, breakMinutes: 5, password: 'fizik-2026',
  }, expect.any(AbortSignal));
});

it.each([false, true])('clears a private room draft after reauthentication (batched auth events: %s)', async (batched) => {
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Oda kur' }));
  const oldDialog = screen.getByRole('dialog', { name: 'Oda oluştur' });
  const draft = within(oldDialog);
  fireEvent.change(draft.getByLabelText('Oda adı'), { target: { value: invitation.name } });
  act(() => draft.getByRole('radio', { name: 'Özel' }).click());
  const password = draft.getByLabelText<HTMLInputElement>(/Oda parolası/);
  fireEvent.change(password, { target: { value: 'fizik-2026' } });

  act(() => authUpdate({ ...account }));
  expect(password.value).toBe('fizik-2026');
  expect(screen.getByRole('dialog', { name: 'Oda oluştur' })).toBe(oldDialog);

  if (batched) {
    act(() => {
      authUpdate(null);
      authUpdate(account);
    });
  } else {
    act(() => authUpdate(null));
    await screen.findByRole('link', { name: 'Giriş yap' });
    expect(screen.queryByRole('dialog', { name: 'Oda oluştur' })).toBeNull();
    act(() => authUpdate(account));
  }

  const create = await screen.findByRole('button', { name: 'Oda kur' });
  expect(screen.queryByRole('dialog', { name: 'Oda oluştur' })).toBeNull();
  fireEvent.click(create);
  const newDialog = within(screen.getByRole('dialog', { name: 'Oda oluştur' }));
  expect(newDialog.getByLabelText<HTMLInputElement>('Oda adı').value).toBe('');
  act(() => newDialog.getByRole('radio', { name: 'Özel' }).click());
  expect(newDialog.getByLabelText<HTMLInputElement>(/Oda parolası/).value).toBe('');
});

it.each([false, true])('preserves a new room draft after canceled creation finishes (same account: %s)', async sameAccount => {
  const creation = Promise.withResolvers<ConnectedRoom>();
  const nextAccount = sameAccount ? account : { id: 'other-student', email: 'new@example.test' };
  gateway.createRoom.mockReturnValueOnce(creation.promise);
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Oda kur' }));
  const oldDialog = within(screen.getByRole('dialog', { name: 'Oda oluştur' }));
  fireEvent.change(oldDialog.getByLabelText('Oda adı'), { target: { value: invitation.name } });
  fireEvent.change(oldDialog.getByLabelText('Ders veya konu'), { target: { value: invitation.subject } });
  fireEvent.click(oldDialog.getByRole('button', { name: 'Odayı oluştur' }));
  expect(gateway.createRoom).toHaveBeenCalledOnce();
  const creationSignal = gateway.createRoom.mock.lastCall?.[2] as AbortSignal;
  expect(creationSignal.aborted).toBe(false);

  act(() => {
    if (sameAccount) authUpdate(null);
    authUpdate(nextAccount);
    expect(creationSignal.aborted).toBe(true);
  });
  const create = await screen.findByRole('button', { name: 'Oda kur' });
  expect(screen.queryByRole('dialog', { name: 'Oda oluştur' })).toBeNull();
  fireEvent.click(create);
  const newDialog = screen.getByRole('dialog', { name: 'Oda oluştur' });
  const name = within(newDialog).getByLabelText<HTMLInputElement>('Oda adı');
  fireEvent.change(name, { target: { value: 'Yeni oturumun çalışma odası' } });

  await act(async () => creation.resolve(ownedPrivateRoom));

  expect(screen.getByRole('dialog', { name: 'Oda oluştur' })).toBe(newDialog);
  expect(name.value).toBe('Yeni oturumun çalışma odası');
  expect(screen.queryByRole('heading', { name: invitation.name, level: 1 })).toBeNull();
});

it('keeps the draft and both room pages after a creation limit, then retries the same private room', async () => {
  const firstPrivate = { ...ownedPrivateRoom, id: 'newer-private', name: 'Yeni özel etüt', mySeat: null };
  const olderPrivate = { ...firstPrivate, id: 'older-private', name: 'Eski özel etüt' };
  const olderPublic = { ...publicRoom, id: 'older-public', name: 'Eski açık etüt' };
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.050907+00:00' };
  const privateCursor = { id: firstPrivate.id, createdAt: '2026-12-08T01:20:00.050907+00:00' };
  const limitMessage = 'Son 30 dakikada 5 oda açtın. Yeni oda açmak için biraz bekle.';
  const roomInput = {
    name: invitation.name, subject: 'Fizik', capacity: 6, visibility: 'private',
    workMinutes: 40, breakMinutes: 10, password: 'fizik-2026',
  };
  let activeRoom: ConnectedRoom | null = null;
  gateway.listRoomDirectory.mockImplementation(async (_accountId: string, cursors: RoomDirectoryCursors): Promise<RoomDirectory> => ({
    publicPage: cursors.publicCursor
      ? { rooms: [olderPublic], nextCursor: null }
      : { rooms: [publicRoom], nextCursor: publicCursor },
    privatePage: cursors.privateCursor
      ? { rooms: [olderPrivate], nextCursor: null }
      : { rooms: [firstPrivate], nextCursor: privateCursor },
    activeRoom,
  }));
  gateway.createRoom.mockRejectedValueOnce(new Error(limitMessage)).mockImplementationOnce(async () => {
    activeRoom = { ...ownedPrivateRoom, workMinutes: roomInput.workMinutes, breakMinutes: roomInput.breakMinutes };
    return activeRoom;
  });
  gateway.leaveRoom.mockImplementationOnce(async () => { activeRoom = null; });

  render(<EtutApp />);
  const publicPages = within(await screen.findByRole('navigation', { name: 'Açık oda sayfaları' }));
  fireEvent.click(publicPages.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: /Eski açık etüt, A2 sandalyesi/ });
  const privatePages = within(screen.getByRole('navigation', { name: 'Özel oda sayfaları' }));
  fireEvent.click(privatePages.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: olderPrivate.name });

  fireEvent.click(screen.getByRole('button', { name: 'Oda kur' }));
  const form = screen.getByRole('dialog', { name: 'Oda oluştur' });
  const dialog = within(form);
  fireEvent.change(dialog.getByLabelText('Oda adı'), { target: { value: roomInput.name } });
  fireEvent.change(dialog.getByLabelText('Ders veya konu'), { target: { value: roomInput.subject } });
  act(() => dialog.getByRole('radio', { name: 'Özel' }).click());
  act(() => dialog.getByRole('radio', { name: '40 / 10 dk' }).click());
  fireEvent.change(dialog.getByLabelText(/Oda parolası/), { target: { value: roomInput.password } });
  const submit = dialog.getByRole('button', { name: 'Odayı oluştur' });
  fireEvent.click(submit);

  expect((await dialog.findByRole('alert')).textContent).toBe(limitMessage);
  expect(screen.getByRole('dialog', { name: 'Oda oluştur' })).toBe(form);
  expect(screen.queryByRole('heading', { name: roomInput.name })).toBeNull();
  expect(gateway.getRound).not.toHaveBeenCalled();
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor }, expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: /Eski açık etüt, A2 sandalyesi/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: olderPrivate.name })).toBeTruthy();

  fireEvent.click(submit);
  await screen.findByRole('heading', { name: roomInput.name, level: 1 });
  expect(gateway.createRoom.mock.calls).toEqual([
    [account.id, roomInput, expect.any(AbortSignal)],
    [account.id, roomInput, expect.any(AbortSignal)],
  ]);
  expect(screen.queryByRole('dialog', { name: 'Oda oluştur' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  await screen.findByRole('button', { name: /Eski açık etüt, A2 sandalyesi/ });
  expect(screen.getByRole('button', { name: olderPrivate.name })).toBeTruthy();
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith(account.id, { publicCursor, privateCursor }, expect.any(AbortSignal));
});

it('lets the room owner start the shared timer and shows members the waiting state', async () => {
  database = [{ ...publicRoom, mySeat: 1 }];
  const member = render(<EtutApp />);
  await screen.findByText('Oda sahibinin turu başlatması bekleniyor.');
  expect(screen.queryByRole('button', { name: 'Odaklanmayı başlat' })).toBeNull();
  member.unmount();

  database = [{ ...publicRoom, ownerId: account.id, mySeat: 1 }];
  gateway.startRound.mockImplementation(async () => {
    const now = Date.now();
    return { round: 1, startedAt: now, serverNow: now, workMinutes: 30, breakMinutes: 5 };
  });
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Odaklanmayı başlat' }));

  await screen.findByText('Odaklanma');
  expect(gateway.startRound).toHaveBeenCalledExactlyOnceWith(account.id, publicRoom.id, expect.any(AbortSignal));
  expect(screen.getByText('Sohbet molada açılır.')).toBeTruthy();
});

it('refreshes a seated member’s music queue from room updates and clears it on leave', async () => {
  database = [{ ...publicRoom, mySeat: 1 }];
  gateway.leaveRoom.mockImplementation(async () => { database = [publicRoom]; });
  render(<EtutApp />);
  await screen.findByText('Oda sahibinin turu başlatması bekleniyor.');

  const next: RoomPlaylist = {
    tracks: [{ id: 'track-1', provider: 'spotify', mediaId: '0aB2cD4eF6gH8iJ0kLmNoP', title: 'Odadaki yeni parça' }],
    selectedId: null,
    startedAt: null,
    serverNow: Date.now(),
  };
  gateway.getPlaylist.mockResolvedValue(next);
  act(() => sessionUpdate());
  await screen.findByText('Odadaki yeni parça');
  expect(gateway.getPlaylist).toHaveBeenLastCalledWith(account.id, publicRoom.id, expect.any(AbortSignal));

  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  expect(screen.queryByText('Odadaki yeni parça')).toBeNull();
});

it('keeps the current room during a verification outage and closes it on confirmed session loss', async () => {
  database = [publicRoom, ownedPrivateRoom];
  render(<EtutApp />);
  const room = await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  revealInvite();

  const unavailable = new Error('Oturum doğrulanamadı. Tekrar dene.');
  gateway.listRoomDirectory.mockRejectedValueOnce(unavailable);
  act(() => roomUpdate());
  await screen.findByText(unavailable.message);
  expect(screen.getByRole('heading', { name: invitation.name, level: 1 })).toBe(room);

  const ended = new AccountAccessDeniedError('Devam etmek için giriş yap.');
  gateway.getRound.mockRejectedValueOnce(ended);
  act(() => sessionUpdate());
  const blocked = await screen.findByRole('main', { name: 'Salon erişimi' });
  expect(within(blocked).getByRole('alert').textContent).toContain(ended.message);
  expect(within(blocked).getByRole('link', { name: 'Giriş yap' }).getAttribute('href')).toBe('/giris');
  expect(screen.queryByRole('heading', { name: invitation.name, level: 1 })).toBeNull();
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it.each(['directory', 'timer'] as const)('blocks the salon on account denial from the %s and ignores a late directory response', async (source) => {
  database = [publicRoom, ownedPrivateRoom];
  gateway.getPlaylist.mockResolvedValue({
    tracks: [{ id: 'track-1', provider: 'spotify', mediaId: '0aB2cD4eF6gH8iJ0kLmNoP', title: 'Özel odanın parçası' }],
    selectedId: null,
    startedAt: null,
    serverNow: Date.now(),
  });
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  await screen.findByText('Özel odanın parçası');
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  revealInvite();

  const late = Promise.withResolvers<RoomDirectory>();
  gateway.listRoomDirectory.mockReturnValueOnce(late.promise);
  act(() => roomUpdate());
  const denied = new RoomAccessDeniedError('etut_member_banned', 'Hesabının salona erişimi durduruldu.');
  if (source === 'directory') {
    gateway.listRoomDirectory.mockRejectedValueOnce(denied);
    act(() => roomUpdate());
  } else {
    gateway.getRound.mockRejectedValueOnce(denied);
    act(() => sessionUpdate());
  }

  const blocked = await screen.findByRole('main', { name: 'Salon erişimi' });
  expect(within(blocked).getByRole('alert').textContent).toContain(denied.message);
  expect(screen.queryByRole('heading', { name: invitation.name })).toBeNull();
  expect(screen.queryByText('Özel odanın parçası')).toBeNull();
  expect(screen.queryByLabelText('Özel oda davet bağlantısı')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Oda kur' })).toBeNull();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();

  await act(async () => late.resolve(directoryFor([publicRoom, ownedPrivateRoom])));
  expect(screen.getByRole('main', { name: 'Salon erişimi' })).toBe(blocked);
  expect(screen.queryByRole('heading', { name: invitation.name })).toBeNull();

  database = [publicRoom];
  fireEvent.click(within(blocked).getByRole('button', { name: 'Tekrar dene' }));
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  expect(screen.queryByRole('main', { name: 'Salon erişimi' })).toBeNull();
  expect(screen.queryByText(invitation.name)).toBeNull();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('returns to a refreshed salon when access to the joined room ends, without leaving it again', async () => {
  database = [publicRoom, ownedPrivateRoom];
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  await screen.findByText('Başlamaya hazır');
  const initialReads = gateway.listRoomDirectory.mock.calls.length;

  database = [publicRoom];
  gateway.getRound.mockRejectedValueOnce(new RoomAccessDeniedError(
    'etut_room_not_found',
    'Oda bulunamadı veya davet bağlantısı artık geçerli değil.',
  ));
  act(() => sessionUpdate());

  await screen.findByText('Bu odaya erişimin sona erdi.');
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  await waitFor(() => expect(gateway.listRoomDirectory.mock.calls.length).toBeGreaterThan(initialReads));
  expect(screen.queryByText(invitation.name)).toBeNull();
  expect(screen.queryByRole('main', { name: 'Salon erişimi' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Oda kur' })).toBeTruthy();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('keeps the room visible after a transient timer error and allows the timer to recover', async () => {
  database = [publicRoom, ownedPrivateRoom];
  render(<EtutApp />);
  await screen.findByText('Başlamaya hazır');

  gateway.getRound.mockRejectedValueOnce(new Error('Sayaç bağlantısı kesildi.'));
  act(() => sessionUpdate());

  await screen.findByText('Sayaç bağlantısı kesildi.');
  expect(screen.getByRole('heading', { name: invitation.name, level: 1 })).toBeTruthy();
  expect(screen.queryByText('Bu odaya erişimin sona erdi.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sayacı yenile' }));
  await waitFor(() => expect(screen.queryByText('Sayaç bağlantısı kesildi.')).toBeNull());
  expect(screen.getByRole('heading', { name: invitation.name, level: 1 })).toBeTruthy();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('discards an in-flight private invite join after denial and still allows signing out', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getInvite.mockResolvedValue(invitation);
  gateway.signOut.mockImplementation(async () => {
    authUpdate(null);
    return true;
  });
  const lateJoin = Promise.withResolvers<ConnectedRoom>();
  gateway.joinRoom.mockReturnValueOnce(lateJoin.promise);
  render(<EtutApp />);
  const dialog = within(await screen.findByRole('dialog', { name: 'Özel oda daveti' }));
  fireEvent.change(dialog.getByLabelText('Oda parolası'), { target: { value: 'benimbiletim' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Odaya katıl' }));
  expect(gateway.joinRoom).toHaveBeenCalledOnce();

  gateway.listRoomDirectory.mockRejectedValueOnce(new RoomAccessDeniedError(
    'etut_member_banned',
    'Hesabının salona erişimi durduruldu.',
  ));
  act(() => roomUpdate());
  const blocked = await screen.findByRole('main', { name: 'Salon erişimi' });
  expect(screen.queryByRole('dialog', { name: 'Özel oda daveti' })).toBeNull();

  await act(async () => lateJoin.resolve({ ...ownedPrivateRoom, ownerId: 'host', inviteToken: null }));
  expect(screen.getByRole('main', { name: 'Salon erişimi' })).toBe(blocked);
  expect(screen.queryByRole('heading', { name: invitation.name })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Çıkış yap' }));
  await screen.findByRole('link', { name: 'Giriş yap' });
  expect(gateway.signOut).toHaveBeenCalledOnce();
  expect(gateway.leaveRoom).not.toHaveBeenCalled();
});

it('opens personal progress, retries a failed load and shows the saved daily goal', async () => {
  gateway.getProgress
    .mockRejectedValueOnce(new Error('İlerlemen yüklenemedi.'))
    .mockResolvedValue(progressSummary);
  gateway.setGoal.mockResolvedValue({ ...progressSummary, targetMinutes: 45 });
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  expect(await screen.findByText('İlerlemen yüklenemedi.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
  expect(await screen.findByRole('heading', { name: 'Haftalık sıralama' })).toBeTruthy();

  const olderRefresh = Promise.withResolvers<ProgressSummary>();
  gateway.getProgress.mockReturnValueOnce(olderRefresh.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  const refreshSignal = gateway.getProgress.mock.lastCall?.[1] as AbortSignal;

  const goal = screen.getByRole('spinbutton', { name: 'Günlük hedef (dk)' });
  fireEvent.change(goal, { target: { value: '45' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
  await screen.findByText('Hedef güncellendi.');
  expect(gateway.setGoal).toHaveBeenCalledWith(account.id, 45, expect.any(AbortSignal));
  expect(refreshSignal.aborted).toBe(true);
  await act(async () => { olderRefresh.resolve(progressSummary); });
  expect(screen.getByText('Hedefe 20 dk kaldı.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
  expect(screen.getByRole('heading', { name: 'Etüt salonu' })).toBeTruthy();
});

it.each([false, true])('cancels old progress requests before the next session renders (same account: %s)', async sameAccount => {
  const nextAccount: Account = sameAccount ? account : { id: 'another-student', email: 'another@example.test' };
  const pendingRead = Promise.withResolvers<ProgressSummary>();
  const pendingWrite = Promise.withResolvers<ProgressSummary>();
  gateway.getProgress.mockResolvedValueOnce(progressSummary).mockReturnValueOnce(pendingRead.promise);
  gateway.setGoal.mockReturnValueOnce(pendingWrite.promise);
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  const goal = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' });
  fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  fireEvent.change(goal, { target: { value: '45' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
  const readSignal = gateway.getProgress.mock.lastCall?.[1] as AbortSignal;
  const writeSignal = gateway.setGoal.mock.lastCall?.[2] as AbortSignal;

  expect(readSignal.aborted).toBe(false);
  expect(writeSignal.aborted).toBe(false);
  act(() => {
    if (sameAccount) authUpdate(null);
    authUpdate(nextAccount);
    expect(readSignal.aborted).toBe(true);
    expect(writeSignal.aborted).toBe(true);
  });
  expect(await screen.findByRole('heading', { name: 'Etüt salonu' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Haftalık sıralama' })).toBeNull();

  gateway.getProgress.mockResolvedValueOnce({ ...progressSummary, targetMinutes: 95, todayMinutes: 5 });
  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  await screen.findByText('Hedefe 90 dk kaldı.');
  expect(gateway.getProgress).toHaveBeenLastCalledWith(nextAccount.id, expect.any(AbortSignal));
  await act(async () => {
    pendingRead.resolve(progressSummary);
    pendingWrite.resolve({ ...progressSummary, targetMinutes: 45 });
  });
  expect(screen.getByText('Hedefe 90 dk kaldı.')).toBeTruthy();
  expect(screen.queryByText('Hedef güncellendi.')).toBeNull();
});

it.each([false, true])('leaves progress closed after same-account reauthentication (batched auth events: %s)', async (batched) => {
  gateway.getProgress.mockResolvedValue(progressSummary);
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  const goal = await screen.findByRole('spinbutton', { name: 'Günlük hedef (dk)' });
  fireEvent.change(goal, { target: { value: '99' } });
  act(() => authUpdate({ ...account }));
  expect((goal as HTMLInputElement).value).toBe('99');

  if (batched) {
    act(() => {
      authUpdate(null);
      authUpdate(account);
    });
  } else {
    act(() => authUpdate(null));
    await screen.findByRole('link', { name: 'Giriş yap' });
    expect(screen.queryByRole('spinbutton')).toBeNull();
    act(() => authUpdate(account));
  }

  expect(await screen.findByRole('heading', { name: 'Etüt salonu' })).toBeTruthy();
  expect(gateway.getProgress).toHaveBeenCalledOnce();
  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  expect((await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' })).value).toBe('60');
});

it('clears cached progress and disregards older goal and summary requests during history restoration', async () => {
  const pendingRead = Promise.withResolvers<ProgressSummary>();
  const pendingWrite = Promise.withResolvers<ProgressSummary>();
  const restoredRead = Promise.withResolvers<ProgressSummary>();
  gateway.getProgress.mockResolvedValueOnce(progressSummary)
    .mockReturnValueOnce(pendingRead.promise).mockReturnValueOnce(restoredRead.promise);
  gateway.setGoal.mockReturnValueOnce(pendingWrite.promise);
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  const goal = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' });
  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow')); });
  expect(gateway.getProgress).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  fireEvent.change(goal, { target: { value: '99' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
  const readSignal = gateway.getProgress.mock.lastCall?.[1] as AbortSignal;
  const writeSignal = gateway.setGoal.mock.lastCall?.[2] as AbortSignal;

  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); });
  expect(readSignal.aborted).toBe(true);
  expect(writeSignal.aborted).toBe(true);
  expect(screen.queryByRole('heading', { name: 'Haftalık sıralama' })).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();
  expect(gateway.getProgress).toHaveBeenCalledTimes(2);

  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  expect(gateway.getProgress).toHaveBeenCalledTimes(3);
  expect(gateway.getProgress).toHaveBeenLastCalledWith(account.id, expect.any(AbortSignal));
  await act(async () => {
    pendingRead.resolve(progressSummary);
    pendingWrite.resolve({ ...progressSummary, targetMinutes: 99 });
  });
  expect(screen.queryByRole('spinbutton')).toBeNull();

  await act(async () => restoredRead.resolve({ ...progressSummary, targetMinutes: 95 }));
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' }).value).toBe('95');
  expect(screen.queryByText('Hedef güncellendi.')).toBeNull();
});

it('keeps progress hidden when access is denied after a cached page restores', async () => {
  gateway.getProgress.mockResolvedValueOnce(progressSummary)
    .mockRejectedValueOnce(new AccountAccessDeniedError('İlerleme erişimin sona erdi.'));
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  await screen.findByRole('spinbutton');
  act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
  expect(screen.queryByRole('spinbutton')).toBeNull();
  expect((await screen.findByRole('alert')).textContent).toBe('İlerleme erişimin sona erdi.');
  expect(screen.queryByRole('heading', { name: 'Haftalık sıralama' })).toBeNull();
});

it('removes the summary and goal draft after confirmed access denial without an account event', async () => {
  const pendingRead = Promise.withResolvers<ProgressSummary>();
  gateway.getProgress.mockResolvedValueOnce(progressSummary).mockReturnValueOnce(pendingRead.promise);
  gateway.setGoal.mockRejectedValueOnce(new AccountAccessDeniedError('İlerleme erişimin sona erdi.'));
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  const goal = await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' });
  fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
  const readSignal = gateway.getProgress.mock.lastCall?.[1] as AbortSignal;
  fireEvent.change(goal, { target: { value: '99' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
  expect((await screen.findByRole('alert')).textContent).toBe('İlerleme erişimin sona erdi.');
  expect(readSignal.aborted).toBe(true);
  await act(async () => { pendingRead.resolve(progressSummary); });
  expect(screen.queryByRole('heading', { name: 'Haftalık sıralama' })).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();

  gateway.getProgress.mockResolvedValueOnce(progressSummary);
  fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
  expect((await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Günlük hedef (dk)' })).value).toBe('60');
});

it('offers the first available desk and still lets a student inspect a full room', async () => {
  database = [
    { ...publicRoom, id: 'full', name: 'Dolu etüt', participants: 5, occupiedSeats: [1, 2, 3, 4, 5] },
    publicRoom,
  ];
  render(<EtutApp />);
  await screen.findByRole('button', { name: 'B2 sandalyesine otur' });
  fireEvent.click(screen.getByRole('button', { name: /Dolu etüt/ }));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Oda dolu' }).disabled).toBe(true);
  expect(screen.queryByRole('button', { name: /sandalyesine otur/ })).toBeNull();
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('keeps a seat across view changes but clears it for the next account on the same device', async () => {
  render(<EtutApp />);
  fireEvent.click(await screen.findByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
  expect(screen.getByRole('button', { name: 'A3 sandalyesi', pressed: true })).toBeTruthy();

  act(() => authUpdate({ id: 'second-student', email: 'second@example.test' }));
  await screen.findByRole('button', { name: 'A2 sandalyesine otur' });
  expect(screen.getByRole('button', { name: 'A3 sandalyesi', pressed: false })).toBeTruthy();
  expect(gateway.joinRoom).not.toHaveBeenCalled();
});

it('offers a keyboard shortcut to the shared chat only while the server round is on break', async () => {
  const now = Date.now();
  database = [{ ...publicRoom, mySeat: 1 }];
  const active = { round: 1, startedAt: now, serverNow: now, workMinutes: 5, breakMinutes: 1 };
  gateway.getRound.mockResolvedValue(active);
  gateway.getChat.mockResolvedValue({ messages: [], blockedUsers: [] });
  gateway.getRoundProgress.mockResolvedValue({ eligible: false, completed: false, minutes: 0, peers: [] });
  render(<EtutApp />);
  const shortcut = { name: 'Mola sohbetine geç' };
  const breakClock = { name: 'Kalan mola süresi' };
  expect(screen.queryByRole('timer', breakClock)).toBeNull();
  await screen.findByText('Odaklanma');
  expect(screen.queryByRole('button', shortcut)).toBeNull();
  expect(gateway.getChat).not.toHaveBeenCalled();

  gateway.getRound.mockResolvedValue({ ...active, serverNow: now + 310_000 });
  act(() => sessionUpdate());
  const jump = await screen.findByRole('button', shortcut);
  const chat = screen.getByRole('region', { name: 'Mola sohbeti' });
  expect(screen.getByRole('timer', breakClock).textContent).toBe(
    screen.getByRole('timer', { name: 'Kalan süre' }).textContent,
  );
  expect(document.activeElement).not.toBe(chat);
  fireEvent.click(jump);
  expect(document.activeElement).toBe(chat);

  gateway.getRound.mockResolvedValue({ ...active, serverNow: now + 361_000 });
  act(() => sessionUpdate());
  await screen.findByText('Tur tamamlandı');
  expect(screen.queryByRole('button', shortcut)).toBeNull();
  expect(screen.queryByRole('timer', breakClock)).toBeNull();
  expect(screen.queryByRole('log', { name: 'Mola mesajları' })).toBeNull();
});
