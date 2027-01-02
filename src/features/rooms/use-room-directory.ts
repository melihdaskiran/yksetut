"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useAccountProfile } from "../auth/use-account-profile";
import { isAccountAccessDenied, isRoomAccessDenied } from "./access-error";
import type { AccountAccessDeniedCode, RoomAccessDeniedError } from "./access-error";
import type { RoomInput } from "./model";
import { getRoomsGateway, isRoomsGatewayConfigured } from "./rooms-gateway";
import type { Account, ConnectedRoom, RoomCursor, RoomDirectory, RoomInvite, RoomPage, RoomsGateway } from "./rooms-gateway";

type RoomScope = "public" | "private";
type PageHistory = Record<RoomScope, readonly (RoomCursor | null)[]>;
type RoomRequest = { accountId: string; history: PageHistory };
type RoomSnapshot = RoomRequest & { directory: RoomDirectory };
type ScopedMessage = { accountId: string; message: string };
type DirectoryError = ScopedMessage & ({ denied: true; code: AccountAccessDeniedCode } | { denied: false; history: PageHistory });
type InviteSnapshot = { accountId: string; token: string; invite: RoomInvite | null; retryable?: boolean };
type InviteSync = { refresh: () => void; expire: (token: string) => void; invalidate: () => void };
type AccessScope = { accountId: string; denied: boolean; sessionLifetime: AbortController };
type AccountSession = { account: Account | null; revision: number; signal: AbortSignal | undefined };

const firstPage: PageHistory = { public: [null], private: [null] };
const emptyPage: RoomPage = { rooms: [], nextCursor: null };
const emptyDirectory: RoomDirectory = { publicPage: emptyPage, privatePage: emptyPage, activeRoom: null };

