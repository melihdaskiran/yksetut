"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isRoomAccessDenied } from "./access-error";
import type { RoomAccessDeniedError, RoomSessionScope } from "./access-error";
import { getRoundState } from "./model";
import { getRoomsGateway } from "./rooms-gateway";
import type { ChatFeed, RoomsGateway, SharedRound } from "./rooms-gateway";
import { errorMessage } from "./use-room-directory";
import { useRoomPlaylist } from "./use-room-playlist";
import { useRoundProgress } from "./use-round-progress";

type OnAccessLost = (roomId: string, error: RoomAccessDeniedError) => void;
type SessionIdentity = Pick<RoomSessionScope, "roomId" | "accountId">;

type RoundClock = SessionIdentity & {
  round: SharedRound;
  receivedAt: number;
  serverAtReceipt: number;
};

type ChatSnapshot = SessionIdentity & {
  round: number;
  feed: ChatFeed | null;
  error: string | null;
};

type ScopedError = SessionIdentity & { message: string };
type StartError = ScopedError & { previousRound: number };

const focusPollMs = 20_000;
const breakPollMs = 5_000;

function synchronizeClock({ roomId, accountId }: SessionIdentity, round: SharedRound, sentAt: number): RoundClock {
  const receivedAt = performance.now();
  return { roomId, accountId, round, receivedAt, serverAtReceipt: round.serverNow + (receivedAt - sentAt) / 2 };
}

