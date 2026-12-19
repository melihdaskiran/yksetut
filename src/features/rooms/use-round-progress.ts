"use client";

import { useCallback, useRef, useState } from "react";
import { getRoomsGateway } from "./rooms-gateway";
import type { PeerTag, RoundProgress } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

type RoundProgressState = {
  key: string;
  progress: RoundProgress | null;
  error: string | null;
};

export function useRoundProgress(roomId: string | null, round: number | null, accountId: string | null) {
  const [snapshot, setSnapshot] = useState<RoundProgressState>();
  const version = useRef(0);
  const key = accountId && roomId && round !== null ? `${accountId}:${roomId}:${round}` : null;
  const active = snapshot?.key === key ? snapshot : undefined;

  const invalidate = useCallback(() => { version.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!gateway || !key || !accountId || !roomId || round === null) return;
    const request = ++version.current;
    try {
      const progress = await gateway.getRoundProgress(accountId, roomId, round);
      if (request === version.current) setSnapshot({ key, progress, error: null });
    } catch (error) {
      if (request !== version.current) return;
      setSnapshot((previous) => ({
        key,
        progress: previous?.key === key ? previous.progress : null,
        error: errorMessage(error, "Etüt ilerlemesi yüklenemedi."),
      }));
    }
  }, [key, accountId, roomId, round]);

  function connection() {
    const gateway = getRoomsGateway();
    if (!gateway || !key || !accountId || !roomId || round === null) throw new Error("Etüt bilgisi bulunamadı.");
    return { gateway, accountId, roomId, round, key };
  }

  async function complete() {
    const { gateway, accountId, roomId, round, key } = connection();
    const progress = await gateway.completeRound(accountId, roomId, round);
    invalidate();
    setSnapshot({ key, progress, error: null });
  }

  async function review(userId: string, tag: PeerTag) {
    const { gateway, accountId, roomId, round, key } = connection();
    await gateway.reviewPeer(accountId, roomId, round, userId, tag);
    invalidate();
    setSnapshot((previous) => {
      if (previous?.key !== key || !previous.progress) return previous;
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
