"use client";

import {
  Armchair,
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  CircleAlert,
  Clock3,
  Coffee,
  Compass,
  Layers3,
  List,
  LockKeyhole,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  SwatchBook,
  Trophy,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { themes, themeStyle, useEtutTheme, writeTheme } from "../theme";
import type { Theme } from "../theme";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

import { accountPath, readInvite } from "../auth/auth-navigation";
import { ProfileCompletion } from "../auth/profile-completion";
import { SeatUnavailableError } from "./access-error";
import { InviteLink } from "./invite-link";
import { InviteDialog } from "./invite-dialog";
import { initialRooms, isSeatTaken, openSeatsFor } from "./model";
import type { Room, RoomInput } from "./model";
import type { ConnectedRoom } from "./rooms-contract";
import { CreateRoomForm } from "./room-form";
import { ProgressView } from "./progress-view";
import { SeatTicket } from "./seat-ticket";
import { StudyRoom } from "./study-room";
import { errorMessage, useRoomDirectory } from "./use-room-directory";

import "./etut-app.css";

const phaseLabels: Record<Room["status"], string> = {
  waiting: "Başlamak üzere",
  focus: "Çalışıyor",
  break: "Molada",
};

type SeatSelection = { roomId: string; seat: number | null };
type RoomPageNavigation = ReturnType<typeof useRoomDirectory>["pagination"]["public"];
type RoomAction = { revision: number } & (
  | { status: "pending" }
  | { status: "conflict"; room: Room }
  | { status: "error"; message: string }
);
const narrowViewport = "(max-width: 680px)";
const inviteChange = "etut-invite-change";
function subscribeToViewport(listener: () => void) {
  const media = window.matchMedia(narrowViewport);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function getSeat(room: Room): number | null {
  return openSeatsFor(room)[0] ?? null;
}

function readInviteToken() {
  return readInvite(window.location.search);
}

function subscribeToInvite(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(inviteChange, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(inviteChange, listener);
  };
}

function clearInvite(expectedToken?: string) {
  const url = new URL(window.location.href);
  if (expectedToken !== undefined && readInvite(url.search) !== expectedToken) return;
  url.searchParams.delete("davet");
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new Event(inviteChange));
}

function getDeskLabel(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : `M${index + 1}`;
}

function emptyMessage(accountPending: boolean, connected: boolean, hasAccount: boolean, directoryReady: boolean) {
  if (accountPending) return "Oturum yükleniyor…";
  if (connected && !hasAccount) return "Ortak odaları görmek ve davetlere katılmak için giriş yap.";
  if (connected && !directoryReady) return "Odalar yükleniyor…";
  return "Henüz herkese açık oda yok. İlk çalışma odasını oluşturabilirsin.";
}

function DirectoryFailure({ message, retry }: { message: string; retry: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);

  async function retryLoad() {
    setRetrying(true);
    try {
      await retry();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="etut-directory-error" role="alert">
      <CircleAlert aria-hidden="true" size={22} />
      <p>{message}</p>
      <Button type="button" variant="outline" disabled={retrying} onClick={retryLoad}>
        <RefreshCw aria-hidden="true" size={16} />
        {retrying ? "Yeniden deneniyor…" : "Tekrar dene"}
      </Button>
    </div>
  );
}

function RoomPagination({ label, navigation }: { label: string; navigation: RoomPageNavigation }) {
  const { hasPrevious, hasNext, pending, loading, number, first, previous, next } = navigation;

  return (
    <nav className="etut-room-pagination" aria-label={label}>
      <span className="etut-room-pagination-status" aria-live="polite" aria-atomic="true">
        {loading ? "Yükleniyor…" : <>Sayfa <strong>{number}</strong></>}
      </span>
      {number > 2 && (
        <Button type="button" size="icon" variant="ghost" aria-label="İlk sayfa" title="İlk sayfa" disabled={pending} onClick={first}>
          <ChevronsLeft aria-hidden="true" />
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" aria-label="Önceki sayfa" disabled={pending || !hasPrevious} onClick={previous}>
        <ChevronLeft aria-hidden="true" /><span>Önceki</span>
      </Button>
      <Button type="button" size="sm" variant="outline" aria-label="Sonraki sayfa" disabled={pending || !hasNext} onClick={next}>
        <span>Sonraki</span><ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}

export default function EtutApp() {
  const [demoRooms, setDemoRooms] = useState<Room[]>(() => initialRooms.filter((room) => room.visibility === "public"));
  const [selection, setSelection] = useState<(SeatSelection & { revision: number }) | null>(null);
  const [session, setSession] = useState<SeatSelection | null>(null);
  const [createAccountRevision, setCreateAccountRevision] = useState<number | null>(null);
  const [progressAccountRevision, setProgressAccountRevision] = useState<number | null>(null);
  const [roomAction, setRoomAction] = useState<RoomAction | null>(null);
  const operation = useRef<RoomAction | null>(null);
  const [showThemes, setShowThemes] = useState(false);
  const [hideFullRevision, setHideFullRevision] = useState<number | null>(null);
  const [manualView, setManualView] = useState<"map" | "list" | null>(null);
  const nextRoomIndex = useRef(1);
  const theme = useEtutTheme();
  const isCompact = useSyncExternalStore(subscribeToViewport, () => window.matchMedia(narrowViewport).matches, () => false);
  const inviteToken = useSyncExternalStore(subscribeToInvite, readInviteToken, () => null);
  const directory = useRoomDirectory(inviteToken);
  const visibleRoomAction = roomAction?.revision === directory.accountRevision ? roomAction : null;
  const pending = visibleRoomAction?.status === "pending";
  const actionError = visibleRoomAction?.status === "error" ? visibleRoomAction.message : undefined;
  const invite = directory.invite?.invite;
  const { accountProfile } = directory;
  const profileState = accountProfile.state;
  const profileBlocked = Boolean(directory.account && profileState.status !== "ready");
  const salonAvailable = !profileBlocked && !directory.accessDenied;

  useEffect(() => {
    if (!showThemes) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowThemes(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showThemes]);

  const view = manualView ?? (isCompact ? "list" : "map");
  const rooms: (Room | ConnectedRoom)[] = directory.configured ? directory.rooms : demoRooms;
  const publicRooms = rooms.filter((room) => room.visibility === "public");
  const privateRooms = rooms.filter((room) => room.visibility === "private");
  const { public: publicNavigation, private: privateNavigation } = directory.pagination;
  const publicPages = directory.configured && (publicNavigation.hasPrevious || publicNavigation.hasNext);
  const privatePages = directory.configured && (privateNavigation.hasPrevious || privateNavigation.hasNext);
  const openSeats = publicRooms.reduce((total, room) => total + room.capacity - room.participants, 0);
  const hideFull = hideFullRevision === directory.accountRevision;
  // Filtering must not change desk letters or the ticket for a selected chair.
  const desks = publicRooms.map((room, index) => ({ room, label: getDeskLabel(index) }))
    .filter(({ room }) => !hideFull || room.participants < room.capacity);
  const choice = selection?.revision === directory.accountRevision ? selection : null;
  const selectedRoom = publicRooms.find((room) => room.id === choice?.roomId)
    ?? publicRooms.find((room) => room.participants < room.capacity)
    ?? (hideFull ? undefined : publicRooms[0]);
  // A rejected snapshot cannot authorize another join until the directory refreshes.
  const stale = visibleRoomAction?.status === "conflict" && visibleRoomAction.room === selectedRoom;
  const available = selectedRoom && !stale ? openSeatsFor(selectedRoom) : [];
  const requestedSeat = choice && choice.roomId === selectedRoom?.id ? choice.seat : null;
  const selectedSeat = requestedSeat === null
    ? available[0] ?? null
    : available.includes(requestedSeat) ? requestedSeat : null;
  const activeRoom = directory.activeRoom;
  const joinedRoom = directory.configured ? activeRoom : demoRooms.find((room) => room.id === session?.roomId);
  const joinedSeat = directory.configured ? activeRoom?.mySeat : session?.seat;
  const selectedDesk = publicRooms.findIndex((room) => room.id === selectedRoom?.id);
  const joinedDesk = publicRooms.findIndex((room) => room.id === joinedRoom?.id);
  const accessPending = directory.configured && directory.account === undefined;
  const hasRoomData = !directory.configured || directory.ready;
  const directoryFailure = directory.error && !directory.accessDenied
    ? <DirectoryFailure key={directory.accountRevision} message={directory.error} retry={directory.refresh} />
    : null;
  const initialFailure = !hasRoomData && directoryFailure;
  const directoryEmptyMessage = publicPages
    ? "Bu sayfada açık oda yok."
    : emptyMessage(accessPending, directory.configured, Boolean(directory.account), directory.ready);
  const publicEmptyMessage = publicRooms.length === 0 ? directoryEmptyMessage
    : publicPages ? "Bu sayfada boş sandalye yok." : "Tüm masalar dolu.";
  const visibleProgressAccount = salonAvailable && progressAccountRevision === directory.accountRevision && !joinedRoom
    ? directory.account?.id : undefined;
  const canCreate = salonAvailable && !joinedRoom && !visibleProgressAccount && (!directory.configured || Boolean(directory.account));

  function filterFullRooms(checked: boolean) {
    if (checked && selectedRoom && selectedRoom.participants === selectedRoom.capacity) {
      setSelection(null);
    }
    setHideFullRevision(checked ? directory.accountRevision : null);
  }

  function selectTheme(choice: Theme) {
    writeTheme(choice);
    setShowThemes(false);
  }

  function selectRoom(room: Room, seat = getSeat(room)) {
    setSelection({ revision: directory.accountRevision, roomId: room.id, seat });
  }

  function createRoom(input: RoomInput) {
    const { name, subject, capacity, visibility, workMinutes, breakMinutes } = input;
    const room: Room = {
      id: `local-${nextRoomIndex.current++}`,
      name,
      subject,
      capacity,
      visibility,
      workMinutes,
      breakMinutes,
      participants: 0,
      status: "waiting",
    };
    setDemoRooms((current) => [...current, room]);
    const next = { roomId: room.id, seat: 1 };
    if (room.visibility === "public") selectRoom(room, next.seat);
    setSession(next);
  }

  async function runRoomAction(action: () => Promise<void>, attempt?: { room: Room; seat: number }) {
    const revision = directory.accountRevision;
    if (operation.current?.revision === revision) return;
    const current = { revision, status: "pending" } as const;
    operation.current = current;
    setRoomAction(current);
    try {
      await action();
    } catch (error) {
      if (operation.current !== current) return;
      if (attempt && error instanceof SeatUnavailableError) {
        const { room, seat } = attempt;
        // Pin even an automatic suggestion, unless the student has since chosen another seat.
        setSelection(previous => previous === selection ? { revision, roomId: room.id, seat } : previous);
        setRoomAction({ revision, status: "conflict", room });
      } else {
        setRoomAction({ revision, status: "error", message: errorMessage(error, "İşlem tamamlanamadı.") });
      }
      void directory.refresh();
    } finally {
      if (operation.current === current) {
        operation.current = null;
        setRoomAction(previous => previous === current ? null : previous);
      }
    }
  }

  function closeCreate() {
    setCreateAccountRevision(revision => revision === directory.accountRevision ? null : revision);
  }

  async function submitRoom(input: RoomInput) {
    if (directory.configured) await directory.createRoom(input);
    else createRoom(input);
    closeCreate();
  }

  function enterRoom(room: Room, seat: number | null) {
    if (seat === null || !openSeatsFor(room).includes(seat)) return;
    if (directory.configured) {
      const attempt = room.visibility === "public" ? { room, seat } : undefined;
      void runRoomAction(() => directory.joinRoom({ roomId: room.id, seat }), attempt);
    } else {
      setSession({ roomId: room.id, seat });
    }
  }

  function leaveRoom() {
    if (activeRoom) void runRoomAction(() => directory.leaveRoom(activeRoom));
    else setSession(null);
  }

  function signOut() {
    void runRoomAction(async () => {
      if (!await directory.signOut(activeRoom)) return;
      setProgressAccountRevision(revision => revision === directory.accountRevision ? null : revision);
      if (inviteToken) clearInvite(inviteToken);
    });
  }

  return (
    <div className="etut-shell" style={themeStyle(theme)}>
      <header className="etut-topbar">
        <div className="etut-top-inner">
          <Link className="etut-brand" href="/" aria-label="ETÜT ana sayfa">
            <span className="etut-brand-mark" aria-hidden="true"><Layers3 size={20} /></span>
            <span>ETÜT<span className="etut-brand-period">.</span></span>
          </Link>
          <p className="etut-top-caption">YKS çalışma alanı</p>
          <div className="etut-top-actions">
            <div className="etut-theme">
              <Button
                type="button"
                className="etut-theme-trigger"
                variant="outline"
                title="Tema"
                aria-expanded={showThemes}
                aria-controls="etut-themes"
                onClick={() => setShowThemes(!showThemes)}
              >
                <SwatchBook size={16} aria-hidden="true" />
                <span>Tema</span>
              </Button>
              {showThemes && (
                <div id="etut-themes" className="etut-theme-picker" aria-label="Renk paleti">
                  {themes.map((choice) => (
                    <button key={choice.id} type="button" aria-pressed={theme.id === choice.id} onClick={() => selectTheme(choice)}>
                      <span className="etut-theme-sample" aria-hidden="true" style={{ background: choice.background, color: choice.accent }}>Aa</span>
                      {choice.label}
                      {theme.id === choice.id && <Check className="etut-theme-check" size={15} aria-hidden="true" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {directory.configured && !accessPending && !directory.account && (
              <Button asChild variant="outline" className="etut-theme-trigger">
                <Link href={accountPath("/giris", inviteToken)}>Giriş yap</Link>
              </Button>
            )}
            {directory.account && (
              <Button type="button" variant="ghost" className="etut-theme-trigger" title="Çıkış yap" disabled={pending} onClick={signOut}>
                <LogOut size={16} aria-hidden="true" /><span>Çıkış yap</span>
              </Button>
            )}
            {accountProfile.isAdmin && salonAvailable && (
              <Button asChild variant="outline" className="etut-theme-trigger">
                <Link href="/yonetim" title="Yönetim"><Shield size={16} aria-hidden="true" /><span>Yönetim</span></Link>
              </Button>
            )}
            {directory.account && salonAvailable && !joinedRoom && !visibleProgressAccount && (
              <Button type="button" variant="outline" className="etut-theme-trigger" title="İlerleme" onClick={() => setProgressAccountRevision(directory.accountRevision)}>
                <Trophy size={16} aria-hidden="true" /><span>İlerleme</span>
              </Button>
            )}
            {canCreate && (
              <Button type="button" className="etut-create-button" title="Oda kur" onClick={() => setCreateAccountRevision(directory.accountRevision)}>
                <Plus size={17} aria-hidden="true" /><span>Oda kur</span>
              </Button>
            )}
          </div>
        </div>
      </header>

      {(actionError || directory.authError) && (
        <div className="etut-notice" role="alert">{actionError || directory.authError}</div>
      )}
      {hasRoomData && directoryFailure}
      {directory.roomAccessNotice && !joinedRoom && !visibleProgressAccount && (
        <p className="etut-notice" role="status">{directory.roomAccessNotice}</p>
      )}
      {inviteToken && !directory.configured && (
        <div className="etut-notice" role="status">Bu daveti açmak için Supabase bağlantısı gerekli.</div>
      )}
      {salonAvailable && inviteToken && directory.account && !directory.invite && (
        <div className="etut-notice etut-invite-notice" role="status">
          <span>Davet yükleniyor…</span>
          <button type="button" onClick={() => clearInvite(inviteToken)}>Kapat</button>
        </div>
      )}
      {salonAvailable && directory.invite && !directory.invite.invite && (
        <div className="etut-notice etut-invite-notice" role="alert">
          {directory.invite.retryable ? (
            <>
              <span>Davet doğrulanamadı. Bağlantını kontrol et.</span>
              <button type="button" onClick={directory.retryInvite}>Daveti tekrar dene</button>
            </>
          ) : "Bu davet bağlantısı geçersiz."}
          <button type="button" onClick={() => clearInvite(inviteToken ?? undefined)}>Kapat</button>
        </div>
      )}
      {directory.accessDenied ? (
        <main className="etut-main" aria-label="Salon erişimi">
          <div className="etut-notice" role="alert">
            {directory.error}
            {directory.signInRequired ? (
              <Button asChild variant="outline">
                <Link href={accountPath("/giris", inviteToken)}>Giriş yap</Link>
              </Button>
            ) : (
              <button type="button" onClick={() => {
                void accountProfile.refresh();
                void directory.refresh();
              }}>Tekrar dene</button>
            )}
          </div>
        </main>
      ) : profileBlocked ? (
        profileState.status === "missing" ? (
          <ProfileCompletion key={directory.accountRevision} onComplete={accountProfile.complete} />
        ) : (
          <main className="etut-main">
            {profileState.status === "error" ? (
              <div className="etut-notice" role="alert">
                {profileState.message}
                <button type="button" onClick={() => { void accountProfile.refresh(); }}>Tekrar dene</button>
              </div>
            ) : <p role="status">Profil yükleniyor…</p>}
          </main>
        )
      ) : joinedRoom ? (
        <>
          {!directory.error && directory.account && activeRoom?.visibility === "private" &&
            activeRoom.ownerId === directory.account.id && activeRoom.inviteToken && (
            <InviteLink
              key={`invite:${directory.accountRevision}:${activeRoom.id}`}
              token={activeRoom.inviteToken}
              onRotate={() => directory.rotateRoomInvite(activeRoom)}
            />
          )}
          <StudyRoom
            key={directory.account ? `${directory.accountRevision}:${joinedRoom.id}` : joinedRoom.id}
            room={joinedRoom}
            onLeave={leaveRoom}
            onAccessLost={directory.onRoomAccessLost}
            leavePending={pending}
            shared={activeRoom && directory.account && directory.accountSignal ? {
              accountId: directory.account.id,
              canStart: activeRoom.ownerId === directory.account.id,
              accountSignal: directory.accountSignal,
            } : undefined}
            ownSeat={joinedSeat ?? 1}
            username={profileState.status === "ready" ? profileState.profile.username : undefined}
            seatLabel={joinedDesk >= 0 && joinedSeat ? `${getDeskLabel(joinedDesk)}${joinedSeat}` : undefined}
          />
        </>
      ) : visibleProgressAccount && directory.accountSignal ? (
        <ProgressView
          key={directory.accountRevision}
          accountId={visibleProgressAccount}
          sessionSignal={directory.accountSignal}
          onClose={() => setProgressAccountRevision(null)}
        />
      ) : (
        <main className="etut-main">
          <header className="etut-heading">
            <h1>Etüt salonu<span aria-hidden="true">.</span></h1>
            {hasRoomData && (
              <div className="etut-overview">
                {publicPages && <span className="etut-overview-scope">Bu sayfada</span>}
                <span className="etut-overview-metric"><span className="etut-status-dot" aria-hidden="true" /> <strong>{publicRooms.length}</strong> açık oda</span>
                <span className="etut-overview-metric"><Armchair size={15} aria-hidden="true" /> <strong>{openSeats}</strong> boş sandalye</span>
              </div>
            )}
          </header>

          <section className="etut-workspace" aria-label="Etüt odalarını bul">
            <Card className="etut-map-section">
              <div className="etut-map-header">
                <h2><Compass size={17} aria-hidden="true" /> Salon planı</h2>
                {publicRooms.length > 0 && (
                  <label className="etut-availability">
                    <input type="checkbox" checked={hideFull} onChange={event => filterFullRooms(event.currentTarget.checked)} />
                    Dolu odaları gizle
                  </label>
                )}
                <div className="etut-view-tabs" aria-label="Görünüm" role="group">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setManualView("map")} aria-pressed={view === "map"}><Layers3 size={15} aria-hidden="true" /> Plan</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setManualView("list")} aria-pressed={view === "list"}><List size={15} aria-hidden="true" /> Liste</Button>
                </div>
              </div>
              {initialFailure}
              {publicPages && <RoomPagination label="Açık oda sayfaları" navigation={publicNavigation} />}
              {!initialFailure && view === "map" && (
                <div className="etut-plan" key={`${publicNavigation.number}:${hideFull}`}>
                  <div className="etut-plan-meta" aria-hidden="true">
                    <span>ANA SALON</span>
                    <Compass size={20} />
                  </div>
                  <div className="etut-floor">
                    <div className="etut-shelves" aria-hidden="true"><i /><i /></div>
                    <div className="etut-aisle" aria-hidden="true"><span /></div>
                    {desks.length === 0 && (
                      <p className="etut-empty" role="status">
                        {publicEmptyMessage}
                      </p>
                    )}
                    {desks.map(({ room, label }) => (
                      <Desk
                        key={room.id}
                        room={room}
                        label={label}
                        selected={selectedRoom?.id === room.id}
                        seat={selectedRoom?.id === room.id ? selectedSeat : null}
                        onSelect={selectRoom}
                      />
                    ))}
                    <div className="etut-floor-entrance" aria-hidden="true"><ArrowDownToLine size={14} /> GİRİŞ</div>
                  </div>
                </div>
              )}
              {!initialFailure && view === "list" && (
                <div className="etut-room-list" key={`${publicNavigation.number}:${hideFull}`}>
                  {desks.length === 0 && (
                    <p className="etut-empty" role="status">
                      {publicEmptyMessage}
                    </p>
                  )}
                  {desks.map(({ room, label }) => (
                    <button
                      key={room.id}
                      type="button"
                      className="etut-room-row"
                      aria-pressed={selectedRoom?.id === room.id}
                      onClick={() => selectRoom(room)}
                    >
                      <span className="etut-room-row-label">{label}</span>
                      <span className="etut-room-row-name"><strong>{room.name}</strong><small>{room.subject} · {phaseLabels[room.status]}</small></span>
                      <span className="etut-room-row-time">
                        <Clock3 size={14} aria-hidden="true" />
                        <span className="sr-only">Çalışma</span>{room.workMinutes} dk
                        <Coffee size={14} aria-hidden="true" />
                        <span className="sr-only">Mola</span>{room.breakMinutes} dk
                      </span>
                      <span className="etut-room-row-capacity">
                        {room.participants === room.capacity ? "Dolu" : `${room.capacity - room.participants} boş`}
                        <span aria-hidden="true">
                          <i style={{ width: `${(room.capacity - room.participants) * 100 / room.capacity}%` }} />
                        </span>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              {!initialFailure && (view === "map" || !directory.configured) && <div className="etut-map-footer">
                {view === "map" ? (
                  <div className="etut-legend" aria-label="Sandalye durumları">
                    <span><i className="etut-key-empty" aria-hidden="true" /> Boş</span>
                    <span><i className="etut-key-taken" aria-hidden="true" /> Dolu</span>
                    <span><i className="etut-key-selected" aria-hidden="true" /> Seçili</span>
                  </div>
                ) : <span />}
                <span className="etut-sample-note">{directory.configured ? "Ortak odalar" : "Prototip · Örnek odalar"}</span>
              </div>}
            </Card>

            {selectedRoom && <aside className="etut-selection" aria-label="Seçilen oda">
              <RoomDetails
                key={directory.accountRevision}
                room={selectedRoom}
                deskLabel={selectedDesk >= 0 ? getDeskLabel(selectedDesk) : null}
                seat={selectedSeat}
                available={available}
                unavailableSeat={selectedSeat === null ? requestedSeat : null}
                stale={stale}
                showSeatPicker={view === "list"}
                pending={pending}
                onSelectSeat={(seat) => selectRoom(selectedRoom, seat)}
                onJoin={() => enterRoom(selectedRoom, selectedSeat)}
              />
            </aside>}
          </section>

          {(privateRooms.length > 0 || privatePages) && (
            <section className="etut-private" aria-labelledby="etut-private-heading">
              <h2 id="etut-private-heading"><LockKeyhole size={16} aria-hidden="true" /> {directory.configured ? "Özel odaların" : "Bu oturumdaki özel odaların"}</h2>
              {privatePages && <RoomPagination label="Özel oda sayfaları" navigation={privateNavigation} />}
              {!privateRooms.length && <p className="etut-private-empty" role="status">Bu sayfada özel oda yok.</p>}
              <div className="etut-private-list" key={privateNavigation.number}>
                {privateRooms.map((room) => {
                  const free = room.capacity - room.participants;
                  const owned = "inviteToken" in room && room.ownerId === directory.account?.id ? room : null;
                  return (
                    <div key={room.id} className="etut-private-row">
                      <button type="button" className="etut-private-join" disabled={pending || !free} onClick={() => enterRoom(room, getSeat(room))}
                        aria-describedby={`private-seats-${room.id}`} aria-label={room.name}>
                        <span>
                          <strong>{room.name}</strong>
                          <small id={`private-seats-${room.id}`}>
                            {room.subject} · {free ? `${free} boş` : "Dolu"}
                          </small>
                        </span>
                        <ArrowRight size={16} aria-hidden="true" />
                      </button>
                      {owned?.inviteToken && !directory.error && !pending && (
                        <InviteLink
                          key={directory.accountRevision}
                          roomName={owned.name}
                          token={owned.inviteToken}
                          onRotate={() => directory.rotateRoomInvite(owned)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </main>
      )}

      {canCreate && createAccountRevision === directory.accountRevision && (
        <CreateRoomForm onCreate={submitRoom} allowInvitePassword={directory.configured} onClose={closeCreate} />
      )}
      {salonAvailable && inviteToken && invite && (
        <InviteDialog
          key={`${directory.accountRevision}:${inviteToken}:${invite.id}`}
          invite={invite}
          onJoin={(password) => directory.joinRoom({ roomId: invite.id, inviteToken, password }, () => clearInvite(inviteToken))}
          onClose={() => {
            if (directory.accountSignal?.aborted === false) clearInvite(inviteToken);
          }}
        />
      )}
    </div>
  );
}

type RoomDetailsProps = {
  room: Room;
  deskLabel: string | null;
  seat: number | null;
  available: number[];
  unavailableSeat: number | null;
  stale: boolean;
  showSeatPicker: boolean;
  pending: boolean;
  onSelectSeat: (seat: number) => void;
  onJoin: () => void;
};

function RoomDetails({
  room, deskLabel, seat, available, unavailableSeat, stale, showSeatPicker, pending, onSelectSeat, onJoin,
}: RoomDetailsProps) {
  const joinButton = useRef<HTMLButtonElement>(null);
  const conflict = unavailableSeat !== null;
  const showCount = seat === null && !stale;
  const disabledLabel = stale ? "Güncelleme gerekli" : available.length ? "Sandalye seç" : "Oda dolu";
  return (
    <Card className="etut-room-detail">
      <SeatTicket
        caption={showCount ? "BOŞ SANDALYE" : "SANDALYE"}
        label={showCount ? String(available.length) : seat === null ? "—" : `${deskLabel ?? ""}${seat}`}
      />
      <div className="etut-detail-topline">
        {deskLabel ? (
          <span>MASA {deskLabel}</span>
        ) : (
          <span><LockKeyhole size={13} aria-hidden="true" /> ÖZEL ODA</span>
        )}
        <span data-phase={room.status} className="etut-phase"><i aria-hidden="true" /> {phaseLabels[room.status]}</span>
      </div>
      <div className="etut-detail-heading" aria-live="polite">
        <h2>{room.name}</h2>
        <p>{room.subject}</p>
      </div>

      <div className="etut-capacity">
        <div className="etut-capacity-label">
          <span><UsersRound size={16} aria-hidden="true" /> Katılımcılar</span>
          <strong>{room.participants} / {room.capacity}</strong>
        </div>
        <progress max={room.capacity} value={room.participants} aria-label="Oda doluluğu" />
      </div>

      <dl className="etut-room-rhythm">
        <div><dt><Clock3 size={15} aria-hidden="true" /> Çalışma</dt><dd>{room.workMinutes} dk</dd></div>
        <div><dt><Coffee size={15} aria-hidden="true" /> Mola</dt><dd>{room.breakMinutes} dk</dd></div>
      </dl>

      <div role="status" aria-atomic="true">
        {stale ? (
          <p className="etut-seat-conflict">Doluluk değişti. Katılmak için liste güncellenmeli.</p>
        ) : conflict && (
          <p className="etut-seat-conflict">
            <strong>{deskLabel}{unavailableSeat}</strong> uygun değil. {available.length ? "Başka bir sandalye seç." : "Başka bir masa seç."}
          </p>
        )}
      </div>
      {(showSeatPicker || conflict) && deskLabel && available.length > 0 && (
        <div className="etut-list-seat-picker" aria-label="Boş sandalyeler" role="group">
          {available.map((chairNumber) => {
            const label = `${deskLabel}${chairNumber}`;
            return (
              <button
                key={chairNumber}
                type="button"
                aria-pressed={seat === chairNumber}
                aria-label={`${label} sandalyesi`}
                onClick={() => {
                  onSelectSeat(chairNumber);
                  // The temporary picker disappears on the map after a new choice.
                  if (!showSeatPicker) requestAnimationFrame(() => joinButton.current?.focus());
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}

      <Button
        type="button"
        ref={joinButton}
        className="etut-join"
        disabled={pending || seat === null}
        onClick={onJoin}
      >
        <span>
          {seat === null ? disabledLabel : deskLabel ? `${deskLabel}${seat} sandalyesine otur` : "Odaya gir"}
        </span>
        <ArrowRight size={18} aria-hidden="true" />
      </Button>
    </Card>
  );
}

type DeskProps = {
  room: Room;
  label: string;
  selected: boolean;
  seat: number | null;
  onSelect: (room: Room, seat?: number | null) => void;
};

function Desk({ room, label, selected, seat, onSelect }: DeskProps) {
  const seats = Array.from({ length: room.capacity }, (_, index) => index + 1);
  const split = Math.ceil(seats.length / 2);

  function renderSeats(group: number[]) {
    return group.map((number) => {
      const chairLabel = `${label}${number}`;
      return isSeatTaken(room, number) ? (
        <span key={number} className="etut-chair etut-chair-taken" aria-label={`${chairLabel}, dolu`} role="img">
          <span aria-hidden="true"><i /></span>
        </span>
      ) : (
        <button
          key={number}
          className="etut-chair etut-chair-open"
          type="button"
          aria-pressed={seat === number}
          aria-label={`${room.name}, ${chairLabel} sandalyesi`}
          onClick={() => onSelect(room, number)}
        >
          <span aria-hidden="true">{number}</span>
        </button>
      );
    });
  }

  return (
    <div className="etut-desk" data-selected={selected} aria-label={`Masa ${label}`}>
      <div className="etut-seat-row">{renderSeats(seats.slice(0, split))}</div>
      <button type="button" className="etut-table" aria-pressed={selected} onClick={() => onSelect(room)}>
        <span className="etut-table-label" aria-hidden="true">{label}</span>
        <strong>{room.name}</strong>
        <small>{room.participants}/{room.capacity} kişi · {room.participants === room.capacity ? "Dolu" : `${room.capacity - room.participants} boş`}</small>
      </button>
      <div className="etut-seat-row etut-seat-row-bottom">{renderSeats(seats.slice(split))}</div>
    </div>
  );
}