export function useSharedSession(roomId: string | null, accountId: string | null, onAccessLost?: OnAccessLost) {
  const [clock, setClock] = useState<RoundClock>();
  const [tick, setTick] = useState(0);
  const [clockError, setClockError] = useState<ScopedError>();
  const [startError, setStartError] = useState<StartError>();
  const [startingScope, setStartingScope] = useState<RoomSessionScope>();
  const [chat, setChat] = useState<ChatSnapshot>();
  const clockVersion = useRef(0);
  const chatVersion = useRef(0);
  const scopeRef = useRef<RoomSessionScope | null>(null);
  const startRequest = useRef<RoomSessionScope | null>(null);
  const accessLostListener = useRef(onAccessLost);

  const source = clock?.roomId === roomId && clock.accountId === accountId ? clock : undefined;
  const round = source?.round;
  const roundNumber = round?.round ?? 0;
  const currentStartError = startError?.roomId === roomId && startError.accountId === accountId && roundNumber <= startError.previousRound
    ? startError.message : null;
  const now = source ? source.serverAtReceipt + Math.max(0, tick - source.receivedAt) : 0;
  const timer = round ? getRoundState(round.startedAt, now, round.workMinutes, round.breakMinutes) : null;
  const breakRound = round && timer?.phase === "break" ? round.round : null;
  const reviewRound = round && (timer?.phase === "break" || timer?.phase === "finished") ? round.round : null;
  const currentChat = chat?.roomId === roomId && chat.accountId === accountId && chat.round === breakRound ? chat : undefined;

  useLayoutEffect(() => {
    scopeRef.current = roomId && accountId ? { roomId, accountId, revoked: false } : null;
    return () => { scopeRef.current = null; };
  }, [roomId, accountId]);

  useLayoutEffect(() => {
    accessLostListener.current = onAccessLost;
  }, [onAccessLost]);

  const getSessionScope = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope || scope.roomId !== roomId || scope.accountId !== accountId || scope.revoked) return null;
    return scope;
  }, [roomId, accountId]);

  const invalidateReads = useCallback(() => {
    clockVersion.current++;
    chatVersion.current++;
  }, []);

  const notifyAccessLost = useCallback((scope: RoomSessionScope, error: unknown) => {
    const listener = accessLostListener.current;
    if (!listener || scopeRef.current !== scope || scope.revoked || !isRoomAccessDenied(error)) return false;

    scope.revoked = true;
    invalidateReads();
    listener(scope.roomId, error);
    return true;
  }, [invalidateReads]);

  const progress = useRoundProgress(roomId, reviewRound, accountId, getSessionScope, notifyAccessLost);
  const { refresh: refreshProgress, invalidate: invalidateProgress } = progress;
  const music = useRoomPlaylist(roomId, accountId, getSessionScope, notifyAccessLost);
  const { refresh: refreshPlaylist, invalidate: invalidatePlaylist } = music;

  const refreshRound = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    if (!scope || !gateway) return;
    const version = ++clockVersion.current;
    const sentAt = performance.now();

    try {
      const next = await gateway.getRound(scope.accountId, scope.roomId);
      if (version !== clockVersion.current || getSessionScope() !== scope) return;
      setClock(synchronizeClock(scope, next, sentAt));
      setClockError(undefined);
    } catch (error) {
      if (version !== clockVersion.current || getSessionScope() !== scope) return;
      if (notifyAccessLost(scope, error)) return;
      setClockError({ roomId: scope.roomId, accountId: scope.accountId, message: errorMessage(error, "Ortak sayaç yüklenemedi.") });
    }
  }, [getSessionScope, notifyAccessLost]);

  const refreshChat = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    if (!scope || !gateway || breakRound === null) return;
    const version = ++chatVersion.current;

    try {
      const feed = await gateway.getChat(scope.accountId, scope.roomId);
      if (version === chatVersion.current && getSessionScope() === scope) {
        setChat({ roomId: scope.roomId, accountId: scope.accountId, round: breakRound, feed, error: null });
      }
    } catch (error) {
      if (version !== chatVersion.current || getSessionScope() !== scope) return;
      if (notifyAccessLost(scope, error)) return;
      setChat((previous) => ({
        roomId: scope.roomId,
        accountId: scope.accountId,
        round: breakRound,
        feed: previous?.roomId === scope.roomId && previous.accountId === scope.accountId && previous.round === breakRound
          ? previous.feed : null,
        error: errorMessage(error, "Sohbet yüklenemedi."),
      }));
    }
  }, [breakRound, getSessionScope, notifyAccessLost]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!roomId || !accountId || !gateway) return;

    function synchronize() {
      if (!getSessionScope()) return;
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
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) synchronize();
    }
    window.addEventListener("focus", synchronize);
    window.addEventListener("online", synchronize);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      invalidateReads();
      invalidateProgress();
      invalidatePlaylist();
      unsubscribe();
      window.clearInterval(poll);
      window.removeEventListener("focus", synchronize);
      window.removeEventListener("online", synchronize);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [roomId, accountId, breakRound, getSessionScope, invalidateReads, invalidateProgress, invalidatePlaylist, refreshRound, refreshChat, refreshProgress, refreshPlaylist]);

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
    const scope = getSessionScope();
    if (!scope || !gateway || startRequest.current === scope) return;
    startRequest.current = scope;
    setStartingScope(scope);
    setStartError(undefined);
    const sentAt = performance.now();
    try {
      const next = await gateway.startRound(scope.accountId, scope.roomId);
      if (getSessionScope() !== scope) return;
      invalidateReads();
      setClock(synchronizeClock(scope, next, sentAt));
      setClockError(undefined);
    } catch (error) {
      if (getSessionScope() !== scope) return;
      if (notifyAccessLost(scope, error)) return;
      setStartError({
        roomId: scope.roomId,
        accountId: scope.accountId,
        previousRound: roundNumber,
        message: errorMessage(error, "Tur başlatılamadı."),
      });
      void refreshRound();
    } finally {
      if (startRequest.current === scope) {
        startRequest.current = null;
        if (scopeRef.current) setStartingScope(current => current === scope ? undefined : current);
      }
    }
  }

  async function writeChat(write: (gateway: RoomsGateway, scope: RoomSessionScope) => Promise<void>) {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    if (!scope || !gateway) throw new Error("Oda bağlantısı bulunamadı.");
    try {
      await write(gateway, scope);
      return scope;
    } catch (error) {
      if (getSessionScope() === scope) notifyAccessLost(scope, error);
      throw error;
    }
  }

  async function sendMessage(body: string, messageId: string) {
    const scope = await writeChat((gateway, active) => gateway.sendMessage(active.accountId, active.roomId, body, messageId));
    if (getSessionScope() === scope) void refreshChat();
  }

  async function reportMessage(messageId: string) {
    await writeChat((gateway, active) => gateway.reportMessage(active.accountId, active.roomId, messageId));
  }

  async function setChatBlock(userId: string, blocked: boolean) {
    const scope = await writeChat((gateway, active) => gateway.setChatBlock(active.accountId, active.roomId, userId, blocked));
    if (getSessionScope() === scope) void refreshChat();
  }

  return {
    round,
    timer,
    error: currentStartError ?? (clockError?.roomId === roomId && clockError.accountId === accountId ? clockError.message : null),
    starting: startingScope?.roomId === roomId && startingScope.accountId === accountId,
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
