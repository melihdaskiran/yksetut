"use client";

import {
  Armchair,
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Coffee,
  Compass,
  Layers3,
  Link2,
  List,
  LockKeyhole,
  Plus,
  RefreshCw,
  Shield,
  SwatchBook,
  Trophy,
  UsersRound,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { accountPath, readInvite, salonPath } from "../auth/auth-navigation";
import { ProfileCompletion } from "../auth/profile-completion";
import { InviteDialog } from "./invite-dialog";
import { initialRooms, isSeatTaken, openSeatsFor } from "./model";
import type { Room, RoomInput } from "./model";
import { CreateRoomForm } from "./room-form";
import { ProgressView } from "./progress-view";
import { StudyRoom } from "./study-room";
import { errorMessage, useRoomDirectory } from "./use-room-directory";

import "./etut-app.css";

const themes = [
  { id: "indigo", label: "Çivit ve Limon", background: "#100f29", accent: "#e8fd57" },
  { id: "north", label: "Kuzey Işıkları", background: "#091921", accent: "#51f3c4" },
  { id: "red", label: "Kızıl Gece", background: "#210e1a", accent: "#ff7661" },
  { id: "forest", label: "Orman ve Bakır", background: "#101d17", accent: "#f09b62" },
  { id: "ink", label: "Mürekkep ve Buz", background: "#0e1827", accent: "#76ddf3" },
  { id: "plum", label: "Erik ve Pembe", background: "#1b0d2b", accent: "#f571c8" },
] as const;

const phaseLabels: Record<Room["status"], string> = {
  waiting: "Başlamak üzere",
  focus: "Çalışıyor",
  break: "Molada",
};

type Theme = (typeof themes)[number];
type SeatSelection = { roomId: string; seat: number | null };
type RoomPageNavigation = ReturnType<typeof useRoomDirectory>["pagination"]["public"];
type RoomAction = { revision: number } & ({ status: "pending" } | { status: "error"; message: string });
const themeKey = "etut-theme";
const themeChange = "etut-theme-change";
const narrowViewport = "(max-width: 680px)";
const inviteChange = "etut-invite-change";
let unsavedTheme: Theme | undefined;

function readTheme(): Theme {
  if (unsavedTheme) return unsavedTheme;
  try {
    return themes.find((choice) => choice.id === localStorage.getItem(themeKey)) ?? themes[0];
  } catch {
    return themes[0];
  }
}

function writeTheme(theme: Theme) {
  try {
    localStorage.setItem(themeKey, theme.id);
    unsavedTheme = undefined;
  } catch {
    unsavedTheme = theme;
  }
  window.dispatchEvent(new Event(themeChange));
}

function subscribeToTheme(listener: () => void) {
  window.addEventListener(themeChange, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(themeChange, listener);
    window.removeEventListener("storage", listener);
  };
}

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

function currentSeat(room: Room, selection: SeatSelection | null) {
  const seat = selection?.roomId === room.id ? selection.seat : null;
  return seat !== null && !isSeatTaken(room, seat) ? seat : getSeat(room);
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
  const { hasPrevious, hasNext, pending, previous, next } = navigation;

  return (
    <nav className="etut-room-pagination" aria-label={label}>
      <span className="etut-room-pagination-status" aria-live="polite">{pending ? "Sayfa yükleniyor…" : ""}</span>
      <Button type="button" size="sm" variant="outline" disabled={pending || !hasPrevious} onClick={previous}>
        <ChevronLeft size={15} aria-hidden="true" /> Önceki sayfa
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={pending || !hasNext} onClick={next}>
        Sonraki sayfa <ChevronRight size={15} aria-hidden="true" />
      </Button>
    </nav>
  );
}

export default function EtutApp() {
  const [demoRooms, setDemoRooms] = useState<Room[]>(() => initialRooms.filter((room) => room.visibility === "public"));
  const [selection, setSelection] = useState<SeatSelection | null>(() => {
    const room = initialRooms.find((candidate) => candidate.visibility === "public");
    return room ? { roomId: room.id, seat: getSeat(room) } : null;
  });
  const [session, setSession] = useState<SeatSelection | null>(null);
  const [createAccountRevision, setCreateAccountRevision] = useState<number | null>(null);
  const [progressAccountRevision, setProgressAccountRevision] = useState<number | null>(null);
  const [roomAction, setRoomAction] = useState<RoomAction | null>(null);
  const operation = useRef<RoomAction | null>(null);
  const [showThemes, setShowThemes] = useState(false);
  const [manualView, setManualView] = useState<"map" | "list" | null>(null);
  const nextRoomIndex = useRef(1);
  const theme = useSyncExternalStore(subscribeToTheme, readTheme, () => themes[0]);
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
  const rooms = directory.configured ? directory.rooms : demoRooms;
  const publicRooms = rooms.filter((room) => room.visibility === "public");
  const privateRooms = rooms.filter((room) => room.visibility === "private");
  const { public: publicNavigation, private: privateNavigation } = directory.pagination;
  const publicPages = directory.configured && (publicNavigation.hasPrevious || publicNavigation.hasNext);
  const privatePages = directory.configured && (privateNavigation.hasPrevious || privateNavigation.hasNext);
  const openSeats = publicRooms.reduce((total, room) => total + room.capacity - room.participants, 0);
  const selectedRoom = publicRooms.find((room) => room.id === selection?.roomId) ?? publicRooms[0];
  const selectedSeat = selectedRoom ? currentSeat(selectedRoom, selection) : null;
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
  const publicEmptyMessage = publicPages
    ? "Bu sayfada açık oda yok."
    : emptyMessage(accessPending, directory.configured, Boolean(directory.account), directory.ready);
  const visibleProgressAccount = salonAvailable && progressAccountRevision === directory.accountRevision && !joinedRoom
    ? directory.account?.id : undefined;
  const canCreate = salonAvailable && !joinedRoom && !visibleProgressAccount && (!directory.configured || Boolean(directory.account));
  const themeStyle = {
    "--et-tone": theme.background,
    "--et-accent": theme.accent,
  } as CSSProperties;

  function selectTheme(choice: Theme) {
    writeTheme(choice);
    setShowThemes(false);
  }

  function selectRoom(room: Room, seat = getSeat(room)) {
    setSelection({ roomId: room.id, seat });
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
    if (room.visibility === "public") setSelection(next);
    setSession(next);
  }

  async function runRoomAction(action: () => Promise<void>) {
    const revision = directory.accountRevision;
    if (operation.current?.revision === revision) return;
    const current = { revision, status: "pending" } as const;
    operation.current = current;
    setRoomAction(current);
    try {
      await action();
    } catch (error) {
      if (operation.current !== current) return;
      setRoomAction({ revision, status: "error", message: errorMessage(error, "İşlem tamamlanamadı.") });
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
    if (seat === null) return;
    if (directory.configured) {
      void runRoomAction(() => directory.joinRoom({ roomId: room.id, seat }));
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
    <div className="etut-shell" style={themeStyle}>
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
              <Button type="button" variant="ghost" className="etut-theme-trigger" disabled={pending} onClick={signOut}>
                Çıkış yap
              </Button>
            )}
            {accountProfile.isAdmin && salonAvailable && (
              <Button asChild variant="outline" className="etut-theme-trigger">
                <Link href="/yonetim"><Shield size={16} aria-hidden="true" /> Yönetim</Link>
              </Button>
            )}
            {directory.account && salonAvailable && !joinedRoom && !visibleProgressAccount && (
              <Button type="button" variant="outline" className="etut-theme-trigger" onClick={() => setProgressAccountRevision(directory.accountRevision)}>
                <Trophy size={16} aria-hidden="true" /> İlerleme
              </Button>
            )}
            {canCreate && (
              <Button type="button" className="etut-create-button" onClick={() => setCreateAccountRevision(directory.accountRevision)}>
                <Plus size={17} aria-hidden="true" /> Oda kur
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
        <div className="etut-notice" role="status">Davet yükleniyor…</div>
      )}
      {salonAvailable && directory.invite && !directory.invite.invite && (
        <div className="etut-notice" role="alert">
          {directory.invite.error || "Bu davet bağlantısı geçersiz."}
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
          {directory.account && activeRoom?.visibility === "private" &&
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
            <div>
              <h1>Etüt salonu<span aria-hidden="true">.</span></h1>
              <p>Bir sandalye seç ve etüde katıl.</p>
            </div>
            {hasRoomData && (
              <div className="etut-overview">
                {publicPages && <span className="etut-overview-scope">Bu sayfada</span>}
                <Badge variant="outline" className="etut-overview-metric"><span className="etut-status-dot" aria-hidden="true" /> <strong>{publicRooms.length}</strong> açık oda</Badge>
                <Badge variant="outline" className="etut-overview-metric"><Armchair size={15} aria-hidden="true" /> <strong>{openSeats}</strong> boş sandalye</Badge>
              </div>
            )}
          </header>

          <section className="etut-workspace" aria-label="Etüt odalarını bul">
            <Card className="etut-map-section">
              <div className="etut-map-header">
                <h2><Compass size={17} aria-hidden="true" /> Salon planı</h2>
                <div className="etut-view-tabs" aria-label="Görünüm" role="group">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setManualView("map")} aria-pressed={view === "map"}><Layers3 size={15} aria-hidden="true" /> Plan</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setManualView("list")} aria-pressed={view === "list"}><List size={15} aria-hidden="true" /> Liste</Button>
                </div>
              </div>
              {initialFailure}
              {!initialFailure && view === "map" && (
                <div className="etut-plan">
                  <div className="etut-plan-meta" aria-hidden="true">
                    <span>ANA SALON</span>
                    <Compass size={20} />
                  </div>
                  <div className="etut-floor">
                    <div className="etut-aisle" aria-hidden="true"><span /></div>
                    {publicRooms.length === 0 && (
                      <p className="etut-empty" role="status">
                        {publicEmptyMessage}
                      </p>
                    )}
                    {publicRooms.map((room, index) => (
                      <Desk
                        key={room.id}
                        room={room}
                        label={getDeskLabel(index)}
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
                <div className="etut-room-list">
                  {publicRooms.length === 0 && (
                    <p className="etut-empty" role="status">
                      {publicEmptyMessage}
                    </p>
                  )}
                  {publicRooms.map((room, index) => (
                    <button
                      key={room.id}
                      type="button"
                      className="etut-room-row"
                      aria-pressed={selectedRoom?.id === room.id}
                      onClick={() => selectRoom(room)}
                    >
                      <span className="etut-room-row-label">{getDeskLabel(index)}</span>
                      <span className="etut-room-row-name"><strong>{room.name}</strong><small>{room.subject} · {phaseLabels[room.status]}</small></span>
                      <span className="etut-room-row-capacity"><UsersRound size={15} aria-hidden="true" /> {room.participants}/{room.capacity}</span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}
              {!initialFailure && <div className="etut-map-footer">
                {view === "map" ? (
                  <div className="etut-legend" aria-label="Sandalye durumları">
                    <span><i className="etut-key-empty" aria-hidden="true" /> Boş</span>
                    <span><i className="etut-key-taken" aria-hidden="true" /> Dolu</span>
                    <span><i className="etut-key-selected" aria-hidden="true" /> Seçili</span>
                  </div>
                ) : <span />}
                <span className="etut-sample-note">{directory.configured ? "Ortak odalar" : "Prototip · Örnek odalar"}</span>
              </div>}
              {publicPages && <RoomPagination label="Açık oda sayfaları" navigation={publicNavigation} />}
            </Card>

            {selectedRoom && <aside className="etut-selection" aria-label="Seçilen oda">
              <AnimatePresence mode="wait" initial={false}>
                <RoomDetails
                  key={selectedRoom.id}
                  room={selectedRoom}
                  deskLabel={selectedDesk >= 0 ? getDeskLabel(selectedDesk) : null}
                  seat={selectedSeat}
                  showSeatPicker={view === "list"}
                  pending={pending}
                  onSelectSeat={(seat) => selectRoom(selectedRoom, seat)}
                  onJoin={() => enterRoom(selectedRoom, selectedSeat)}
                />
              </AnimatePresence>
            </aside>}
          </section>

          {(privateRooms.length > 0 || privatePages) && (
            <section className="etut-private" aria-labelledby="etut-private-heading">
              <h2 id="etut-private-heading"><LockKeyhole size={16} aria-hidden="true" /> {directory.configured ? "Özel odaların" : "Bu oturumdaki özel odaların"}</h2>
              {!privateRooms.length && <p className="etut-private-empty" role="status">Bu sayfada özel oda yok.</p>}
              {privateRooms.map((room) => (
                <button key={room.id} type="button" disabled={pending || getSeat(room) === null} onClick={() => enterRoom(room, getSeat(room))}>
                  {room.name}<ArrowRight size={17} aria-hidden="true" />
                </button>
              ))}
              {privatePages && <RoomPagination label="Özel oda sayfaları" navigation={privateNavigation} />}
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
          onJoin={(password) => directory.joinRoom({ roomId: invite.id, inviteToken, password })}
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
  showSeatPicker: boolean;
  pending: boolean;
  onSelectSeat: (seat: number) => void;
  onJoin: () => void;
};

function RoomDetails({ room, deskLabel, seat, showSeatPicker, pending, onSelectSeat, onJoin }: RoomDetailsProps) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
    >
      <Card className="etut-room-detail">
        <div className="etut-detail-topline">
          {deskLabel ? (
            <span>MASA {deskLabel}</span>
          ) : (
            <span><LockKeyhole size={13} aria-hidden="true" /> ÖZEL ODA</span>
          )}
          <Badge variant="outline" data-phase={room.status} className="etut-phase"><i aria-hidden="true" /> {phaseLabels[room.status]}</Badge>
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

        {showSeatPicker && deskLabel && seat !== null && (
          <div className="etut-list-seat-picker" aria-label="Boş sandalyeler" role="group">
            {openSeatsFor(room).map((chairNumber) => {
              const label = `${deskLabel}${chairNumber}`;
              return (
                <button
                  key={chairNumber}
                  type="button"
                  aria-pressed={seat === chairNumber}
                  aria-label={`${label} sandalyesi`}
                  onClick={() => onSelectSeat(chairNumber)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <Button
          type="button"
          className="etut-join"
          disabled={pending || seat === null}
          onClick={onJoin}
        >
          <span>
            {seat === null ? "Oda dolu" : deskLabel ? `${deskLabel}${seat} sandalyesine otur` : "Odaya gir"}
          </span>
          <ArrowRight size={18} aria-hidden="true" />
        </Button>
      </Card>
    </motion.div>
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
          <span aria-hidden="true">{seat === number ? <Check size={13} /> : <Plus size={13} />}</span>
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
        <small>{room.participants}/{room.capacity} kişi</small>
      </button>
      <div className="etut-seat-row etut-seat-row-bottom">{renderSeats(seats.slice(split))}</div>
    </div>
  );
}

function InviteLink({ token, onRotate }: { token: string; onRotate: () => Promise<void> }) {
  const confirmationId = useId();
  const actionLock = useRef(false);
  const renewalButton = useRef<HTMLButtonElement>(null);
  const [confirmationToken, setConfirmationToken] = useState<string | null>(null);
  const [operation, setOperation] = useState<"copy" | "rotate" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const url = new URL(salonPath(token), window.location.origin);
  const confirming = confirmationToken === token;
  const rotating = operation === "rotate";
  const busy = operation !== null;

  async function perform(action: "copy" | "rotate", run: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setOperation(action);
    setStatus("");
    setError("");

    try {
      await run();
    } finally {
      actionLock.current = false;
      setOperation(null);
    }
  }

  async function copyInvite() {
    await perform("copy", async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        setStatus("Davet bağlantısı kopyalandı.");
      } catch {
        setStatus("Bağlantıyı alandan seçerek kopyalayabilirsin.");
      }
    });
  }

  function rotateInvite() {
    if (!confirming) return;
    void perform("rotate", async () => {
      try {
        await onRotate();
        setConfirmationToken(null);
        setStatus("Davet bağlantısı yenilendi.");
      } catch (reason) {
        setError(errorMessage(reason, "Davet bağlantısı yenilenemedi. Tekrar dene."));
      }
    });
  }

  function cancelRenewal() {
    setConfirmationToken(null);
    setError("");
    renewalButton.current?.focus({ preventScroll: true });
  }

  return (
    <details className="etut-invite-link" onToggle={(event) => {
      if (!event.currentTarget.open) setConfirmationToken(null);
    }}>
      <summary><Link2 size={16} aria-hidden="true" /> Davet bağlantısı</summary>
      <div className="etut-invite-fields">
        <Input
          aria-label="Özel oda davet bağlantısı"
          value={rotating ? "" : url.href}
          readOnly
          disabled={rotating}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button variant="outline" type="button" disabled={busy} onClick={() => { void copyInvite(); }}>Kopyala</Button>
        <Button
          ref={renewalButton}
          variant="outline"
          type="button"
          disabled={busy}
          aria-expanded={confirming}
          aria-controls={confirming ? confirmationId : undefined}
          onClick={() => {
            setError("");
            setConfirmationToken(confirming ? null : token);
          }}
        >
          <RefreshCw size={15} aria-hidden="true" /> Bağlantıyı yenile
        </Button>
      </div>
      {confirming && (
        <div className="etut-invite-confirmation" id={confirmationId} role="group" aria-label="Davet bağlantısını yenile">
          <p id={`${confirmationId}-message`}>Yeni bağlantı oluşturulduğunda eski davet bağlantısı geçersiz olur.</p>
          <div className="etut-invite-actions">
            <Button type="button" disabled={busy} aria-describedby={`${confirmationId}-message`} onClick={rotateInvite}>
              Yeni bağlantı oluştur
            </Button>
            <Button variant="ghost" type="button" disabled={busy} onClick={cancelRenewal}>Vazgeç</Button>
          </div>
        </div>
      )}
      {confirming && error && <p className="etut-invite-error" role="alert">{error}</p>}
      <p className="etut-invite-status" role="status">{rotating ? "Davet bağlantısı yenileniyor…" : status}</p>
    </details>
  );
}
