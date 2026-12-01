"use client";

import { useCallback, useRef, useState } from "react";
import { getRoomsGateway } from "./rooms-gateway";
import type { PeerTag, RoundProgress, RoomsGateway } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";

type RoundProgressState = {
  key: string;
  progress: RoundProgress | null;
  error: string | null;
};

export function useRoundProgress(roomId: string | null, round: number | null) {
  const [snapshot, setSnapshot] = useState<RoundProgressState>();
  const version = useRef(0);
  const key = roomId && round !== null ? `${roomId}:${round}` : null;
  const active = snapshot?.key === key ? snapshot : undefined;

  const invalidate = useCallback(() => { version.current++; }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!gateway || !key || !roomId || round === null) return;
    const request = ++version.current;
    try {
      const progress = await gateway.getRoundProgress(roomId, round);
      if (request === version.current) setSnapshot({ key, progress, error: null });
    } catch (error) {
      if (request !== version.current) return;
      setSnapshot((previous) => ({
        key,
        progress: previous?.key === key ? previous.progress : null,
        error: errorMessage(error, "Etüt ilerlemesi yüklenemedi."),
      }));
    }
  }, [key, roomId, round]);

  function connection(): { gateway: RoomsGateway; roomId: string; round: number; key: string } {
    const gateway = getRoomsGateway();
    if (!gateway || !key || !roomId || round === null) throw new Error("Etüt bilgisi bulunamadı.");
    return { gateway, roomId, round, key };
  }

  async function complete() {
    const activeConnection = connection();
    const progress = await activeConnection.gateway.completeRound(activeConnection.roomId, activeConnection.round);
    invalidate();
    setSnapshot({ key: activeConnection.key, progress, error: null });
  }

  async function review(userId: string, tag: PeerTag) {
    const activeConnection = connection();
    await activeConnection.gateway.reviewPeer(activeConnection.roomId, activeConnection.round, userId, tag);
    invalidate();
    setSnapshot((previous) => {
      if (previous?.key !== activeConnection.key || !previous.progress) return previous;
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
