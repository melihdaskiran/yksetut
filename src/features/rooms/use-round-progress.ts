"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { RoomSessionScope } from "./access-error";
import { getRoomsGateway } from "./rooms-gateway";
import type { PeerTag, RoomsGateway, RoundProgress } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

type RoundProgressState = {
  key: string;
  signal: AbortSignal;
  progress: RoundProgress | null;
  error: string | null;
};

export function useRoundProgress(
  roomId: string | null, round: number | null, accountId: string | null,
  getSessionScope: () => RoomSessionScope | null,
  onAccessLost: (scope: RoomSessionScope, error: unknown) => boolean,
) {
  const [snapshot, setSnapshot] = useState<RoundProgressState>();
  const version = useRef(0);
  const key = accountId && roomId && round !== null ? `${accountId}:${roomId}:${round}` : null;
  const active = snapshot?.key === key && !snapshot.signal.aborted ? snapshot : undefined;
  const currentKey = useRef<string | null>(null);

  useLayoutEffect(() => {
    currentKey.current = key;
    return () => { currentKey.current = null; };
  }, [key]);

  const isCurrent = useCallback((scope: RoomSessionScope) =>
    !scope.signal.aborted && getSessionScope() === scope && currentKey.current === key, [getSessionScope, key]);

  const invalidate = useCallback(() => { version.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    if (!gateway || !scope || !key || round === null || !isCurrent(scope)) return;
    const request = ++version.current;
    try {
      const progress = await gateway.getRoundProgress(scope.accountId, scope.roomId, round, scope.signal);
      if (request === version.current && isCurrent(scope)) setSnapshot({ key, signal: scope.signal, progress, error: null });
    } catch (error) {
      if (getSessionScope() !== scope || onAccessLost(scope, error)) return;
      if (request !== version.current || !isCurrent(scope)) return;
      setSnapshot((previous) => ({
        key,
        signal: scope.signal,
        progress: previous?.key === key && previous.signal === scope.signal ? previous.progress : null,
        error: errorMessage(error, "Etüt ilerlemesi yüklenemedi."),
      }));
    }
  }, [getSessionScope, isCurrent, key, onAccessLost, round]);

  async function writeProgress<T>(operation: (gateway: RoomsGateway, scope: RoomSessionScope, round: number) => Promise<T>) {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    if (!gateway || !scope || !key || round === null || !isCurrent(scope)) throw new Error("Etüt bilgisi bulunamadı.");
    try {
      return { scope, key, result: await operation(gateway, scope, round) };
    } catch (error) {
      if (isCurrent(scope)) onAccessLost(scope, error);
      throw error;
    }
  }

  async function complete() {
    const { scope, key, result: progress } = await writeProgress((gateway, active, round) =>
      gateway.completeRound(active.accountId, active.roomId, round, active.signal));
    if (!isCurrent(scope)) return;
    invalidate();
    setSnapshot({ key, signal: scope.signal, progress, error: null });
  }

  async function review(userId: string, tag: PeerTag) {
    const { scope, key } = await writeProgress((gateway, active, round) =>
      gateway.reviewPeer(active.accountId, active.roomId, round, userId, tag, active.signal));
    if (!isCurrent(scope)) return;
    invalidate();
    setSnapshot((previous) => {
      if (previous?.key !== key || previous.signal !== scope.signal || !previous.progress) return previous;
      return {
        ...previous,
        progress: {
          ...previous.progress,
          peers: previous.progress.peers.map((peer) => peer.id === userId ? { ...peer, reviewed: true } : peer),
        },
      };
    });
    void refresh();
  }

  return { progress: active?.progress ?? null, error: active?.error ?? null, refresh, invalidate, complete, review };
}
