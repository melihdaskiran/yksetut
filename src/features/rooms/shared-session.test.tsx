// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SharedRound } from './rooms-gateway';
import { useSharedSession } from './use-shared-session';

const gateway = vi.hoisted(() => ({
  getRound: vi.fn(),
  startRound: vi.fn(),
  getChat: vi.fn(),
  sendMessage: vi.fn(),
  reportMessage: vi.fn(),
  setChatBlock: vi.fn(),
  subscribeSession: vi.fn(),
}));

vi.mock('./rooms-gateway', () => ({ getRoomsGateway: () => gateway }));

const roomId = 'study-room';
const epoch = 1_800_000_000_000;
const durations = { workMinutes: 5, breakMinutes: 1 };
const waiting: SharedRound = { ...durations, round: 0, serverNow: epoch, startedAt: null };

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
  const first = renderHook(() => useSharedSession(roomId));
  await flushRequests();
  expect(first.result.current.timer).toEqual({ phase: 'focus', remainingMs: 1000 });
  expect(gateway.getChat).not.toHaveBeenCalled();

  vi.setSystemTime(new Date('2001-01-01T00:00:00Z'));
  await advance(1_000);
  expect(first.result.current.timer).toEqual({ phase: 'break', remainingMs: 60_000 });
  expect(gateway.getChat).toHaveBeenCalledWith(roomId);

  await advance(20_000);
  const refreshed = renderHook(() => useSharedSession(roomId));
  await flushRequests();
  expect(refreshed.result.current.timer).toEqual(first.result.current.timer);

  await advance(40_000);
  expect(first.result.current.timer).toEqual({ phase: 'finished', remainingMs: 0 });
  expect(first.result.current.chat).toBeNull();
});

it('applies a successful start and refreshes on Realtime notifications', async () => {
  const { result, unmount } = renderHook(() => useSharedSession(roomId));
  await flushRequests();
  expect(result.current.timer?.phase).toBe('waiting');
  const active = { ...waiting, round: 1, startedAt: epoch };
  gateway.startRound.mockResolvedValueOnce(active);

  await act(async () => { await result.current.startRound(); });
  expect(gateway.startRound).toHaveBeenCalledWith(roomId);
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
  const { result } = renderHook(() => useSharedSession(roomId));
  await flushRequests();
  expect(result.current.error).toBe('Bağlantı kesildi.');

  await act(async () => { await result.current.refreshRound(); });
  expect(result.current.error).toBeNull();
  expect(result.current.timer?.phase).toBe('waiting');

  await act(async () => { await result.current.startRound(); });
  expect(result.current.error).toBe('Tur zaten başladı.');
  expect(result.current.starting).toBe(false);
});

it('sends, reports and blocks with room scope and refreshes the feed', async () => {
  gateway.getRound.mockResolvedValue({ ...waiting, round: 1, startedAt: epoch - 310_000 });
  const { result } = renderHook(() => useSharedSession(roomId));
  await flushRequests();
  expect(result.current.timer?.phase).toBe('break');

  await act(async () => {
    await result.current.sendMessage('Kolay gelsin', 'message-id');
    await result.current.reportMessage('other-message');
    await result.current.setChatBlock('other-student', true);
  });
  expect(gateway.sendMessage).toHaveBeenCalledWith(roomId, 'Kolay gelsin', 'message-id');
  expect(gateway.reportMessage).toHaveBeenCalledWith(roomId, 'other-message');
  expect(gateway.setChatBlock).toHaveBeenCalledWith(roomId, 'other-student', true);
  expect(gateway.getChat).toHaveBeenCalledTimes(3);
});

it('does not create live requests for a prototype room', async () => {
  const { result } = renderHook(() => useSharedSession(null));
  await flushRequests();
  expect(result.current.timer).toBeNull();
  expect(gateway.getRound).not.toHaveBeenCalled();
  expect(gateway.subscribeSession).not.toHaveBeenCalled();
});
