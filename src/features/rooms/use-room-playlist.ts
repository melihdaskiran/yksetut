import { useCallback, useRef, useState } from 'react';
import { accessError, isRoomAccessDenied } from './access-error';
import type { RoomAccessDeniedError, RoomSessionScope } from './access-error';
import type { RoomPlaylist, TrackInput } from './playlist-model';
import { playlistLimit } from './playlist-model';
import { getRoomsGateway } from './rooms-gateway';
import type { RoomsGateway } from './rooms-gateway';

type PlaylistSnapshot = {
  scope: RoomSessionScope;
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

export function useRoomPlaylist(
  roomId: string | null,
  accountId: string | null,
  getSessionScope: () => RoomSessionScope | null,
  onAccessLost: (scope: RoomSessionScope, error: RoomAccessDeniedError) => void,
) {
  const [local, setLocal] = useState(emptyPlaylist);
  const [snapshot, setSnapshot] = useState<PlaylistSnapshot>();
  const [readError, setReadError] = useState<{ scope: RoomSessionScope; message: string }>();
  const [pendingScope, setPendingScope] = useState<RoomSessionScope>();
  const writeInProgress = useRef<RoomSessionScope | null>(null);
  const readVersion = useRef(0);

  function belongsToCurrentAccount(scope?: RoomSessionScope) {
    return scope?.roomId === roomId && scope.accountId === accountId;
  }

  const source = snapshot && !snapshot.scope.signal.aborted && belongsToCurrentAccount(snapshot.scope) ? snapshot : undefined;
  const playlist = roomId ? source?.playlist ?? null : local;
  const error = readError && belongsToCurrentAccount(readError.scope) && (!readError.scope.signal.aborted || readError.scope.revoked)
    ? readError.message : '';

  const invalidate = useCallback(() => { readVersion.current++; }, []);
  const isCurrent = useCallback((scope: RoomSessionScope) => !scope.signal.aborted && getSessionScope() === scope, [getSessionScope]);

  const closeOnDenial = useCallback((scope: RoomSessionScope, error: unknown) => {
    if (!isRoomAccessDenied(error)) return false;
    invalidate();
    setSnapshot(undefined);
    setReadError({ scope, message: error.message });
    onAccessLost(scope, error);
    return true;
  }, [invalidate, onAccessLost]);

  const refresh = useCallback(async () => {
    const scope = getSessionScope();
    const gateway = getRoomsGateway();
    if (!scope || scope.signal.aborted || !gateway) return;
    const version = ++readVersion.current;
    const sentAt = performance.now();

    try {
      const next = await gateway.getPlaylist(scope.accountId, scope.roomId, scope.signal);
      if (version !== readVersion.current || !isCurrent(scope)) return;
      const receivedAt = performance.now();
      setSnapshot({ scope, playlist: next, receivedAt, serverAtReceipt: next.serverNow + (receivedAt - sentAt) / 2 });
      setReadError(undefined);
    } catch (error) {
      if (!isCurrent(scope) || closeOnDenial(scope, error)) return;
      if (version !== readVersion.current) return;
      setReadError({ scope, message: accessError(error, 'Müzik kuyruğu yüklenemedi.') });
    }
  }, [closeOnDenial, getSessionScope, isCurrent]);

  async function write(change: (gateway: RoomsGateway, scope: RoomSessionScope) => Promise<void>) {
    const scope = getSessionScope();
    const gateway = getRoomsGateway();
    if (!scope || scope.signal.aborted || !gateway) throw new Error('Oda bağlantısı bulunamadı.');
    if (writeInProgress.current === scope) throw new Error('Önceki müzik işlemi tamamlanıyor.');
    writeInProgress.current = scope;
    setPendingScope(scope);
    try {
      await change(gateway, scope);
      if (isCurrent(scope)) await refresh();
    } catch (error) {
      if (isCurrent(scope)) closeOnDenial(scope, error);
      throw error;
    } finally {
      if (writeInProgress.current === scope) {
        writeInProgress.current = null;
        setPendingScope(undefined);
      }
    }
  }

  async function addTrack(input: TrackInput) {
    if (roomId) {
      await write((gateway, scope) => gateway.addTrack(scope.accountId, scope.roomId, input, scope.signal));
      return;
    }
    const id = `${input.provider}:${input.mediaId}`;
    if (local.tracks.some(track => track.id === id)) return;
    if (local.tracks.length >= playlistLimit) throw new Error('Oda kuyruğu dolu.');
    setLocal({ ...local, tracks: [...local.tracks, { ...input, id }] });
  }

  async function selectTrack(trackId: string | null) {
    if (roomId) {
      await write((gateway, scope) => gateway.selectTrack(scope.accountId, scope.roomId, trackId, scope.signal));
      return;
    }
    setLocal({ ...local, selectedId: trackId, startedAt: trackId ? Date.now() : null });
  }

  async function removeTrack(trackId: string) {
    if (roomId) {
      await write((gateway, scope) => gateway.removeTrack(scope.accountId, scope.roomId, trackId, scope.signal));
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
    error,
    pending: pendingScope?.signal.aborted === false && belongsToCurrentAccount(pendingScope),
    invalidate,
    refresh,
    addTrack,
    selectTrack,
    removeTrack,
    getStartSeconds,
  };
}
