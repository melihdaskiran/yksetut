"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getRoundState } from "./model";
import { getRoomsGateway } from "./rooms-gateway";
import type { ChatFeed, SharedRound } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";
import { useRoomPlaylist } from "./use-room-playlist";
import { useRoundProgress } from "./use-round-progress";

type RoundClock = {
  roomId: string;
  round: SharedRound;
  receivedAt: number;
  serverAtReceipt: number;
};

type ChatSnapshot = {
  roomId: string;
  round: number;
  feed: ChatFeed | null;
  error: string | null;
};

type ScopedError = { roomId: string; message: string };

const focusPollMs = 20_000;
const breakPollMs = 5_000;

function synchronizeClock(roomId: string, round: SharedRound, sentAt: number): RoundClock {
  const receivedAt = performance.now();
  return { roomId, round, receivedAt, serverAtReceipt: round.serverNow + (receivedAt - sentAt) / 2 };
}

export function useSharedSession(roomId: string | null) {
  const [clock, setClock] = useState<RoundClock>();
  const [tick, setTick] = useState(0);
  const [clockError, setClockError] = useState<ScopedError>();
  const [startError, setStartError] = useState<ScopedError>();
  const [starting, setStarting] = useState(false);
  const [chat, setChat] = useState<ChatSnapshot>();
  const clockVersion = useRef(0);
  const chatVersion = useRef(0);
  const isStarting = useRef(false);

  const source = clock?.roomId === roomId ? clock : undefined;
  const round = source?.round;
  const now = source ? source.serverAtReceipt + Math.max(0, tick - source.receivedAt) : 0;
  const timer = round ? getRoundState(round.startedAt, now, round.workMinutes, round.breakMinutes) : null;
  const breakRound = round && timer?.phase === "break" ? round.round : null;
  const reviewRound = round && (timer?.phase === "break" || timer?.phase === "finished") ? round.round : null;
  const music = useRoomPlaylist(roomId);
  const { refresh: refreshPlaylist, invalidate: invalidatePlaylist } = music;
  const progress = useRoundProgress(roomId, reviewRound);
  const { refresh: refreshProgress, invalidate: invalidateProgress } = progress;
  const currentChat = chat?.roomId === roomId && chat?.round === breakRound ? chat : undefined;

  const invalidateReads = useCallback(() => {
    clockVersion.current++;
    chatVersion.current++;
  }, []);

  const refreshRound = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway) return;
    const version = ++clockVersion.current;
    const sentAt = performance.now();

    try {
      const next = await gateway.getRound(roomId);
      if (version !== clockVersion.current) return;
      setClock(synchronizeClock(roomId, next, sentAt));
      setClockError(undefined);
    } catch (error) {
      if (version === clockVersion.current) {
        setClockError({ roomId, message: errorMessage(error, "Ortak sayaç yüklenemedi.") });
      }
    }
  }, [roomId]);

  const refreshChat = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway || breakRound === null) return;
    const version = ++chatVersion.current;

    try {
      const feed = await gateway.getChat(roomId);
      if (version === chatVersion.current) setChat({ roomId, round: breakRound, feed, error: null });
    } catch (error) {
      if (version !== chatVersion.current) return;
      setChat((previous) => ({
        roomId,
        round: breakRound,
        feed: previous?.roomId === roomId && previous.round === breakRound ? previous.feed : null,
        error: errorMessage(error, "Sohbet yüklenemedi."),
      }));
    }
  }, [roomId, breakRound]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway) return;

    function synchronize() {
      void refreshRound();
      void refreshChat();
      void refreshProgress();
      void refreshPlaylist();
    }

    synchronize();
    const unsubscribe = gateway.subscribeSession(roomId, synchronize);
    const poll = window.setInterval(synchronize, breakRound === null ? focusPollMs : breakPollMs);
    function onVisible() {
      if (!document.hidden) synchronize();
    }
    window.addEventListener("focus", synchronize);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      invalidateReads();
      invalidateProgress();
      invalidatePlaylist();
      unsubscribe();
      window.clearInterval(poll);
      window.removeEventListener("focus", synchronize);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomId, breakRound, invalidateReads, invalidateProgress, invalidatePlaylist, refreshRound, refreshChat, refreshProgress, refreshPlaylist]);

  const running = timer?.phase === "focus" || timer?.phase === "break";
  useEffect(() => {
    if (!running) return;
    const updateTick = () => setTick(performance.now());
    const clockTick = window.setInterval(updateTick, 250);
    document.addEventListener("visibilitychange", updateTick);
    return () => {
      window.clearInterval(clockTick);
      document.removeEventListener("visibilitychange", updateTick);
    };
  }, [running]);

  async function startRound() {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway || isStarting.current) return;
    isStarting.current = true;
    setStarting(true);
    setStartError(undefined);
    const sentAt = performance.now();
    try {
      const next = await gateway.startRound(roomId);
      invalidateReads();
      setClock(synchronizeClock(roomId, next, sentAt));
      setClockError(undefined);
    } catch (error) {
      setStartError({ roomId, message: errorMessage(error, "Tur başlatılamadı.") });
      void refreshRound();
    } finally {
      isStarting.current = false;
      setStarting(false);
    }
  }

  function requireConnection() {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway) throw new Error("Oda bağlantısı bulunamadı.");
    return { roomId, gateway };
  }

  async function sendMessage(body: string, messageId: string) {
    const connection = requireConnection();
    await connection.gateway.sendMessage(connection.roomId, body, messageId);
    void refreshChat();
  }

  async function reportMessage(messageId: string) {
    const connection = requireConnection();
    await connection.gateway.reportMessage(connection.roomId, messageId);
  }

  async function setChatBlock(userId: string, blocked: boolean) {
    const connection = requireConnection();
    await connection.gateway.setChatBlock(connection.roomId, userId, blocked);
    void refreshChat();
  }

  return {
    round,
    timer,
    error: startError?.roomId === roomId ? startError.message : (clockError?.roomId === roomId ? clockError.message : null),
    starting,
    startRound,
    refreshRound,
    chat: currentChat?.feed ?? null,
    chatError: currentChat?.error ?? null,
    sendMessage,
    reportMessage,
    setChatBlock,
    progress,
    music,
  };
}
