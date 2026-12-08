// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RoomPlaylist } from './playlist-model';
import type { Account, ConnectedRoom, ProgressSummary, RoomDirectoryCursors, RoomInvite } from './rooms-gateway';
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
  subscribeRooms: vi.fn(),
  getRound: vi.fn(),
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
let authUpdate: (account: Account | null) => void;
let roomUpdate: () => void;
let sessionUpdate: () => void;
let database: ConnectedRoom[];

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
  gateway.listRoomDirectory.mockImplementation(async () => ({
    publicPage: { rooms: database.filter(room => room.visibility === 'public'), nextCursor: null },
    privatePage: {
      rooms: database.filter(room => room.visibility === 'private' && room.ownerId === account.id), nextCursor: null,
    },
    activeRoom: database.find(room => room.mySeat !== null) ?? null,
  }));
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
  gateway.signOut.mockImplementation(async () => authUpdate(null));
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
  expect(gateway.completeProfile).toHaveBeenCalledWith({
    username: profile.username, age: profile.age, noticeVersion: profile.noticeVersion,
  });
});

it('keeps the room invitation on the link to sign in', async () => {
  window.history.replaceState({}, '', `/salon?davet=${token}`);
  gateway.getAccount.mockResolvedValue(null);
  render(<EtutApp />);

  const signIn = await screen.findByRole('link', { name: 'Giriş yap' });
  expect(signIn.getAttribute('href')).toBe(`/giris?davet=${token}`);
  expect(gateway.getInvite).not.toHaveBeenCalled();
});

it('navigates public and private pages independently and refreshes the selected pages', async () => {
  const olderPublic = { ...publicRoom, id: 'older-public', name: 'Önceki matematik odası' };
  const privateRoom = { ...publicRoom, id: 'owned-private', name: 'Özel etüt', ownerId: account.id, visibility: 'private' } as const;
  const olderPrivate = { ...privateRoom, id: 'older-private', name: 'Önceki özel oda' };
  const publicCursor = { id: publicRoom.id, createdAt: '2026-12-08T01:30:00.001521+00:00' };
  const privateCursor = { id: privateRoom.id, createdAt: '2026-12-08T01:20:00.001524+00:00' };
  gateway.listRoomDirectory.mockImplementation(async (cursors: RoomDirectoryCursors) => ({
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
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith({ publicCursor, privateCursor: null });

  const ownPages = within(screen.getByRole('navigation', { name: 'Özel oda sayfaları' }));
  fireEvent.click(ownPages.getByRole('button', { name: 'Sonraki sayfa' }));
  await screen.findByRole('button', { name: 'Önceki özel oda' });
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith({ publicCursor, privateCursor });

  act(() => roomUpdate());
  await waitFor(() => expect(gateway.listRoomDirectory).toHaveBeenCalledTimes(4));
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith({ publicCursor, privateCursor });
  fireEvent.click(openPages.getByRole('button', { name: 'Önceki sayfa' }));
  await screen.findByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ });
  expect(screen.getByRole('button', { name: 'Önceki özel oda' })).toBeTruthy();
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith({ publicCursor: null, privateCursor });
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
  expect(gateway.leaveRoom).toHaveBeenCalledWith(activeRoom.id);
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
  expect(screen.getByRole('button', { name: /Matematik etüdü, A2 sandalyesi/ })).toBeTruthy();
  fireEvent.click(within(error).getByRole('button', { name: 'Tekrar dene' }));
  await screen.findByRole('button', { name: /Daha eski açık etüt, A2 sandalyesi/ });
  expect(gateway.listRoomDirectory).toHaveBeenLastCalledWith({ publicCursor, privateCursor: null });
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
  expect(gateway.joinRoom).toHaveBeenCalledWith({ roomId: publicRoom.id, seat: 3 });

  original.unmount();
  render(<EtutApp />);
  await screen.findByRole('heading', { name: 'Matematik etüdü', level: 1 });
  expect(screen.getByText('Ortak sayaç')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  expect(await screen.findByRole('button', { name: /Matematik etüdü, A3 sandalyesi/ })).toBeTruthy();
  expect(gateway.leaveRoom).toHaveBeenCalledWith(publicRoom.id);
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
  expect(gateway.getInvite).toHaveBeenCalledWith(token);
  expect(gateway.joinRoom).toHaveBeenCalledWith({ inviteToken: token, password: ' benimbiletim ' });
  expect(window.location.search).toBe('');
});

it('makes an owner invitation available without showing credentials in its URL', async () => {
  database = [{
    ...publicRoom,
    id: invitation.id,
    name: invitation.name,
    visibility: 'private',
    ownerId: account.id,
    mySeat: 1,
    inviteToken: token,
  }];
  render(<EtutApp />);
  await screen.findByRole('heading', { name: invitation.name, level: 1 });
  fireEvent.click(screen.getByText('Davet bağlantısı'));
  const input = screen.getByLabelText('Özel oda davet bağlantısı') as HTMLInputElement;
  const url = new URL(input.value);
  expect(url.pathname).toBe('/salon');
  expect([...url.searchParams.entries()]).toEqual([['davet', token]]);
  fireEvent.click(screen.getByRole('button', { name: 'Kopyala' }));
  await screen.findByText(/Bağlantıyı alandan seçerek/);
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
  expect(gateway.createRoom).toHaveBeenCalledWith({
    name: invitation.name, subject: 'Fizik', visibility: 'private', capacity: 6,
    workMinutes: 25, breakMinutes: 5, password: 'fizik-2026',
  });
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
  expect(gateway.startRound).toHaveBeenCalledExactlyOnceWith(publicRoom.id);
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
  expect(gateway.getPlaylist).toHaveBeenLastCalledWith(publicRoom.id);

  fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
  await screen.findByRole('heading', { name: 'Etüt salonu' });
  expect(screen.queryByText('Odadaki yeni parça')).toBeNull();
});

it('opens personal progress, retries a failed load and shows the saved daily goal', async () => {
  const summary: ProgressSummary = {
    targetMinutes: 60,
    todayMinutes: 25,
    weekStart: '2026-11-30',
    myRank: 1,
    myPoints: 12,
    leaderboard: [{ rank: 1, label: 'Öğrenci AA', points: 12, isMe: true }],
    feedback: [{ tag: 'helpful', count: 1 }],
  };
  gateway.getProgress
    .mockRejectedValueOnce(new Error('İlerlemen yüklenemedi.'))
    .mockResolvedValue(summary);
  gateway.setGoal.mockResolvedValue({ ...summary, targetMinutes: 45 });
  render(<EtutApp />);

  fireEvent.click(await screen.findByRole('button', { name: 'İlerleme' }));
  expect(await screen.findByText('İlerlemen yüklenemedi.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
  expect(await screen.findByRole('heading', { name: 'Haftalık sıralama' })).toBeTruthy();

  const goal = screen.getByRole('spinbutton', { name: 'Günlük hedef (dk)' });
  fireEvent.change(goal, { target: { value: '45' } });
  fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
  await screen.findByText('Hedef güncellendi.');
  expect(gateway.setGoal).toHaveBeenCalledWith(45);
  expect(screen.getByText('Hedefe 20 dk kaldı.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
  expect(screen.getByRole('heading', { name: 'Etüt salonu' })).toBeTruthy();
});
