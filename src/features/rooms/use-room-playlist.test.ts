// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it('keeps the latest room selection when a slower response arrives afterward', async () => {
  const stale = Promise.withResolvers<RoomPlaylist>();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(100);
  gateway.getPlaylist.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(selected);
  const { result } = renderHook(() => useRoomPlaylist('room-1'));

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
  const { result } = renderHook(() => useRoomPlaylist('room-1'));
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

  expect(gateway.selectTrack).toHaveBeenCalledExactlyOnceWith('room-1', null);
  expect(result.current.playlist).toBe(empty);
  expect(result.current.pending).toBe(false);
  expect(result.current.getStartSeconds()).toBe(0);
});

it('limits the local queue, skips duplicates and clears playback when removing the selected track', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(40_000);
  const { result } = renderHook(() => useRoomPlaylist(null));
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
