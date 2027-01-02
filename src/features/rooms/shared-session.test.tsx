// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoomAccessDeniedError } from './access-error';
import type { RoomPlaylist } from './playlist-model';
import type { ChatFeed, RoundProgress, SharedRound } from './rooms-gateway';
import { useSharedSession } from './use-shared-session';

const gateway = vi.hoisted(() => ({
  getRound: vi.fn(),
  startRound: vi.fn(),
  getChat: vi.fn(),
  sendMessage: vi.fn(),
  reportMessage: vi.fn(),
  setChatBlock: vi.fn(),
  subscribeSession: vi.fn(),
  getPlaylist: vi.fn(),
  getRoundProgress: vi.fn(),
  completeRound: vi.fn(),
  reviewPeer: vi.fn(),
}));

vi.mock('./rooms-gateway', () => ({ getRoomsGateway: () => gateway }));

const roomId = 'study-room';
const accountId = 'student';
const epoch = 1_800_000_000_000;
const durations = { workMinutes: 5, breakMinutes: 1 };
const waiting: SharedRound = { ...durations, round: 0, serverNow: epoch, startedAt: null };
const eligible: RoundProgress = { eligible: true, completed: false, minutes: 5, peers: [] };
const emptyPlaylist: RoomPlaylist = { tracks: [], selectedId: null, startedAt: null, serverNow: epoch };

let realtime: () => void;
let releaseChannel: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2040-01-01T00:00:00Z'));

  releaseChannel = vi.fn();
  gateway.subscribeSession.mockImplementation((_id: string, callback: () => void) => {
    realtime = callback;
    return releaseChannel;
  });
  gateway.getRound.mockResolvedValue(waiting);
  gateway.getChat.mockResolvedValue({ messages: [], blockedUsers: [] });
  gateway.getPlaylist.mockResolvedValue(emptyPlaylist);
  gateway.getRoundProgress.mockResolvedValue(eligible);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function flushRequests() {
  await act(async () => {});
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

it('derives the phase from the server clock even when the device clock changes', async () => {
  const startedAt = epoch - 299_000;
  gateway.getRound.mockImplementation(async () => ({
    ...durations, round: 1, startedAt, serverNow: epoch + performance.now(),
  }));
  const first = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(first.result.current.timer).toEqual({ phase: 'focus', remainingMs: 1000 });
  expect(gateway.getChat).not.toHaveBeenCalled();
  expect(gateway.getRoundProgress).not.toHaveBeenCalled();

  vi.setSystemTime(new Date('2001-01-01T00:00:00Z'));
  await advance(1_000);
  expect(first.result.current.timer).toEqual({ phase: 'break', remainingMs: 60_000 });
  expect(gateway.getChat).toHaveBeenCalledWith(accountId, roomId, expect.any(AbortSignal));
  expect(gateway.getRoundProgress).toHaveBeenCalledWith(accountId, roomId, 1, expect.any(AbortSignal));

  await advance(20_000);
  const refreshed = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(refreshed.result.current.timer).toEqual(first.result.current.timer);

  await advance(40_000);
  expect(first.result.current.timer).toEqual({ phase: 'finished', remainingMs: 0 });
  expect(first.result.current.chat).toBeNull();
});

it('ignores a late send and stale chat callbacks from the previous break in the same room', async () => {
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const late = Promise.withResolvers<void>();
  gateway.sendMessage.mockReturnValueOnce(late.promise);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  const previous = result.current;
  const write = previous.sendMessage('Merhaba', 'old-id');

  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, serverNow: epoch + 360_000, startedAt: epoch + 50_000 });
  const next: ChatFeed = { messages: [], blockedUsers: [{ id: 'next', label: 'Öğrenci' }] };
  gateway.getChat.mockResolvedValue(next);
  await act(async () => { realtime(); });
  expect(result.current.round?.round).toBe(2);
  expect(result.current.chat).toEqual(next);
  const reads = gateway.getChat.mock.calls.length;
  await act(async () => {
    late.resolve();
    await write;
    await previous.refreshChat();
  });
  expect(gateway.getChat).toHaveBeenCalledTimes(reads);
  expect(result.current.chat).toEqual(next);
  await expect(previous.reportMessage('old-id')).rejects.toThrow('Mola sona erdi.');
  expect(gateway.reportMessage).not.toHaveBeenCalled();
});

