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
type SessionIdentity = Pick<RoomSessionScope, "roomId" | "accountId" | "signal">;
type ActiveRoomScope = RoomSessionScope & { controller: AbortController; accountSignal: AbortSignal | undefined };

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

function applyConfirmedBlock(feed: ChatFeed, userId: string, blocked: boolean, label?: string): ChatFeed {
  if (!blocked) {
    // A fresh read must authorize any messages restored after unblocking.
    return { ...feed, blockedUsers: feed.blockedUsers.filter(user => user.id !== userId) };
  }
  const listed = feed.blockedUsers.some(user => user.id === userId);
  return {
    messages: feed.messages.filter(message => message.senderId !== userId),
    blockedUsers: !listed && label ? [...feed.blockedUsers, { id: userId, label }] : feed.blockedUsers,
  };
}

function synchronizeClock({ roomId, accountId, signal }: SessionIdentity, round: SharedRound, sentAt: number): RoundClock {
  const receivedAt = performance.now();
  return { roomId, accountId, signal, round, receivedAt, serverAtReceipt: round.serverNow + (receivedAt - sentAt) / 2 };
}

export function useSharedSession(
  roomId: string | null,
  accountId: string | null,
  onAccessLost?: OnAccessLost,
  accountSignal?: AbortSignal,
) {
  const [clock, setClock] = useState<RoundClock>();
  const [tick, setTick] = useState(0);
  const [clockError, setClockError] = useState<ScopedError>();
  const [startError, setStartError] = useState<StartError>();
  const [startingScope, setStartingScope] = useState<RoomSessionScope>();
  const [chat, setChat] = useState<ChatSnapshot>();
  const clockVersion = useRef(0);
  const chatVersion = useRef(0);
  const activeBreak = useRef<number | null>(null);
  const scopeRef = useRef<ActiveRoomScope | null>(null);
  const startRequest = useRef<RoomSessionScope | null>(null);
  const accessLostListener = useRef(onAccessLost);

  function belongsToRoom(snapshot?: SessionIdentity) {
    return snapshot?.roomId === roomId && snapshot.accountId === accountId && !snapshot.signal.aborted;
  }

  const source = belongsToRoom(clock) ? clock : undefined;
  const round = source?.round;
  const roundNumber = round?.round ?? 0;
  const currentStartError = startError && belongsToRoom(startError) && roundNumber <= startError.previousRound
    ? startError.message : null;
  const now = source ? source.serverAtReceipt + Math.max(0, tick - source.receivedAt) : 0;
  const timer = round ? getRoundState(round.startedAt, now, round.workMinutes, round.breakMinutes) : null;
  const breakRound = round && timer?.phase === "break" ? round.round : null;
  const reviewRound = round && (timer?.phase === "break" || timer?.phase === "finished") ? round.round : null;
  const currentChat = chat && belongsToRoom(chat) && chat.round === breakRound ? chat : undefined;

  useLayoutEffect(() => {
    if (!roomId || !accountId || accountSignal?.aborted) return;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    scopeRef.current = { roomId, accountId, revoked: false, signal: controller.signal, controller, accountSignal };
    accountSignal?.addEventListener("abort", cancel, { once: true });
    return () => {
      scopeRef.current = null;
      accountSignal?.removeEventListener("abort", cancel);
      cancel();
    };
  }, [roomId, accountId, accountSignal]);

  useLayoutEffect(() => {
    accessLostListener.current = onAccessLost;
  }, [onAccessLost]);

  const getSessionScope = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope || scope.roomId !== roomId || scope.accountId !== accountId || scope.accountSignal !== accountSignal || scope.signal.aborted) return null;
    return scope;
  }, [roomId, accountId, accountSignal]);

  const invalidateReads = useCallback(() => {
    clockVersion.current++;
    chatVersion.current++;
  }, []);

  // A newer read supersedes data, but only a new session can supersede an access denial.
  const notifyAccessLost = useCallback((scope: RoomSessionScope, error: unknown) => {
    const listener = accessLostListener.current;
    const current = scopeRef.current;
    if (!listener || current !== scope || scope.signal.aborted || !isRoomAccessDenied(error)) return false;

    scope.revoked = true;
    current.controller.abort();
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
      const next = await gateway.getRound(scope.accountId, scope.roomId, scope.signal);
      if (version !== clockVersion.current || getSessionScope() !== scope) return;
      setClock(synchronizeClock(scope, next, sentAt));
      setClockError(undefined);
    } catch (error) {
      if (getSessionScope() !== scope || notifyAccessLost(scope, error)) return;
      if (version !== clockVersion.current) return;
      setClockError({
        roomId: scope.roomId, accountId: scope.accountId, signal: scope.signal,
        message: errorMessage(error, "Ortak sayaç yüklenemedi."),
      });
    }
  }, [getSessionScope, notifyAccessLost]);

  useLayoutEffect(() => {
    activeBreak.current = breakRound;
    chatVersion.current++;
  }, [breakRound]);

  const refreshChat = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = getSessionScope();
    // A write from an earlier break may finish after the room has moved on.
    if (!scope || !gateway || breakRound === null || breakRound !== activeBreak.current) return;
    const version = ++chatVersion.current;

    try {
      const feed = await gateway.getChat(scope.accountId, scope.roomId, scope.signal);
      if (version === chatVersion.current && getSessionScope() === scope) {
        setChat({ roomId: scope.roomId, accountId: scope.accountId, signal: scope.signal, round: breakRound, feed, error: null });
      }
    } catch (error) {
      if (getSessionScope() !== scope || notifyAccessLost(scope, error)) return;
      if (version !== chatVersion.current) return;
      setChat((previous) => ({
        roomId: scope.roomId,
        accountId: scope.accountId,
        signal: scope.signal,
        round: breakRound,
        feed: previous?.signal === scope.signal && previous.round === breakRound
          ? previous.feed : null,
        error: error instanceof TypeError ? "Sohbet bağlantısı kesildi." : errorMessage(error, "Sohbet yüklenemedi."),
      }));
    }
  }, [breakRound, getSessionScope, notifyAccessLost]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!roomId || !gateway || !getSessionScope()) return;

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
  }, [roomId, breakRound, getSessionScope, invalidateReads, invalidateProgress, invalidatePlaylist, refreshRound, refreshChat, refreshProgress, refreshPlaylist]);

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
      const next = await gateway.startRound(scope.accountId, scope.roomId, scope.signal);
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
        signal: scope.signal,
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
    if (breakRound === null || breakRound !== activeBreak.current) throw new Error("Mola sona erdi.");
    try {
      await write(gateway, scope);
      return scope;
    } catch (error) {
      if (getSessionScope() === scope) notifyAccessLost(scope, error);
      throw error;
    }
  }

  async function sendMessage(body: string, messageId: string) {
    const scope = await writeChat((gateway, active) => gateway.sendMessage(active.accountId, active.roomId, body, messageId, active.signal));
    if (getSessionScope() === scope) void refreshChat();
  }

  async function reportMessage(messageId: string) {
    await writeChat((gateway, active) => gateway.reportMessage(active.accountId, active.roomId, messageId, active.signal));
  }

  async function setChatBlock(userId: string, blocked: boolean) {
    const label = currentChat?.feed?.messages.find(message => message.senderId === userId)?.senderLabel;
    const scope = await writeChat((gateway, active) => gateway.setChatBlock(active.accountId, active.roomId, userId, blocked, active.signal));
    if (getSessionScope() !== scope) return;
    // A slow or failed refresh must not leave the blocked sender in the cached feed.
    setChat(previous => {
      if (!previous?.feed || previous.signal !== scope.signal || previous.round !== breakRound) return previous;
      return { ...previous, feed: applyConfirmedBlock(previous.feed, userId, blocked, label) };
    });
    void refreshChat();
  }

  return {
    round,
    timer,
    error: currentStartError ?? (clockError && belongsToRoom(clockError) ? clockError.message : null),
    starting: belongsToRoom(startingScope),
    startRound,
    refreshRound,
    chat: currentChat?.feed ?? null,
    chatError: currentChat?.error ?? null,
    refreshChat,
    sendMessage,
    reportMessage,
    setChatBlock,
    progress,
    music,
  };
}
