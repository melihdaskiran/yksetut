"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccountProfile } from "../auth/use-account-profile";
import type { RoomInput } from "./model";
import { getRoomsGateway, isRoomsGatewayConfigured } from "./rooms-gateway";
import type { Account, ConnectedRoom, RoomCursor, RoomDirectory, RoomInvite, RoomPage, RoomsGateway } from "./rooms-gateway";

type RoomScope = "public" | "private";
type PageHistory = Record<RoomScope, readonly (RoomCursor | null)[]>;
type RoomRequest = { accountId: string; history: PageHistory };
type RoomSnapshot = RoomRequest & { directory: RoomDirectory };
type DirectoryError = RoomRequest & { message: string };
type InviteSnapshot = { accountId: string; token: string; invite: RoomInvite | null; error?: string };

const firstPage: PageHistory = { public: [null], private: [null] };
const emptyPage: RoomPage = { rooms: [], nextCursor: null };
const emptyDirectory: RoomDirectory = { publicPage: emptyPage, privatePage: emptyPage, activeRoom: null };

export function useRoomDirectory(inviteToken: string | null) {
  const configured = isRoomsGatewayConfigured();
  const [account, setAccount] = useState<Account | null>();
  const [authError, setAuthError] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot>();
  const [pageRequest, setPageRequest] = useState<RoomRequest>();
  const [directoryError, setDirectoryError] = useState<DirectoryError>();
  const [inviteSnapshot, setInviteSnapshot] = useState<InviteSnapshot>();
  const readVersion = useRef(0);
  const currentAccount = useRef<string | undefined>(undefined);
  // Realtime refreshes use the latest cursors without replacing the subscription.
  const requestedPage = useRef<RoomRequest | undefined>(undefined);
  const accountId = account?.id;
  const accountProfile = useAccountProfile(accountId);
  const roomAccountId = accountProfile.state.status === "ready" ? accountId : undefined;
  const history = pageRequest?.accountId === roomAccountId ? pageRequest?.history ?? firstPage : firstPage;
  const invalidateReads = useCallback(() => { readVersion.current++; }, []);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!gateway) return;

    let active = true;
    let authChanged = false;
    function showAccount(next: Account | null) {
      if (currentAccount.current !== next?.id) {
        currentAccount.current = next?.id;
        requestedPage.current = undefined;
        invalidateReads();
        setSnapshot(undefined);
        setPageRequest(undefined);
        setDirectoryError(undefined);
        setInviteSnapshot(undefined);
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
      unsubscribe();
    };
  }, [invalidateReads]);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!roomAccountId || currentAccount.current !== roomAccountId || !gateway) return;

    const request = requestedPage.current;
    const history = request?.accountId === roomAccountId ? request.history : firstPage;
    const version = ++readVersion.current;
    try {
      const directory = await gateway.listRoomDirectory({
        publicCursor: history.public.at(-1) ?? null,
        privateCursor: history.private.at(-1) ?? null,
      });
      if (version !== readVersion.current) return;
      setSnapshot({ accountId: roomAccountId, history, directory });
      setDirectoryError(undefined);
    } catch (error) {
      if (version === readVersion.current) {
        setDirectoryError({ accountId: roomAccountId, history, message: errorMessage(error, "Odalar yüklenemedi.") });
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
  const visibleError = directoryError?.accountId === roomAccountId && directoryError?.history === history
    ? directoryError?.message : undefined;
  const displayedHistory = visibleSnapshot?.history ?? firstPage;
  const displayedDirectory = visibleSnapshot?.directory ?? emptyDirectory;
  const pagePending = history !== displayedHistory && !visibleError;
  const currentInvite = inviteSnapshot?.accountId === roomAccountId && inviteSnapshot?.token === inviteToken
    ? inviteSnapshot
    : undefined;

  const navigate = useCallback((scope: RoomScope, direction: "next" | "previous") => {
    if (!roomAccountId || pagePending) return;
    const previous = displayedHistory[scope];
    const page = scope === "public" ? displayedDirectory.publicPage : displayedDirectory.privatePage;
    if (direction === "next" && !page.nextCursor) return;
    if (direction === "previous" && previous.length <= 1) return;
    const pages = direction === "previous" ? previous.slice(0, -1) : [...previous, page.nextCursor];
    const request = { accountId: roomAccountId, history: { ...displayedHistory, [scope]: pages } };
    requestedPage.current = request;
    setPageRequest(request);
    void refresh();
  }, [roomAccountId, pagePending, displayedHistory, displayedDirectory, refresh]);

  function pagination(scope: RoomScope, page: RoomPage) {
    return {
      hasPrevious: displayedHistory[scope].length > 1,
      hasNext: Boolean(page.nextCursor),
      pending: pagePending,
      previous: () => navigate(scope, "previous"),
      next: () => navigate(scope, "next"),
    };
  }

  function updateMembership(room: ConnectedRoom, activeRoom: ConnectedRoom | null) {
    if (!roomAccountId || currentAccount.current !== roomAccountId) return;
    invalidateReads();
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
          activeRoom,
          [key]: { ...page, rooms: page.rooms.map((entry) => entry.id === room.id ? room : entry) },
        },
      };
    });
    void refresh();
  }

  async function createRoom(input: RoomInput) {
    const room = await requireGateway().createRoom(input);
    updateMembership(room, room);
  }

  async function joinRoom(join: Parameters<RoomsGateway["joinRoom"]>[0]) {
    const room = await requireGateway().joinRoom(join);
    updateMembership(room, room);
  }

  async function leaveRoom(room: ConnectedRoom) {
    await requireGateway().leaveRoom(room.id);
    const occupiedSeats = room.occupiedSeats.filter((seat) => seat !== room.mySeat);
    updateMembership({ ...room, occupiedSeats, participants: occupiedSeats.length, mySeat: null }, null);
  }

  async function signOut() {
    await requireGateway().signOut();
  }

  return {
    configured,
    account,
    accountProfile,
    authError,
    rooms: [...displayedDirectory.publicPage.rooms, ...displayedDirectory.privatePage.rooms],
    activeRoom: displayedDirectory.activeRoom,
    pagination: {
      public: pagination("public", displayedDirectory.publicPage),
      private: pagination("private", displayedDirectory.privatePage),
    },
    ready: Boolean(visibleSnapshot),
    error: visibleError,
    invite: currentInvite,
    refresh,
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