it('applies a successful start and refreshes on Realtime notifications', async () => {
  const { result, unmount } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.timer?.phase).toBe('waiting');
  const active = { ...waiting, round: 1, startedAt: epoch };
  gateway.startRound.mockResolvedValueOnce(active);

  await act(async () => { await result.current.startRound(); });
  expect(gateway.startRound).toHaveBeenCalledWith(accountId, roomId, expect.any(AbortSignal));
  expect(result.current.timer?.phase).toBe('focus');

  const next = { ...waiting, round: 2, startedAt: epoch + 360_000, serverNow: epoch + 361_000 };
  gateway.getRound.mockResolvedValueOnce(next);
  await act(async () => { realtime(); });
  expect(result.current.round?.round).toBe(2);
  expect(result.current.timer?.remainingMs).toBe(299_000);
  unmount();
  expect(releaseChannel).toHaveBeenCalled();
});

it('retries a disconnected clock and keeps a refused start visible', async () => {
  gateway.getRound.mockRejectedValueOnce(new Error('Bağlantı kesildi.'));
  gateway.startRound.mockRejectedValueOnce(new Error('Tur zaten başladı.'));
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.error).toBe('Bağlantı kesildi.');

  await act(async () => { await result.current.refreshRound(); });
  expect(result.current.error).toBeNull();
  expect(result.current.timer?.phase).toBe('waiting');

  await act(async () => { await result.current.startRound(); });
  expect(result.current.error).toBe('Tur zaten başladı.');
  expect(result.current.starting).toBe(false);
});

it('resynchronizes immediately on reconnect and ignores a delayed pre-reconnect clock', async () => {
  const slowRead = Promise.withResolvers<SharedRound>();
  gateway.getRound.mockRejectedValueOnce(new Error('Bağlantı kesildi.')).mockReturnValueOnce(slowRead.promise);
  const { result, unmount } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.error).toBe('Bağlantı kesildi.');

  act(() => realtime());
  const active = { ...waiting, round: 2, startedAt: epoch - 95_000 };
  gateway.getRound.mockResolvedValueOnce(active);
  await act(async () => { window.dispatchEvent(new Event('online')); });

  expect(gateway.getRound).toHaveBeenCalledTimes(3);
  expect(result.current.round).toEqual(active);
  expect(result.current.timer).toEqual({ phase: 'focus', remainingMs: 205_000 });
  expect(result.current.error).toBeNull();

  await act(async () => slowRead.resolve(waiting));
  expect(result.current.round).toEqual(active);
  expect(result.current.timer).toEqual({ phase: 'focus', remainingMs: 205_000 });

  unmount();
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(gateway.getRound).toHaveBeenCalledTimes(3);
});

it('uses the fresh music selection and its server time when a room reconnects', async () => {
  const tracks: RoomPlaylist['tracks'] = [
    { id: 'first', provider: 'youtube', mediaId: 'M7lc1UVf-VE', title: 'İlk parça' },
    { id: 'second', provider: 'youtube', mediaId: 'dQw4w9WgXcQ', title: 'Güncel parça' },
  ];
  const first = { ...emptyPlaylist, tracks, selectedId: 'first', startedAt: epoch };
  const next = { ...first, selectedId: 'second', startedAt: epoch + 30_000, serverNow: epoch + 42_000 };
  const previousRead = Promise.withResolvers<RoomPlaylist>();
  gateway.getPlaylist.mockResolvedValueOnce(first).mockReturnValueOnce(previousRead.promise).mockResolvedValueOnce(next);

  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.music.playlist).toBe(first);

  act(() => { realtime(); });
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await act(async () => { previousRead.resolve(first); });

  expect(result.current.music.playlist).toBe(next);
  expect(result.current.music.getStartSeconds()).toBe(12);
  await advance(2_000);
  expect(result.current.music.getStartSeconds()).toBe(14);
});

it('resynchronizes when a cached page is restored and skips an ordinary pageshow', async () => {
  const { result, unmount } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();

  await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow')); });
  expect(gateway.getRound).toHaveBeenCalledOnce();

  const showCachedPage = () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  gateway.getRound.mockResolvedValueOnce({ ...waiting, round: 4, startedAt: epoch - 25_000 });
  await act(async () => { showCachedPage(); });
  expect(gateway.getRound).toHaveBeenCalledTimes(2);
  expect(result.current.round?.round).toBe(4);
  expect(result.current.timer).toEqual({ phase: 'focus', remainingMs: 275_000 });

  unmount();
  await act(async () => { showCachedPage(); });
  expect(gateway.getRound).toHaveBeenCalledTimes(2);
});

