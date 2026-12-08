"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountProfile } from "../auth/use-account-profile";
import type { RoomInput } from "./model";
import { getRoomsGateway, isRoomsGatewayConfigured } from "./rooms-gateway";
import type { Account, ConnectedRoom, RoomInvite, RoomsGateway } from "./rooms-gateway";

type RoomSnapshot = { accountId: string; rooms: ConnectedRoom[] };
type DirectoryError = { accountId: string; message: string };
type InviteSnapshot = { accountId: string; token: string; invite: RoomInvite | null; error?: string };

export function useRoomDirectory(inviteToken: string | null) {
  const configured = isRoomsGatewayConfigured();
  const [account, setAccount] = useState<Account | null>();
  const [authError, setAuthError] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot>();
  const [directoryError, setDirectoryError] = useState<DirectoryError>();
  const [inviteSnapshot, setInviteSnapshot] = useState<InviteSnapshot>();
  const readVersion = useRef(0);
  const currentSession = useRef<{ id: string } | null>(null);
  const accountId = account?.id;
  const accountProfile = useAccountProfile(accountId);
  const roomAccountId = accountProfile.state.status === "ready" ? accountId : undefined;
  const invalidateReads = useCallback(() => { readVersion.current++; }, []);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;

    let active = true;
    let authChanged = false;
    function showAccount(next: Account | null) {
      if (next?.id !== currentSession.current?.id) currentSession.current = next ? { id: next.id } : null;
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
      currentSession.current = null;
      unsubscribe();
    };
  }, []);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!roomAccountId || !gateway) return;

    const version = ++readVersion.current;
    try {
      const rooms = await gateway.listRooms();
      if (version !== readVersion.current) return;
      setSnapshot({ accountId: roomAccountId, rooms });
      setDirectoryError(undefined);
    } catch (error) {
      if (version === readVersion.current) {
        setDirectoryError({ accountId: roomAccountId, message: errorMessage(error, "Odalar yüklenemedi.") });
      }
    }
  }, [roomAccountId]);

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
    if (!inviteToken || !roomAccountId || !gateway) return;

    let active = true;
    void gateway.getInvite(inviteToken).then((invite) => {
      if (active) setInviteSnapshot({ accountId: roomAccountId, token: inviteToken, invite });
    }).catch((error) => {
      if (active) {
        setInviteSnapshot({
          accountId: roomAccountId,
          token: inviteToken,
          invite: null,
          error: errorMessage(error, "Davet yüklenemedi."),
        });
      }
    });
    return () => { active = false; };
  }, [roomAccountId, inviteToken]);

  const visibleSnapshot = snapshot?.accountId === roomAccountId ? snapshot : undefined;
  const visibleError = directoryError?.accountId === roomAccountId ? directoryError?.message : undefined;
  const currentInvite = inviteSnapshot?.accountId === roomAccountId && inviteSnapshot?.token === inviteToken
    ? inviteSnapshot
    : undefined;

  function showRoom(room: ConnectedRoom) {
    if (!accountId) return;
    invalidateReads();
    setSnapshot((current) => {
      const existingRooms = current?.accountId === accountId ? current.rooms : [];
      const rooms = existingRooms.some(({ id }) => id === room.id)
        ? existingRooms.map((entry) => entry.id === room.id ? room : entry)
        : [room, ...existingRooms];
      return { accountId, rooms };
    });
    void refresh();
  }

  async function createRoom(input: RoomInput) {
    showRoom(await requireGateway().createRoom(input));
  }

  async function joinRoom(join: Parameters<RoomsGateway["joinRoom"]>[0]) {
    showRoom(await requireGateway().joinRoom(join));
  }

  async function leaveRoom(room: ConnectedRoom) {
    await requireGateway().leaveRoom(room.id);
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
  }

  async function rotateRoomInvite(room: ConnectedRoom) {
    const session = currentSession.current;
    if (!session || session.id !== room.ownerId || !room.inviteToken) {
      throw new Error("Davet bağlantısını yalnızca oda sahibi yenileyebilir.");
    }

    try {
      const inviteToken = await requireGateway().rotateRoomInvite(room.id, room.inviteToken);
      if (currentSession.current !== session) return;

      invalidateReads();
      setSnapshot((current) => current?.accountId === session.id ? {
        ...current,
        rooms: current.rooms.map((entry) => entry.id === room.id ? { ...entry, inviteToken } : entry),
      } : current);
    } finally {
      if (currentSession.current === session) void refresh();
    }
  }

  async function signOut() {
    await requireGateway().signOut();
  }

  return {
    configured,
    account,
    accountProfile,
    authError,
    rooms: visibleSnapshot?.rooms ?? [],
    ready: Boolean(visibleSnapshot),
    error: visibleError,
    invite: currentInvite,
    refresh,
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
