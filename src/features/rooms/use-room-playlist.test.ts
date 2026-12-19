// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RoomAccessDeniedError } from './access-error';
import type { RoomSessionScope } from './access-error';
import type { RoomPlaylist, TrackInput } from './playlist-model';
import { playlistLimit } from './playlist-model';
import { useRoomPlaylist } from './use-room-playlist';

const { gateway, getGateway } = vi.hoisted(() => {
  const gateway = { getPlaylist: vi.fn(), selectTrack: vi.fn() };
  return { gateway, getGateway: vi.fn(() => gateway) };
});
vi.mock('./rooms-gateway', () => ({ getRoomsGateway: getGateway }));

const track: TrackInput = { provider: 'youtube', mediaId: 'M7lc1UVf-VE', title: 'Ortak odak' };
const selected: RoomPlaylist = {
  tracks: [{ ...track, id: 'track-1' }],
  selectedId: 'track-1',
  startedAt: 9_000,
  serverNow: 10_000,
};
const empty: RoomPlaylist = { tracks: [], selectedId: null, startedAt: null, serverNow: 10_000 };

function renderPlaylist(roomId: string | null = 'room-1') {
  let currentScope: RoomSessionScope | null = roomId ? { accountId: 'account-1', roomId, revoked: false } : null;
  const getSessionScope = () => currentScope?.revoked ? null : currentScope;
  const onAccessLost = vi.fn((scope: RoomSessionScope) => { scope.revoked = true; });
  const hook = renderHook(({ id, accountId }) => useRoomPlaylist(id, accountId, getSessionScope, onAccessLost), {
    initialProps: { id: roomId, accountId: currentScope?.accountId ?? null },
  });

  return {
    ...hook,
    onAccessLost,
    switchSession(id: string, accountId: string) {
      currentScope = { accountId, roomId: id, revoked: false };
      hook.rerender({ id, accountId });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it('keeps the latest room selection when a slower response arrives afterward', async () => {
  const stale = Promise.withResolvers<RoomPlaylist>();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  gateway.getPlaylist.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(selected);
  const { result } = renderPlaylist();

  const first = result.current.refresh();
  await act(async () => { await result.current.refresh(); });
  await act(async () => {
    stale.resolve(empty);
    await first;
  });

  clock.mockReturnValue(2_600);
  expect(result.current.playlist).toBe(selected);
  expect(result.current.getStartSeconds()).toBe(3);
});

it('refreshes the shared selection after a mutation even if an older refresh is outstanding', async () => {
  gateway.getPlaylist.mockResolvedValueOnce(selected);
  const { result } = renderPlaylist();
  await act(async () => { await result.current.refresh(); });
  const stale = Promise.withResolvers<RoomPlaylist>();
  gateway.getPlaylist.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(empty);
  gateway.selectTrack.mockResolvedValueOnce(undefined);

  const first = result.current.refresh();
  await act(async () => { await result.current.selectTrack(null); });
  await act(async () => {
    stale.resolve(selected);
    await first;
  });

  expect(gateway.selectTrack).toHaveBeenCalledExactlyOnceWith('account-1', 'room-1', null);
  expect(result.current.playlist).toBe(empty);
  expect(result.current.pending).toBe(false);
  expect(result.current.getStartSeconds()).toBe(0);
});

it('limits the local queue, skips duplicates and clears playback when removing the selected track', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(40_000);
  const { result } = renderPlaylist(null);
  for (let index = 0; index < playlistLimit; index += 1) {
    await act(async () => {
      await result.current.addTrack({ ...track, mediaId: String(index).padStart(11, '0') });
    });
  }
  const first = result.current.playlist?.tracks[0];
  if (!first) throw new Error('Expected a track');

  await expect(result.current.addTrack({ ...first, title: 'Aynı bağlantı' })).resolves.toBeUndefined();
  await expect(result.current.addTrack(track)).rejects.toThrow('Oda kuyruğu dolu.');
  expect(result.current.playlist?.tracks).toHaveLength(playlistLimit);

  await act(async () => { await result.current.selectTrack(first.id); });
  now.mockReturnValue(43_000);
  expect(result.current.getStartSeconds()).toBe(3);
  await act(async () => { await result.current.removeTrack(first.id); });
  expect(result.current.playlist).toMatchObject({ selectedId: null, startedAt: null });
  expect(result.current.playlist?.tracks).toHaveLength(playlistLimit - 1);
  expect(getGateway).not.toHaveBeenCalled();
});

it('keeps the current queue through a temporary failure and clears the notice on retry', async () => {
  const { result, onAccessLost } = renderPlaylist();
  gateway.getPlaylist
    .mockResolvedValueOnce(selected)
    .mockRejectedValueOnce(new Error('Bağlantı kesildi.'))
    .mockResolvedValueOnce(empty);

  await act(async () => { await result.current.refresh(); });
  await act(async () => { await result.current.refresh(); });
  expect(result.current.playlist).toBe(selected);
  expect(result.current.error).toBe('Bağlantı kesildi.');
  expect(onAccessLost).not.toHaveBeenCalled();

  await act(async () => { await result.current.refresh(); });
  expect(result.current.playlist).toBe(empty);
  expect(result.current.error).toBe('');
});

it('hides the previous account’s playlist, error, and pending change in the same room', async () => {
  const { result, switchSession } = renderPlaylist();
  const previousWrite = Promise.withResolvers<void>();
  gateway.getPlaylist
    .mockResolvedValueOnce(selected)
    .mockRejectedValueOnce(new Error('Bağlantı kesildi.'))
    .mockResolvedValueOnce(empty);
  gateway.selectTrack.mockReturnValueOnce(previousWrite.promise);

  await act(async () => { await result.current.refresh(); });
  await act(async () => { await result.current.refresh(); });
  let write!: Promise<void>;
  act(() => { write = result.current.selectTrack(null); });
  expect(result.current).toMatchObject({ playlist: selected, error: 'Bağlantı kesildi.', pending: true });

  switchSession('room-1', 'account-2');
  expect(result.current).toMatchObject({ playlist: null, error: '', pending: false });

  await act(async () => { await result.current.refresh(); });
  await act(async () => { previousWrite.resolve(); await write; });
  expect(result.current.playlist).toBe(empty);
  expect(gateway.getPlaylist).toHaveBeenLastCalledWith('account-2', 'room-1');
  expect(gateway.getPlaylist).toHaveBeenCalledTimes(3);
});

it.each(['read', 'write'])('closes the queue when a current playlist %s is denied', async operation => {
  const stale = Promise.withResolvers<RoomPlaylist>();
  const denial = new RoomAccessDeniedError('etut_room_not_found', 'Oda bulunamadı.');
  const { result, onAccessLost } = renderPlaylist();
  gateway.getPlaylist.mockResolvedValueOnce(selected).mockReturnValueOnce(stale.promise);
  await act(async () => { await result.current.refresh(); });
  const earlier = result.current.refresh();

  if (operation === 'read') {
    gateway.getPlaylist.mockRejectedValueOnce(denial);
    await act(async () => { await result.current.refresh(); });
  } else {
    gateway.selectTrack.mockRejectedValueOnce(denial);
    await act(async () => { await expect(result.current.selectTrack(null)).rejects.toBe(denial); });
  }

  expect(result.current.playlist).toBeNull();
  expect(result.current.getStartSeconds()).toBe(0);
  expect(result.current.error).toBe(denial.message);
  expect(onAccessLost).toHaveBeenCalledExactlyOnceWith({ accountId: 'account-1', roomId: 'room-1', revoked: true }, denial);

  await act(async () => {
    stale.resolve(selected);
    await earlier;
  });
  expect(result.current.playlist).toBeNull();
});

it.each(['success', 'denial'])('ignores a previous room’s %s while a new room mutation is pending', async outcome => {
  const previousRead = Promise.withResolvers<RoomPlaylist>();
  const previousWrite = Promise.withResolvers<void>();
  const currentWrite = Promise.withResolvers<void>();
  const denial = new RoomAccessDeniedError('etut_member_banned', 'Oda erişimi kaldırıldı.');
  const { result, onAccessLost, switchSession } = renderPlaylist();
  gateway.getPlaylist.mockReturnValueOnce(previousRead.promise).mockResolvedValueOnce(empty);
  gateway.selectTrack.mockReturnValueOnce(previousWrite.promise).mockReturnValueOnce(currentWrite.promise);

  const olderRead = result.current.refresh();
  let olderWrite!: Promise<void>;
  act(() => { olderWrite = result.current.selectTrack('track-1'); });
  const olderResult = outcome === 'success' ? expect(olderWrite).resolves.toBeUndefined() : expect(olderWrite).rejects.toBe(denial);
  switchSession('room-2', 'account-2');
  expect(result.current.pending).toBe(false);
  await act(async () => { await result.current.refresh(); });
  let write!: Promise<void>;
  act(() => { write = result.current.selectTrack(null); });
  expect(result.current.pending).toBe(true);

  await act(async () => {
    previousRead.reject(denial);
    if (outcome === 'success') previousWrite.resolve();
    else previousWrite.reject(denial);
    await olderRead;
    await olderResult;
  });
  expect(result.current.playlist).toBe(empty);
  expect(result.current.pending).toBe(true);
  expect(gateway.getPlaylist.mock.calls).toEqual([['account-1', 'room-1'], ['account-2', 'room-2']]);
  expect(gateway.selectTrack.mock.calls).toEqual([['account-1', 'room-1', 'track-1'], ['account-2', 'room-2', null]]);
  expect(onAccessLost).not.toHaveBeenCalled();

  gateway.getPlaylist.mockResolvedValueOnce(empty);
  await act(async () => { currentWrite.resolve(); await write; });
  expect(result.current.pending).toBe(false);
});