it('keeps a confirmed newer round visible after a delayed start failure', async () => {
  const start = Promise.withResolvers<SharedRound>();
  gateway.startRound.mockReturnValueOnce(start.promise);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();

  act(() => { void result.current.startRound(); });
  const active = { ...waiting, round: 1, startedAt: epoch - 10_000 };
  gateway.getRound.mockResolvedValue(active);
  await act(async () => { realtime(); });
  expect(result.current.round?.round).toBe(1);
  expect(result.current.starting).toBe(true);

  await act(async () => start.reject(new Error('Tur başlatma yanıtı alınamadı.')));
  expect(result.current.timer).toEqual({ phase: 'focus', remainingMs: 290_000 });
  expect(result.current.error).toBeNull();
  expect(result.current.starting).toBe(false);
});

it('removes confirmed blocks from cached chat even when refresh fails and an older read arrives late', async () => {
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const sender = { id: 'peer', label: 'Öğrenci 1234ABCD' };
  const message = {
    id: 'first', body: 'Gizlenecek', senderId: sender.id, senderLabel: sender.label, createdAt: new Date(epoch).toISOString(),
  };
  const own = { ...message, id: 'own', senderId: accountId, body: 'Kalsın' };
  const feed: ChatFeed = { messages: [message, own, { ...message, id: 'second' }], blockedUsers: [] };
  gateway.getChat.mockResolvedValue(feed);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();

  gateway.setChatBlock.mockRejectedValueOnce(new Error('Reddedildi'));
  await expect(result.current.setChatBlock(sender.id, true)).rejects.toThrow('Reddedildi');
  expect(result.current.chat).toEqual(feed);

  const stale = Promise.withResolvers<ChatFeed>();
  const refresh = Promise.withResolvers<ChatFeed>();
  gateway.getChat.mockReturnValueOnce(stale.promise).mockReturnValueOnce(refresh.promise);
  await act(async () => realtime());
  await act(async () => result.current.setChatBlock(sender.id, true));
  const filtered = { messages: [own], blockedUsers: [sender] };
  expect(result.current.chat).toEqual(filtered);
  await act(async () => refresh.reject(new Error('Kesinti')));
  await act(async () => stale.resolve(feed));
  expect(result.current.chatError).toBe('Kesinti');
  expect(result.current.chat).toEqual(filtered);

  gateway.getChat.mockRejectedValueOnce(new Error('Kesinti'));
  await act(async () => result.current.setChatBlock(sender.id, false));
  expect(result.current.chat).toEqual({ messages: [own], blockedUsers: [] });
  await act(async () => realtime());
  expect(result.current.chat).toEqual(feed);
});

it('sends, reports and blocks with account and room scope and refreshes the feed', async () => {
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.timer?.phase).toBe('break');

  await act(async () => {
    await result.current.sendMessage('Kolay gelsin', 'message-id');
    await result.current.reportMessage('other-message');
    await result.current.setChatBlock('other-student', true);
  });
  expect(gateway.sendMessage).toHaveBeenCalledWith(accountId, roomId, 'Kolay gelsin', 'message-id', expect.any(AbortSignal));
  expect(gateway.reportMessage).toHaveBeenCalledWith(accountId, roomId, 'other-message', expect.any(AbortSignal));
  expect(gateway.setChatBlock).toHaveBeenCalledWith(accountId, roomId, 'other-student', true, expect.any(AbortSignal));
  expect(gateway.getChat).toHaveBeenCalledTimes(3);
});

