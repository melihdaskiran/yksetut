"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountProfile } from "../auth/use-account-profile";
import { isAccountAccessDenied } from "./access-error";
import type { RoomAccessDeniedError } from "./access-error";
import type { RoomInput } from "./model";
import { getRoomsGateway, isRoomsGatewayConfigured } from "./rooms-gateway";
import type { Account, ConnectedRoom, RoomInvite, RoomsGateway } from "./rooms-gateway";

type RoomSnapshot = { accountId: string; rooms: ConnectedRoom[] };
type ScopedMessage = { accountId: string; message: string };
type DirectoryError = ScopedMessage & { denied: boolean };
type InviteSnapshot = { accountId: string; token: string; invite: RoomInvite | null; error?: string };
type AccessScope = { accountId: string; denied: boolean };

export function useRoomDirectory(inviteToken: string | null) {
  const configured = isRoomsGatewayConfigured();
  const [account, setAccount] = useState<Account | null>();
  const [authError, setAuthError] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot>();
  const [directoryError, setDirectoryError] = useState<DirectoryError>();
  const [roomAccessNotice, setRoomAccessNotice] = useState<ScopedMessage>();
  const [inviteSnapshot, setInviteSnapshot] = useState<InviteSnapshot>();
  const readVersion = useRef(0);
  const mutationVersion = useRef(0);
  const currentScope = useRef<AccessScope | null>(null);
  const accountId = account?.id;
  const accountProfile = useAccountProfile(accountId);
  const roomAccountId = accountProfile.state.status === "ready" ? accountId : undefined;
  const currentError = directoryError?.accountId === roomAccountId ? directoryError : undefined;
  const accessDenied = currentError?.denied === true;
  const invalidateReads = useCallback(() => { readVersion.current++; }, []);
  const denyAccess = useCallback((scope: AccessScope, error: RoomAccessDeniedError) => {
    if (currentScope.current !== scope) return;
    if (!scope.denied) {
      currentScope.current = { ...scope, denied: true };
      invalidateReads();
      setSnapshot(undefined);
      setInviteSnapshot(undefined);
      setRoomAccessNotice(undefined);
    }
    setDirectoryError({ accountId: scope.accountId, message: error.message, denied: true });
  }, [invalidateReads]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;

    let active = true;
    let authChanged = false;
    function showAccount(next: Account | null) {
      if (currentScope.current?.accountId !== next?.id) {
        currentScope.current = next ? { accountId: next.id, denied: false } : null;
        invalidateReads();
        setSnapshot(undefined);
        setInviteSnapshot(undefined);
        setDirectoryError(undefined);
        setRoomAccessNotice(undefined);
      }
      setAccount(next);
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
      currentScope.current = null;
      unsubscribe();
    };
  }, [invalidateReads]);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    const scope = currentScope.current;
    if (!scope || scope.accountId !== roomAccountId || !gateway) return;

    const version = ++readVersion.current;
    const isLatest = () => currentScope.current === scope && version === readVersion.current;
    try {
      const rooms = await gateway.listRooms();
      if (!isLatest()) return;
      if (scope.denied) {
        currentScope.current = { ...scope, denied: false };
      }
      setSnapshot({ accountId: roomAccountId, rooms });
      setDirectoryError(undefined);
    } catch (error) {
      if (!isLatest()) return;
      if (isAccountAccessDenied(error)) {
        denyAccess(scope, error);
      } else if (!scope.denied) {
        setDirectoryError({ accountId: roomAccountId, message: errorMessage(error, "Odalar yüklenemedi."), denied: false });
      }
    }
  }, [denyAccess, roomAccountId]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!roomAccountId || !gateway) return;

    const invalidate = () => { void refresh(); };
    invalidate();
    const unsubscribe = gateway.subscribeRooms(invalidate);
    const poll = window.setInterval(invalidate, 30_000);
    window.addEventListener("focus", invalidate);
    return () => {
      invalidateReads();
      unsubscribe();
      window.clearInterval(poll);
      window.removeEventListener("focus", invalidate);
    };
  }, [roomAccountId, invalidateReads, refresh]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    const scope = currentScope.current;
    if (!inviteToken || !scope || scope.accountId !== roomAccountId || accessDenied || !gateway) return;

    let active = true;
    void gateway.getInvite(inviteToken).then((invite) => {
      if (active && currentScope.current === scope) setInviteSnapshot({ accountId: roomAccountId, token: inviteToken, invite });
    }).catch((error) => {
      if (!active || currentScope.current !== scope) return;
      if (isAccountAccessDenied(error)) return denyAccess(scope, error);
      setInviteSnapshot({
        accountId: roomAccountId,
        token: inviteToken,
        invite: null,
        error: errorMessage(error, "Davet yüklenemedi."),
      });
    });
    return () => { active = false; };
  }, [accessDenied, denyAccess, roomAccountId, inviteToken]);

  const onRoomAccessLost = useCallback((roomId: string, error: RoomAccessDeniedError) => {
    const scope = currentScope.current;
    if (!scope || scope.accountId !== roomAccountId || scope.denied) return;
    if (isAccountAccessDenied(error)) return denyAccess(scope, error);

    mutationVersion.current++;
    invalidateReads();
    setSnapshot(current => current ? {
      ...current,
      rooms: current.rooms.filter(room => room.id !== roomId),
    } : current);
    setRoomAccessNotice({ accountId: scope.accountId, message: "Bu odaya erişimin sona erdi." });
    void refresh();
  }, [denyAccess, invalidateReads, refresh, roomAccountId]);

  const visibleSnapshot = !accessDenied && snapshot?.accountId === roomAccountId ? snapshot : undefined;
  const currentInvite = !accessDenied && inviteSnapshot?.accountId === roomAccountId && inviteSnapshot?.token === inviteToken
    ? inviteSnapshot
    : undefined;

  function showRoom(room: ConnectedRoom) {
    if (!accountId) return;
    invalidateReads();
    setRoomAccessNotice(undefined);
    setSnapshot((current) => {
      const existingRooms = current?.accountId === accountId ? current.rooms : [];
      const rooms = existingRooms.some(({ id }) => id === room.id)
        ? existingRooms.map((entry) => entry.id === room.id ? room : entry)
        : [room, ...existingRooms];
      return { accountId, rooms };
    });
    void refresh();
  }

  async function runMutation<T>(mutate: (gateway: RoomsGateway) => Promise<T>, apply: (result: T) => void) {
    const scope = currentScope.current;
    const version = mutationVersion.current;
    if (!scope || scope.denied || scope.accountId !== roomAccountId) return;
    const isCurrent = () => currentScope.current === scope && version === mutationVersion.current;
    try {
      const result = await mutate(requireGateway());
      if (isCurrent()) apply(result);
    } catch (error) {
      if (!isCurrent()) return;
      if (isAccountAccessDenied(error)) denyAccess(scope, error);
      throw error;
    }
  }

  function createRoom(input: RoomInput) {
    return runMutation(gateway => gateway.createRoom(input), showRoom);
  }

  function joinRoom(join: Parameters<RoomsGateway["joinRoom"]>[0]) {
    return runMutation(gateway => gateway.joinRoom(join), showRoom);
  }

  function leaveRoom(room: ConnectedRoom) {
    return runMutation(gateway => gateway.leaveRoom(room.id), () => {
      invalidateReads();
      setSnapshot((current) => {
        if (!current || current.accountId !== accountId) return current;
        return {
          ...current,
          rooms: current.rooms.flatMap((entry) => {
            if (entry.id !== room.id) return [entry];
            if (entry.visibility === "private" && entry.ownerId !== accountId) return [];
            const occupiedSeats = entry.occupiedSeats.filter((seat) => seat !== entry.mySeat);
            return [{ ...entry, occupiedSeats, participants: occupiedSeats.length, mySeat: null }];
          }),
        };
      });
      void refresh();
    });
  }

  async function signOut() {
    await requireGateway().signOut();
  }

  return {
    configured,
    account,
    accountProfile,
    authError,
    accessDenied,
    roomAccessNotice: roomAccessNotice?.accountId === roomAccountId ? roomAccessNotice?.message : undefined,
    rooms: visibleSnapshot?.rooms ?? [],
    ready: Boolean(visibleSnapshot),
    error: currentError?.message,
    invite: currentInvite,
    refresh,
    onRoomAccessLost,
    createRoom,
    joinRoom,
    leaveRoom,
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