export function useRoomDirectory(inviteToken: string | null) {
  const configured = isRoomsGatewayConfigured();
  const [session, setSession] = useState<AccountSession>();
  const [authError, setAuthError] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot>();
  const [pageRequest, setPageRequest] = useState<RoomRequest>();
  const [directoryError, setDirectoryError] = useState<DirectoryError>();
  const [roomAccessNotice, setRoomAccessNotice] = useState<ScopedMessage>();
  const [inviteSnapshot, setInviteSnapshot] = useState<InviteSnapshot>();
  const inviteSync = useRef<InviteSync | null>(null);
  const directoryRead = useRef<AbortController | null>(null);
  const mutationVersion = useRef(0);
  const historySuspended = useRef(false);
  const currentScope = useRef<AccessScope | null>(null);
  // Realtime refreshes use the latest cursors without replacing the subscription.
  const requestedPage = useRef<RoomRequest | undefined>(undefined);
  const account = session?.account;
  const accountId = account?.id;
  const accountRevision = session?.revision ?? 0;
  const accountSignal = session?.signal;
  const accountProfile = useAccountProfile(accountId, accountRevision, accountSignal);
  const roomAccountId = accountProfile.state.status === "ready" ? accountId : undefined;
  const history = pageRequest?.accountId === roomAccountId ? pageRequest?.history ?? firstPage : firstPage;
  const currentError = directoryError?.accountId === roomAccountId ? directoryError : undefined;
  const accessDenied = currentError?.denied === true;
  const cancelDirectoryRead = useCallback(() => {
    const read = directoryRead.current;
    directoryRead.current = null;
    read?.abort();
  }, []);
  const clearDirectory = useCallback(() => {
    requestedPage.current = undefined;
    cancelDirectoryRead();
    inviteSync.current?.invalidate();
    setPageRequest(undefined);
    setSnapshot(undefined);
    setInviteSnapshot(undefined);
    setRoomAccessNotice(undefined);
  }, [cancelDirectoryRead]);
  const denyAccess = useCallback((scope: AccessScope, error: RoomAccessDeniedError & { code: AccountAccessDeniedCode }) => {
    if (currentScope.current !== scope) return;
    if (!scope.denied) {
      currentScope.current = { ...scope, denied: true };
      clearDirectory();
    }
    setDirectoryError({ accountId: scope.accountId, message: error.message, denied: true, code: error.code });
  }, [clearDirectory]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;

    let active = true;
    let authChanged = false;
    function showAccount(next: Account | null) {
      const changed = currentScope.current?.accountId !== next?.id;
      if (changed) {
        currentScope.current?.sessionLifetime.abort();
        currentScope.current = next ? { accountId: next.id, denied: false, sessionLifetime: new AbortController() } : null;
        clearDirectory();
        setDirectoryError(undefined);
      }
      const signal = currentScope.current?.sessionLifetime.signal;
      setSession(previous => ({ account: next, revision: (previous?.revision ?? 0) + Number(changed), signal }));
    }
    const unsubscribe = gateway.subscribeAccount((next) => {
      authChanged = true;
      if (active) {
        setAuthError("");
        showAccount(next);
      }
    });

    void gateway.getAccount().then((next) => {
      if (active && !authChanged) showAccount(next);
    }).catch(() => {
      if (active && !authChanged) {
        setAuthError("Oturum bilgisi yüklenemedi. Yeniden giriş yapabilirsin.");
        showAccount(null);
      }
    });
    return () => {
      active = false;
      currentScope.current?.sessionLifetime.abort();
      currentScope.current = null;
      unsubscribe();
    };
  }, [clearDirectory]);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = currentScope.current;
    if (historySuspended.current || !scope || scope.sessionLifetime.signal !== accountSignal || scope.accountId !== roomAccountId || !gateway) return;

    const request = requestedPage.current;
    const history = request?.accountId === roomAccountId ? request.history : firstPage;
    cancelDirectoryRead();
    const read = new AbortController();
    directoryRead.current = read;
    const isLatest = () => currentScope.current === scope && directoryRead.current === read;
    try {
      const directory = await gateway.listRoomDirectory(roomAccountId, {
        publicCursor: history.public.at(-1) ?? null,
        privateCursor: history.private.at(-1) ?? null,
      }, read.signal);
      if (!isLatest()) return;
      if (scope.denied) currentScope.current = { ...scope, denied: false };
      setSnapshot({ accountId: roomAccountId, history, directory });
      setDirectoryError(undefined);
    } catch (error) {
      if (!isLatest()) return;
      if (isAccountAccessDenied(error)) {
        denyAccess(scope, error);
      } else if (!scope.denied) {
        const message = error instanceof TypeError
          ? "Oda listesine bağlanılamadı. İnternet bağlantını kontrol et."
          : errorMessage(error, "Odalar yüklenemedi.");
        setDirectoryError({ accountId: roomAccountId, history, message, denied: false });
      }
    } finally {
      if (directoryRead.current === read) directoryRead.current = null;
    }
  }, [accountSignal, cancelDirectoryRead, denyAccess, roomAccountId]);

  const revalidate = useCallback(() => {
    void refresh();
    inviteSync.current?.refresh();
  }, [refresh]);

  useEffect(() => {
    if (!configured) return;

    function discardCachedDirectory() {
      cancelDirectoryRead();
      mutationVersion.current++;
      inviteSync.current?.invalidate();
      setSnapshot(undefined);
      setInviteSnapshot(undefined);
      setRoomAccessNotice(undefined);
    }

    function suspend(event: PageTransitionEvent) {
      if (!event.persisted) return;
      historySuspended.current = true;
      // Unmount private room content and its player before the document is cached.
      flushSync(discardCachedDirectory);
    }

    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      if (!historySuspended.current) flushSync(discardCachedDirectory);
      historySuspended.current = false;
      revalidate();
    }

    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", restore);
    };
  }, [configured, cancelDirectoryRead, revalidate]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!roomAccountId || !gateway) return;

    const invalidate = () => { void refresh(); };
    invalidate();
    const unsubscribe = gateway.subscribeRooms(invalidate);
    const poll = window.setInterval(revalidate, 30_000);
    window.addEventListener("focus", revalidate);
    window.addEventListener("online", revalidate);
    return () => {
      cancelDirectoryRead();
      unsubscribe();
      window.clearInterval(poll);
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("online", revalidate);
    };
  }, [roomAccountId, cancelDirectoryRead, refresh, revalidate]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    const scope = currentScope.current;
    if (!inviteToken || !scope || scope.sessionLifetime.signal !== accountSignal || scope.accountId !== roomAccountId || accessDenied || !gateway) return;

    const token = inviteToken;
    const inviteAccountId = scope.accountId;
    let active = true;
    let expired = false;
    let inviteRead: AbortController | null = null;
    const cancelInviteRead = () => {
      const read = inviteRead;
      inviteRead = null;
      read?.abort();
    };
    const isCurrent = () => active && !historySuspended.current && currentScope.current === scope;
    const expire: InviteSync["expire"] = (requestedToken) => {
      if (requestedToken !== token || !isCurrent() || expired) return;
      expired = true;
      cancelInviteRead();
      setInviteSnapshot({ accountId: inviteAccountId, token, invite: null });
    };
    const unavailable = () => {
      if (!isCurrent() || expired) return;
      cancelInviteRead();
      // A failed check cannot confirm that a previously opened invitation is still valid.
      setInviteSnapshot({ accountId: inviteAccountId, token, invite: null, retryable: true });
    };
    const refreshInvite: InviteSync["refresh"] = () => {
      if (!isCurrent() || expired) return;
      cancelInviteRead();
      const read = new AbortController();
      inviteRead = read;
      const isLatest = () => isCurrent() && inviteRead === read;
      void gateway.getInvite(inviteAccountId, token, read.signal).then((invite) => {
        if (!isLatest()) return;
        if (invite) setInviteSnapshot({ accountId: inviteAccountId, token, invite });
        else expire(token);
      }).catch((error) => {
        if (!isLatest()) return;
        if (isAccountAccessDenied(error)) return denyAccess(scope, error);
        if (isRoomAccessDenied(error) && error.code === "etut_room_not_found") return expire(token);
        unavailable();
      }).finally(() => {
        if (inviteRead === read) inviteRead = null;
      });
    };
    inviteSync.current = {
      refresh: refreshInvite,
      expire,
      invalidate: () => {
        expired = false;
        cancelInviteRead();
      },
    };
    window.addEventListener("offline", unavailable);
    refreshInvite();
    return () => {
      active = false;
      window.removeEventListener("offline", unavailable);
      setInviteSnapshot(undefined);
      cancelInviteRead();
      inviteSync.current = null;
    };
  }, [accessDenied, accountSignal, denyAccess, roomAccountId, inviteToken]);

  const onRoomAccessLost = useCallback((roomId: string, error: RoomAccessDeniedError) => {
    const scope = currentScope.current;
    if (!scope || scope.sessionLifetime.signal !== accountSignal || scope.accountId !== roomAccountId || scope.denied) return;
    if (isAccountAccessDenied(error)) return denyAccess(scope, error);

    mutationVersion.current++;
    cancelDirectoryRead();
    setSnapshot((current) => {
      if (!current || current.accountId !== scope.accountId) return current;
      const { publicPage, privatePage, activeRoom } = current.directory;
      return {
        ...current,
        directory: {
          publicPage: { ...publicPage, rooms: publicPage.rooms.filter(room => room.id !== roomId) },
          privatePage: { ...privatePage, rooms: privatePage.rooms.filter(room => room.id !== roomId) },
          activeRoom: activeRoom?.id === roomId ? null : activeRoom,
        },
      };
    });
    setRoomAccessNotice({ accountId: scope.accountId, message: "Bu odaya erişimin sona erdi." });
    void refresh();
  }, [accountSignal, denyAccess, cancelDirectoryRead, refresh, roomAccountId]);

  const visibleSnapshot = !accessDenied && snapshot?.accountId === roomAccountId ? snapshot : undefined;
  const visibleError = currentError && (currentError.denied || currentError.history === history)
    ? currentError.message : undefined;
  const displayedHistory = visibleSnapshot?.history ?? firstPage;
  const displayedDirectory = visibleSnapshot?.directory ?? emptyDirectory;
  const pagePending = history !== displayedHistory && !visibleError;
  const currentInvite = !accessDenied && inviteSnapshot?.accountId === roomAccountId && inviteSnapshot?.token === inviteToken
    ? inviteSnapshot
    : undefined;

  const navigate = useCallback((scope: RoomScope, direction: "next" | "previous" | "first") => {
    const access = currentScope.current;
    if (historySuspended.current || !access || access.sessionLifetime.signal !== accountSignal || access.accountId !== roomAccountId || access.denied || pagePending) return;
    const previous = displayedHistory[scope];
    const page = scope === "public" ? displayedDirectory.publicPage : displayedDirectory.privatePage;
    if (direction === "next" && !page.nextCursor) return;
    if (direction !== "next" && previous.length <= 1) return;
    const pages = direction === "next" ? [...previous, page.nextCursor] : previous.slice(0, direction === "first" ? 1 : -1);
    const request = { accountId: roomAccountId, history: { ...displayedHistory, [scope]: pages } };
    requestedPage.current = request;
    setPageRequest(request);
    void refresh();
  }, [accountSignal, roomAccountId, pagePending, displayedHistory, displayedDirectory, refresh]);

  function pagination(scope: RoomScope, page: RoomPage) {
    return {
      number: displayedHistory[scope].length,
      loading: pagePending && history[scope] !== displayedHistory[scope],
      hasPrevious: displayedHistory[scope].length > 1,
      hasNext: Boolean(page.nextCursor),
      pending: pagePending,
      first: () => navigate(scope, "first"),
      previous: () => navigate(scope, "previous"),
      next: () => navigate(scope, "next"),
    };
  }

  function updateMembership(room: ConnectedRoom, activeRoom: ConnectedRoom | null) {
    if (!roomAccountId) return;
    cancelDirectoryRead();
    if (activeRoom) setRoomAccessNotice(undefined);
    setSnapshot((current) => {
      const ownedSnapshot = current?.accountId === roomAccountId ? current : undefined;
      const directory = ownedSnapshot?.directory ?? emptyDirectory;
      const key = room.visibility === "public" ? "publicPage" : "privatePage";
      const page = directory[key];
      return {
        accountId: roomAccountId,
        history: ownedSnapshot?.history ?? history,
        directory: {
          ...directory,
          activeRoom: activeRoom ?? (directory.activeRoom?.id === room.id ? null : directory.activeRoom),
          [key]: { ...page, rooms: page.rooms.map((entry) => entry.id === room.id ? room : entry) },
        },
      };
    });
    void refresh();
  }

  async function runMutation<T>(
    mutate: (gateway: RoomsGateway, accountId: string, signal: AbortSignal) => Promise<T>,
    apply: (result: T) => void,
    onSettled?: (denial?: RoomAccessDeniedError) => void,
  ) {
    const scope = currentScope.current;
    const version = mutationVersion.current;
    if (historySuspended.current || !scope || scope.sessionLifetime.signal !== accountSignal || scope.denied || scope.accountId !== roomAccountId) return;
    const signal = scope.sessionLifetime.signal;
    const isCurrent = () => !signal.aborted && currentScope.current === scope && version === mutationVersion.current;
    let denial: RoomAccessDeniedError | undefined;
    try {
      const result = await mutate(requireGateway(), scope.accountId, signal);
      if (isCurrent()) apply(result);
    } catch (error) {
      if (!isCurrent()) return;
      if (isAccountAccessDenied(error)) denyAccess(scope, error);
      else if (isRoomAccessDenied(error)) denial = error;
      throw error;
    } finally {
      if (onSettled && isCurrent()) onSettled(denial);
    }
  }

  function createRoom(input: RoomInput) {
    return runMutation((gateway, accountId, signal) => gateway.createRoom(accountId, input, signal), room => updateMembership(room, room));
  }

  function retryInvite() {
    if (!currentInvite?.retryable || !inviteSync.current) return;
    setInviteSnapshot(undefined);
    inviteSync.current.refresh();
  }

  function joinRoom(join: Parameters<RoomsGateway["joinRoom"]>[1], onJoined?: () => void) {
    const version = mutationVersion.current;
    const invite = inviteSync.current;
    return runMutation(async (gateway, accountId, signal) => {
      try {
        return await gateway.joinRoom(accountId, join, signal);
      } catch (error) {
        if (mutationVersion.current === version && join.inviteToken && isRoomAccessDenied(error) && error.code === "etut_room_not_found") {
          invite?.expire(join.inviteToken);
        }
        throw error;
      }
    }, room => {
      updateMembership(room, room);
      // A connectivity change can unmount the form while a successful join is in flight.
      if (invite === inviteSync.current) onJoined?.();
    });
  }

  function leaveRoom(room: ConnectedRoom) {
    return runMutation((gateway, accountId, signal) => gateway.leaveRoom(accountId, room.id, signal), () => {
      const occupiedSeats = room.occupiedSeats.filter((seat) => seat !== room.mySeat);
      updateMembership({ ...room, occupiedSeats, participants: occupiedSeats.length, mySeat: null }, null);
    });
  }

  async function rotateRoomInvite(room: ConnectedRoom) {
    const previousToken = room.inviteToken;
    if (!roomAccountId || room.visibility !== "private" || room.ownerId !== roomAccountId || !previousToken) {
      throw new Error("Davet bağlantısını yalnızca oda sahibi yenileyebilir.");
    }

    return runMutation(
      (gateway, accountId, signal) => gateway.rotateRoomInvite(accountId, room.id, previousToken, signal),
      (inviteToken) => {
        cancelDirectoryRead();
        setSnapshot((current) => {
          if (!current || current.accountId !== roomAccountId) return current;
          const { activeRoom, privatePage } = current.directory;
          // Realtime may already have delivered a later rotation from another tab.
          const replaceToken = (entry: ConnectedRoom) =>
            entry.id === room.id && entry.inviteToken === previousToken ? { ...entry, inviteToken } : entry;
          return {
            ...current,
            directory: {
              ...current.directory,
              activeRoom: activeRoom && replaceToken(activeRoom),
              privatePage: {
                ...privatePage,
                rooms: privatePage.rooms.map(replaceToken),
              },
            },
          };
        });
      },
      (denial) => {
        if (denial) onRoomAccessLost(room.id, denial);
        else void refresh();
      },
    );
  }

  async function signOut(room: ConnectedRoom | null) {
    const scope = currentScope.current;
    if (!scope || scope.sessionLifetime.signal !== accountSignal || scope.accountId !== accountId) return false;

    const signal = scope.sessionLifetime.signal;
    if (room) {
      try {
        await leaveRoom(room);
      } catch (error) {
        if (!signal.aborted && !isRoomAccessDenied(error)) throw error;
      }
    }
    if (signal.aborted) return false;

    try {
      const signedOut = await requireGateway().signOut(scope.accountId, signal);
      const current = currentScope.current;
      return signedOut && (current === null || current.sessionLifetime === scope.sessionLifetime);
    } catch (error) {
      if (signal.aborted) return false;
      throw error;
    }
  }

  return {
    configured,
    account,
    accountRevision,
    accountSignal,
    accountProfile,
    authError,
    accessDenied,
    signInRequired: currentError?.denied === true && currentError.code === "etut_auth_required",
    roomAccessNotice: roomAccessNotice?.accountId === roomAccountId ? roomAccessNotice?.message : undefined,
    rooms: [...displayedDirectory.publicPage.rooms, ...displayedDirectory.privatePage.rooms],
    activeRoom: displayedDirectory.activeRoom,
    pagination: {
      public: pagination("public", displayedDirectory.publicPage),
      private: pagination("private", displayedDirectory.privatePage),
    },
    ready: Boolean(visibleSnapshot),
    error: visibleError,
    invite: currentInvite,
    retryInvite,
    refresh,
    onRoomAccessLost,
    createRoom,
    joinRoom,
    leaveRoom,
    rotateRoomInvite,
    signOut,
  };
}

function requireGateway() {
  const gateway = getRoomsGateway();
  if (!gateway) throw new Error("Oda bağlantısı yapılandırılmamış.");
  return gateway;
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}