it('aborts shared room requests when the account session ends and reloads after same-account sign-in', async () => {
  const accountSession = new AbortController();
  const clock = Promise.withResolvers<SharedRound>();
  const chat = Promise.withResolvers<ChatFeed>();
  const sent = Promise.withResolvers<void>();
  const accessLost = vi.fn();
  const activeRound = { ...waiting, round: 1, startedAt: epoch - 310_000 };
  gateway.getRound.mockResolvedValue(activeRound);
  const { result, rerender } = renderHook(
    ({ signal }) => useSharedSession(roomId, accountId, accessLost, signal),
    { initialProps: { signal: accountSession.signal } },
  );
  await flushRequests();
  expect(result.current.timer?.phase).toBe('break');
  expect(result.current.chat).not.toBeNull();

  gateway.getRound.mockReturnValueOnce(clock.promise);
  gateway.getChat.mockReturnValueOnce(chat.promise);
  gateway.sendMessage.mockReturnValueOnce(sent.promise);
  act(() => realtime());
  const write = result.current.sendMessage('Kolay gelsin', 'message-id').catch((error: unknown) => error);
  const signals: AbortSignal[] = [
    gateway.getRound.mock.lastCall?.[2],
    gateway.getChat.mock.lastCall?.[2],
    gateway.getPlaylist.mock.lastCall?.[2],
    gateway.getRoundProgress.mock.lastCall?.[3],
    gateway.sendMessage.mock.lastCall?.[4],
  ];
  for (const signal of signals) expect(signal.aborted).toBe(false);
  const readCounts = [gateway.getRound.mock.calls.length, gateway.getChat.mock.calls.length];

  accountSession.abort();
  for (const signal of signals) expect(signal.aborted).toBe(true);

  const staleFeed: ChatFeed = { messages: [], blockedUsers: [{ id: 'member', label: 'Öğrenci' }] };
  await act(async () => {
    clock.resolve({ ...activeRound, round: 2 });
    chat.resolve(staleFeed);
    sent.reject(new RoomAccessDeniedError('etut_member_banned', 'Odaya erişim sonlandı.'));
    await write;
    realtime();
  });
  expect(result.current.round?.round).not.toBe(2);
  expect(result.current.chat).not.toEqual(staleFeed);
  expect(accessLost).not.toHaveBeenCalled();
  expect([gateway.getRound.mock.calls.length, gateway.getChat.mock.calls.length]).toEqual(readCounts);

  const freshRound = Promise.withResolvers<SharedRound>();
  gateway.getRound.mockReturnValue(freshRound.promise);
  rerender({ signal: new AbortController().signal });
  expect(result.current.round).toBeUndefined();
  expect(result.current.chat).toBeNull();
  await act(async () => freshRound.resolve(activeRound));
  expect(result.current.round).toBe(activeRound);
  expect(result.current.chat?.messages).toEqual([]);
});

it.each([
  ['sendMessage', (session: ReturnType<typeof useSharedSession>) => session.sendMessage('Kolay gelsin', 'message-id')],
  ['reportMessage', (session: ReturnType<typeof useSharedSession>) => session.reportMessage('other-message')],
  ['setChatBlock', (session: ReturnType<typeof useSharedSession>) => session.setChatBlock('other-student', true)],
] as const)('revokes the current room immediately when %s reports lost access', async (method, write) => {
  const accessLost = vi.fn();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  const readsBeforeDenial = gateway.getChat.mock.calls.length;
  gateway[method].mockRejectedValueOnce(denial);

  await act(async () => { await expect(write(result.current)).rejects.toBe(denial); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);

  await act(async () => { realtime(); });
  expect(gateway.getChat).toHaveBeenCalledTimes(readsBeforeDenial);
});

it('keeps the room active after an ordinary chat refusal', async () => {
  const accessLost = vi.fn();
  const refusal = new Error('Bu mesaj artık bulunamıyor.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  const feed = result.current.chat;
  const readsBeforeRefusal = gateway.getChat.mock.calls.length;
  gateway.reportMessage.mockRejectedValueOnce(refusal);

  await act(async () => { await expect(result.current.reportMessage('other-message')).rejects.toBe(refusal); });
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.chat).toBe(feed);

  await act(async () => { realtime(); });
  expect(gateway.getChat).toHaveBeenCalledTimes(readsBeforeRefusal + 1);
});

it('keeps a re-entered room active after a chat denial from an earlier account scope', async () => {
  const accessLost = vi.fn();
  const pending = Promise.withResolvers<void>();
  const denial = new RoomAccessDeniedError('etut_member_banned', 'Hesabın oda erişimi engellendi.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  gateway.reportMessage.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(({ viewer }) => useSharedSession(roomId, viewer, accessLost), {
    initialProps: { viewer: accountId },
  });
  await flushRequests();
  const oldWrite = result.current.reportMessage('other-message').catch((error: unknown) => error);

  rerender({ viewer: 'another-account' });
  await flushRequests();
  rerender({ viewer: accountId });
  await flushRequests();
  const readsBeforeDenial = gateway.getChat.mock.calls.length;

  await act(async () => {
    pending.reject(denial);
    expect(await oldWrite).toBe(denial);
  });
  expect(accessLost).not.toHaveBeenCalled();

  await act(async () => { realtime(); });
  expect(gateway.getChat).toHaveBeenCalledTimes(readsBeforeDenial + 1);
});

