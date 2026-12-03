import { useCallback, useRef, useState } from 'react';
import { accessError } from './access-error';
import type { RoomPlaylist, TrackInput } from './playlist-model';
import { playlistLimit } from './playlist-model';
import { getRoomsGateway } from './rooms-gateway';
import type { RoomsGateway } from './rooms-gateway';

type PlaylistSnapshot = {
  roomId: string;
  playlist: RoomPlaylist;
  receivedAt: number;
  serverAtReceipt: number;
};

const emptyPlaylist: RoomPlaylist = {
  tracks: [],
  selectedId: null,
  startedAt: null,
  serverNow: 0,
};

export function useRoomPlaylist(roomId: string | null) {
  const [local, setLocal] = useState(emptyPlaylist);
  const [snapshot, setSnapshot] = useState<PlaylistSnapshot>();
  const [readError, setReadError] = useState<{ roomId: string; message: string }>();
  const [pending, setPending] = useState(false);
  const writeInProgress = useRef(false);
  const readVersion = useRef(0);

  const source = snapshot?.roomId === roomId ? snapshot : undefined;
  const playlist = roomId ? source?.playlist ?? null : local;

  const invalidate = useCallback(() => { readVersion.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway) return;
    const version = ++readVersion.current;
    const sentAt = performance.now();

    try {
      const next = await gateway.getPlaylist(roomId);
      if (version !== readVersion.current) return;
      const receivedAt = performance.now();
      setSnapshot({ roomId, playlist: next, receivedAt, serverAtReceipt: next.serverNow + (receivedAt - sentAt) / 2 });
      setReadError(undefined);
    } catch (error) {
      if (version === readVersion.current) {
        setReadError({ roomId, message: accessError(error, 'Müzik kuyruğu yüklenemedi.') });
      }
    }
  }, [roomId]);

  async function write(change: (gateway: RoomsGateway, id: string) => Promise<void>) {
    if (writeInProgress.current) throw new Error('Önceki müzik işlemi tamamlanıyor.');
    const gateway = getRoomsGateway();
    if (!roomId || !gateway) throw new Error('Oda bağlantısı bulunamadı.');
    writeInProgress.current = true;
    setPending(true);
    try {
      await change(gateway, roomId);
      await refresh();
    } finally {
      writeInProgress.current = false;
      setPending(false);
    }
  }

  async function addTrack(input: TrackInput) {
    if (roomId) {
      await write((gateway, id) => gateway.addTrack(id, input));
      return;
    }
    const id = `${input.provider}:${input.mediaId}`;
    if (local.tracks.some(track => track.id === id)) return;
    if (local.tracks.length >= playlistLimit) throw new Error('Oda kuyruğu dolu.');
    setLocal({ ...local, tracks: [...local.tracks, { ...input, id }] });
  }

  async function selectTrack(trackId: string | null) {
    if (roomId) {
      await write((gateway, id) => gateway.selectTrack(id, trackId));
      return;
    }
    setLocal({ ...local, selectedId: trackId, startedAt: trackId ? Date.now() : null });
  }

  async function removeTrack(trackId: string) {
    if (roomId) {
      await write((gateway, id) => gateway.removeTrack(id, trackId));
      return;
    }
    const removingSelection = local.selectedId === trackId;
    setLocal({
      ...local,
      tracks: local.tracks.filter(track => track.id !== trackId),
      selectedId: removingSelection ? null : local.selectedId,
      startedAt: removingSelection ? null : local.startedAt,
    });
  }

  function getStartSeconds() {
    if (playlist?.startedAt == null) return 0;
    const now = source
      ? source.serverAtReceipt + Math.max(0, performance.now() - source.receivedAt)
      : Date.now();
    return Math.max(0, Math.floor((now - playlist.startedAt) / 1000));
  }

  return {
    playlist,
    error: readError?.roomId === roomId ? readError.message : '',
    pending,
    invalidate,
    refresh,
    addTrack,
    selectTrack,
    removeTrack,
    getStartSeconds,
  };
}