it('keeps a moderated message out of the feed when an earlier read finishes later', async () => {
  const pending = Promise.withResolvers<ChatFeed>();
  const previousFeed: ChatFeed = {
    messages: [{
      id: 'reported-message',
      senderId: 'member',
      senderLabel: 'Öğrenci',
      body: 'Bildirilen örnek mesaj',
      createdAt: new Date(epoch).toISOString(),
    }],
    blockedUsers: [],
  };
  const updatedFeed: ChatFeed = { messages: [], blockedUsers: [] };
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  gateway.getChat.mockResolvedValue(previousFeed);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.chat).toEqual(previousFeed);

  gateway.getChat.mockReturnValueOnce(pending.promise).mockResolvedValue(updatedFeed);
  await act(async () => { realtime(); });
  await act(async () => { realtime(); });
  expect(result.current.chat).toEqual(updatedFeed);

  await act(async () => { pending.resolve(previousFeed); });
  expect(result.current.chat).toEqual(updatedFeed);
});

it('clears a prior account’s chat and ignores its pending read in the same room', async () => {
  const priorFeed: ChatFeed = { messages: [], blockedUsers: [{ id: 'member', label: 'Öğrenci' }] };
  const nextFeed: ChatFeed = { messages: [], blockedUsers: [] };
  const lateRead = Promise.withResolvers<ChatFeed>();
  const nextRound = Promise.withResolvers<SharedRound>();
  const activeRound = { ...waiting, round: 1, startedAt: epoch - 310_000 };
  gateway.getRound.mockResolvedValue(activeRound);
  gateway.getChat.mockResolvedValueOnce(priorFeed).mockReturnValueOnce(lateRead.promise).mockResolvedValue(nextFeed);
  const { result, rerender } = renderHook(({ viewer }) => useSharedSession(roomId, viewer), { initialProps: { viewer: accountId } });
  await flushRequests();
  expect(result.current.chat).toEqual(priorFeed);

  act(() => realtime());
  gateway.getRound.mockReturnValueOnce(nextRound.promise);
  const nextAccount = 'next-student';
  rerender({ viewer: nextAccount });
  expect(result.current.round).toBeUndefined();
  expect(result.current.chat).toBeNull();

  await act(async () => lateRead.resolve(priorFeed));
  expect(result.current.chat).toBeNull();
  await act(async () => nextRound.resolve(activeRound));
  expect(gateway.getRound).toHaveBeenLastCalledWith(nextAccount, roomId, expect.any(AbortSignal));
  expect(gateway.getChat).toHaveBeenLastCalledWith(nextAccount, roomId, expect.any(AbortSignal));
  expect(result.current.chat).toEqual(nextFeed);
});

it('does not create live requests for a prototype room', async () => {
  const { result } = renderHook(() => useSharedSession(null, null));
  await flushRequests();
  expect(result.current.timer).toBeNull();
  expect(gateway.getRound).not.toHaveBeenCalled();
  expect(gateway.subscribeSession).not.toHaveBeenCalled();
});

it('records the completed round and routes a positive review for an eligible peer', async () => {
  const peer = { id: 'other-member', label: 'Öğrenci AA', reviewed: false };
  const completed = { ...eligible, completed: true, peers: [peer] };
  gateway.getRound.mockResolvedValue({ ...waiting, round: 3, startedAt: epoch - 310_000 });
  gateway.completeRound.mockResolvedValue(completed);
  gateway.reviewPeer.mockResolvedValue(undefined);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  expect(result.current.progress.progress).toEqual(eligible);
  await act(async () => { await result.current.progress.complete(); });
  expect(gateway.completeRound).toHaveBeenCalledWith(accountId, roomId, 3, expect.any(AbortSignal));
  expect(result.current.progress.progress).toEqual(completed);

  gateway.getRoundProgress.mockResolvedValue({ ...completed, peers: [{ ...peer, reviewed: true }] });
  await act(async () => { await result.current.progress.review(peer.id, 'helpful'); });
  expect(gateway.reviewPeer).toHaveBeenCalledWith(accountId, roomId, 3, peer.id, 'helpful', expect.any(AbortSignal));
  expect(result.current.progress.progress?.peers[0].reviewed).toBe(true);
});

it('retries a failed round progress load without stopping the timer or chat', async () => {
  const accessLost = vi.fn();
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  gateway.getRoundProgress.mockRejectedValueOnce(new Error('İlerleme yüklenemedi.'));
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  expect(result.current.progress.error).toBe('İlerleme yüklenemedi.');
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.timer?.phase).toBe('break');
  expect(result.current.chat?.messages).toEqual([]);
  await act(async () => { realtime(); });
  expect(result.current.progress.error).toBeNull();
  expect(result.current.progress.progress).toEqual(eligible);
});

it('stops fetching room data after an authoritative round progress read denial', async () => {
  const accessLost = vi.fn();
  const pending = Promise.withResolvers<RoundProgress>();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  const staleProgress = { ...eligible, completed: true };
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();

  gateway.getRoundProgress.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(denial);
  act(() => realtime());
  await act(async () => { realtime(); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);

  const scans = gateway.getRound.mock.calls.length;
  const reads = gateway.getRoundProgress.mock.calls.length;
  await act(async () => { pending.resolve(staleProgress); });
  expect(result.current.progress.progress).not.toEqual(staleProgress);
  await act(async () => { realtime(); });
  expect(gateway.getRound).toHaveBeenCalledTimes(scans);
  expect(gateway.getRoundProgress).toHaveBeenCalledTimes(reads);
});

it.each([
  ['completeRound', (session: ReturnType<typeof useSharedSession>) => session.progress.complete()],
  ['reviewPeer', (session: ReturnType<typeof useSharedSession>) => session.progress.review('other-member', 'helpful')],
] as const)('revokes the current room when %s reports lost access', async (method, write) => {
  const accessLost = vi.fn();
  const denial = new RoomAccessDeniedError('etut_member_banned', 'Hesabın oda erişimi engellendi.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  const reads = gateway.getRoundProgress.mock.calls.length;
  gateway[method].mockRejectedValueOnce(denial);

  await act(async () => { await expect(write(result.current)).rejects.toBe(denial); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  await act(async () => { realtime(); });
  expect(gateway.getRoundProgress).toHaveBeenCalledTimes(reads);
});

it('keeps the room active after an ordinary progress write refusal', async () => {
  const accessLost = vi.fn();
  const refusal = new Error('Bu çalışma turu hesabına eklenemiyor.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  gateway.completeRound.mockRejectedValueOnce(refusal);
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  const reads = gateway.getRoundProgress.mock.calls.length;

  await act(async () => { await expect(result.current.progress.complete()).rejects.toBe(refusal); });
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.progress.progress).toEqual(eligible);
  await act(async () => { realtime(); });
  expect(gateway.getRoundProgress).toHaveBeenCalledTimes(reads + 1);
});

it('discards a late completion after re-entering the same room and round under a new scope', async () => {
  const pending = Promise.withResolvers<RoundProgress>();
  const activeRound = { ...waiting, round: 2, startedAt: epoch - 310_000 };
  const currentProgress = { ...eligible, minutes: 4 };
  gateway.getRound.mockResolvedValue(activeRound);
  gateway.completeRound.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(({ viewer }) => useSharedSession(roomId, viewer), {
    initialProps: { viewer: accountId },
  });
  await flushRequests();
  const oldCompletion = result.current.progress.complete();

  rerender({ viewer: 'another-account' });
  await flushRequests();
  gateway.getRoundProgress.mockResolvedValue(currentProgress);
  rerender({ viewer: accountId });
  await flushRequests();
  expect(result.current.progress.progress).toEqual(currentProgress);

  await act(async () => {
    pending.resolve({ ...eligible, completed: true });
    await oldCompletion;
  });
  expect(result.current.progress.progress).toEqual(currentProgress);
});

it('keeps the next round progress and skips refreshing the old round after a late peer review', async () => {
  const pending = Promise.withResolvers<void>();
  const peer = { id: 'other-member', label: 'Öğrenci AA', reviewed: false };
  const completed = { ...eligible, completed: true, peers: [peer] };
  const nextProgress = { ...completed, minutes: 4 };
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  gateway.getRoundProgress.mockResolvedValue(completed);
  gateway.reviewPeer.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useSharedSession(roomId, accountId));
  await flushRequests();
  const oldReview = result.current.progress.review(peer.id, 'helpful');

  gateway.getRound.mockResolvedValue({ ...waiting, round: 3, startedAt: epoch + 50_000, serverNow: epoch + 360_000 });
  gateway.getRoundProgress.mockResolvedValue(nextProgress);
  await act(async () => { realtime(); });
  await flushRequests();
  expect(result.current.round?.round).toBe(3);
  expect(result.current.progress.progress).toEqual(nextProgress);
  const reads = gateway.getRoundProgress.mock.calls.length;

  await act(async () => {
    pending.resolve();
    await oldReview;
  });
  expect(result.current.progress.progress).toEqual(nextProgress);
  expect(gateway.getRoundProgress).toHaveBeenCalledTimes(reads);
});

it('ignores an old room progress write denial after entering a different room', async () => {
  const accessLost = vi.fn();
  const pending = Promise.withResolvers<RoundProgress>();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  gateway.getRound.mockResolvedValue({ ...waiting, round: 2, startedAt: epoch - 310_000 });
  gateway.completeRound.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(({ room }) => useSharedSession(room, accountId, accessLost), {
    initialProps: { room: roomId },
  });
  await flushRequests();
  const oldCompletion = result.current.progress.complete().catch((error: unknown) => error);

  rerender({ room: 'another-room' });
  await flushRequests();
  const reads = gateway.getRoundProgress.mock.calls.length;
  await act(async () => {
    pending.reject(denial);
    expect(await oldCompletion).toBe(denial);
  });
  expect(accessLost).not.toHaveBeenCalled();
  await act(async () => { realtime(); });
  expect(gateway.getRoundProgress).toHaveBeenCalledTimes(reads + 1);
  expect(gateway.getRoundProgress).toHaveBeenLastCalledWith(accountId, 'another-room', 2, expect.any(AbortSignal));
});

it('reports a fresh room denial once and discards an older in-flight clock', async () => {
  const accessLost = vi.fn();
  const slowRead = Promise.withResolvers<SharedRound>();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  const { result, rerender } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();

  gateway.getRound.mockReturnValueOnce(slowRead.promise);
  act(() => realtime());
  const pendingSignal = gateway.getRound.mock.lastCall?.[2] as AbortSignal;
  expect(pendingSignal.aborted).toBe(false);
  gateway.getRound.mockRejectedValueOnce(denial);
  await act(async () => { realtime(); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  expect(pendingSignal.aborted).toBe(true);

  await act(async () => slowRead.resolve({ ...waiting, round: 1, startedAt: epoch }));
  rerender();
  expect(result.current.timer).toBeNull();
  const requests = gateway.getRound.mock.calls.length;
  await act(async () => { realtime(); });
  expect(gateway.getRound).toHaveBeenCalledTimes(requests);
});

it('keeps chat after a transient error and reports an authoritative chat denial', async () => {
  gateway.getRound.mockResolvedValue({ ...waiting, round: 4, startedAt: epoch - 310_000 });
  const accessLost = vi.fn();
  const { result, rerender } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  const feed = result.current.chat;

  gateway.getChat.mockRejectedValueOnce(new Error('Bağlantı kesildi.'));
  await act(async () => { realtime(); });
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.chat).toBe(feed);
  expect(result.current.chatError).toBe('Bağlantı kesildi.');

  const denial = new RoomAccessDeniedError('etut_member_banned', 'Hesabın oda erişimi engellendi.');
  gateway.getChat.mockRejectedValueOnce(denial);
  await act(async () => { realtime(); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  rerender();
  expect(result.current.chat).toBeNull();
  expect(result.current.chatError).toBeNull();
});

it('revokes the shared room when only the playlist refresh reports lost access', async () => {
  const track: RoomPlaylist['tracks'][number] = {
    id: 'private-track', provider: 'youtube', mediaId: 'M7lc1UVf-VE', title: 'Özel oda müziği',
  };
  const selected = { ...emptyPlaylist, tracks: [track], selectedId: track.id, startedAt: epoch };
  const lateRound = Promise.withResolvers<SharedRound>();
  const accessLost = vi.fn();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  gateway.getPlaylist.mockResolvedValueOnce(selected);
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  expect(result.current.music.playlist).toBe(selected);

  gateway.getRound.mockReturnValueOnce(lateRound.promise);
  gateway.getPlaylist.mockRejectedValueOnce(denial);
  await act(async () => { realtime(); });
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  expect(result.current.music.playlist).toBeNull();

  await act(async () => lateRound.resolve({ ...waiting, round: 1, startedAt: epoch }));
  expect(result.current.round).toBeUndefined();
  await act(async () => { window.dispatchEvent(new Event('online')); });
  expect(gateway.getPlaylist).toHaveBeenCalledTimes(2);
});

it('reports a denied start even if a poll ran while it was pending', async () => {
  const accessLost = vi.fn();
  const start = Promise.withResolvers<SharedRound>();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.');
  gateway.startRound.mockReturnValueOnce(start.promise);
  const { result } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();

  act(() => { void result.current.startRound(); });
  await act(async () => { realtime(); });
  expect(result.current.starting).toBe(true);
  await act(async () => start.reject(denial));
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  expect(result.current.starting).toBe(false);
});

it('ignores a stale start denial after changing rooms or unmounting', async () => {
  const accessLost = vi.fn();
  const oldStart = Promise.withResolvers<SharedRound>();
  const newStart = Promise.withResolvers<SharedRound>();
  const denial = new RoomAccessDeniedError('etut_member_banned', 'Hesabın oda erişimi engellendi.');
  gateway.startRound.mockReturnValueOnce(oldStart.promise).mockReturnValueOnce(newStart.promise);
  const { result, rerender, unmount } = renderHook(
    ({ joinedRoomId }) => useSharedSession(joinedRoomId, accountId, accessLost),
    { initialProps: { joinedRoomId: roomId } },
  );
  await flushRequests();
  act(() => { void result.current.startRound(); });
  const oldSignal = gateway.startRound.mock.lastCall?.[2] as AbortSignal;
  rerender({ joinedRoomId: 'new-room' });
  expect(oldSignal.aborted).toBe(true);
  await flushRequests();
  expect(result.current.starting).toBe(false);

  act(() => { void result.current.startRound(); });
  const newSignal = gateway.startRound.mock.lastCall?.[2] as AbortSignal;
  await act(async () => oldStart.reject(denial));
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.starting).toBe(true);
  unmount();
  expect(newSignal.aborted).toBe(true);
  await act(async () => newStart.reject(denial));
  expect(accessLost).not.toHaveBeenCalled();
});

const sessionReads = ['getRound', 'getChat', 'getPlaylist', 'getRoundProgress'] as const;

it.each(sessionReads)('honors a %s denial even when another refresh is in flight', async method => {
  const denial = new RoomAccessDeniedError('etut_member_banned', 'Hesabın oda erişimi engellendi.');
  const accessLost = vi.fn();
  const active = { ...waiting, round: 1, startedAt: epoch - 310_000 };
  gateway.getRound.mockResolvedValue(active);
  const { result, rerender } = renderHook(() => useSharedSession(roomId, accountId, accessLost));
  await flushRequests();
  expect(result.current.timer?.phase).toBe('break');

  const first = Promise.withResolvers<never>();
  const second = Promise.withResolvers<unknown>();
  gateway[method].mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await act(async () => { realtime(); realtime(); });
  const signal = gateway[method].mock.lastCall?.at(-1) as AbortSignal;
  await act(async () => first.reject(denial));
  expect(accessLost).toHaveBeenCalledExactlyOnceWith(roomId, denial);
  expect(signal.aborted).toBe(true);

  const responses = {
    getRound: active, getChat: { messages: [], blockedUsers: [] },
    getPlaylist: emptyPlaylist, getRoundProgress: eligible,
  };
  await act(async () => second.resolve(responses[method]));
  rerender();
  expect(result.current.timer).toBeNull();
  expect(result.current.chat).toBeNull();
  expect(result.current.music.playlist).toBeNull();
  expect(result.current.progress.progress).toBeNull();
});

it.each(sessionReads)('ignores a %s denial from a prior login to the same room', async method => {
  const accessLost = vi.fn();
  const previous = Promise.withResolvers<never>();
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const { result, rerender } = renderHook(
    ({ signal }) => useSharedSession(roomId, accountId, accessLost, signal),
    { initialProps: { signal: new AbortController().signal } },
  );
  await flushRequests();
  gateway[method].mockReturnValueOnce(previous.promise);
  await act(async () => { realtime(); });
  rerender({ signal: new AbortController().signal });
  await flushRequests();
  await act(async () => previous.reject(new RoomAccessDeniedError('etut_room_not_found', 'Odaya erişim sonlandı.')));
  expect(accessLost).not.toHaveBeenCalled();
  expect(result.current.timer?.phase).toBe('break');
  expect(result.current.music.playlist).toBe(emptyPlaylist);
});
