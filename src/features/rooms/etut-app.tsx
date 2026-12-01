"use client";

import {
  Armchair,
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Coffee,
  Compass,
  Layers3,
  List,
  LockKeyhole,
  Plus,
  SwatchBook,
  UsersRound,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

import { initialRooms } from "./model";
import type { Room, RoomInput } from "./model";
import { CreateRoomForm } from "./room-form";
import { StudyRoom } from "./study-room";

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
const themeKey = "etut-theme";
const themeChange = "etut-theme-change";
const narrowViewport = "(max-width: 680px)";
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
  return room.participants < room.capacity ? room.participants + 1 : null;
}

function getDeskLabel(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : `M${index + 1}`;
}

export default function EtutApp() {
  const [rooms, setRooms] = useState<Room[]>(() => initialRooms.filter((room) => room.visibility === "public"));
  const [selection, setSelection] = useState<SeatSelection | null>(() => {
    const room = initialRooms.find((candidate) => candidate.visibility === "public");
    return room ? { roomId: room.id, seat: getSeat(room) } : null;
  });
  const [session, setSession] = useState<SeatSelection | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showThemes, setShowThemes] = useState(false);
  const [manualView, setManualView] = useState<"map" | "list" | null>(null);
  const nextRoomIndex = useRef(1);
  const theme = useSyncExternalStore(subscribeToTheme, readTheme, () => themes[0]);
  const isCompact = useSyncExternalStore(subscribeToViewport, () => window.matchMedia(narrowViewport).matches, () => false);

  useEffect(() => {
    if (!showThemes) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowThemes(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [showThemes]);

  const view = manualView ?? (isCompact ? "list" : "map");
  const publicRooms = rooms.filter((room) => room.visibility === "public");
  const privateRooms = rooms.filter((room) => room.visibility === "private");
  const openSeats = publicRooms.reduce((total, room) => total + room.capacity - room.participants, 0);
  const selectedRoom = rooms.find((room) => room.id === selection?.roomId);
  const joinedRoom = rooms.find((room) => room.id === session?.roomId);
  const selectedDesk = publicRooms.findIndex((room) => room.id === selectedRoom?.id);
  const joinedDesk = publicRooms.findIndex((room) => room.id === joinedRoom?.id);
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
    setRooms((current) => [...current, room]);
    const next = { roomId: room.id, seat: 1 };
    if (room.visibility === "public") setSelection(next);
    setShowCreate(false);
    setSession(next);
  }

  return (
    <div className="etut-shell" style={themeStyle}>
      <header className="etut-topbar">
        <div className="etut-top-inner">
          <div className="etut-brand">
            <span className="etut-brand-mark" aria-hidden="true"><Layers3 size={20} /></span>
            <span>ETÜT<span className="etut-brand-period">.</span></span>
          </div>
          <p className="etut-top-caption">YKS çalışma alanı</p>
          <div className="etut-top-actions">
            <div className="etut-theme">
              <button
                type="button"
                className="etut-theme-trigger"
                aria-expanded={showThemes}
                aria-controls="etut-themes"
                onClick={() => setShowThemes(!showThemes)}
              >
                <SwatchBook size={16} aria-hidden="true" />
                <span>Tema</span>
              </button>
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
            {!joinedRoom && (
              <button type="button" className="etut-create-button" onClick={() => setShowCreate(true)}>
                <Plus size={17} aria-hidden="true" /> Oda kur
              </button>
            )}
          </div>
        </div>
      </header>

      {joinedRoom ? (
        <StudyRoom
          key={joinedRoom.id}
          room={joinedRoom}
          onLeave={() => setSession(null)}
          seatLabel={joinedDesk >= 0 && session?.seat ? `${getDeskLabel(joinedDesk)}${session.seat}` : undefined}
        />
      ) : (
        <main className="etut-main">
          <div className="etut-heading">
            <div>
              <h1>Etüt salonu<span aria-hidden="true">.</span></h1>
              <p>Bir sandalye seç ve etüde katıl.</p>
            </div>
            <div className="etut-overview">
              <div className="etut-overview-metric"><span className="etut-status-dot" /> <strong>{publicRooms.length}</strong> açık oda</div>
              <div className="etut-overview-metric"><Armchair size={15} aria-hidden="true" /> <strong>{openSeats}</strong> boş sandalye</div>
            </div>
          </div>

          <section className="etut-workspace" aria-label="Etüt odalarını bul">
            <div className="etut-map-section">
              <div className="etut-map-header">
                <h2><Compass size={17} aria-hidden="true" /> Salon planı</h2>
                <div className="etut-view-tabs" aria-label="Görünüm" role="group">
                  <button type="button" onClick={() => setManualView("map")} aria-pressed={view === "map"}><Layers3 size={15} aria-hidden="true" /> Plan</button>
                  <button type="button" onClick={() => setManualView("list")} aria-pressed={view === "list"}><List size={15} aria-hidden="true" /> Liste</button>
                </div>
              </div>
              {view === "map" ? (
                <div className="etut-plan">
                  <div className="etut-plan-meta" aria-hidden="true">
                    <span>ANA SALON</span>
                    <Compass size={20} />
                  </div>
                  <div className="etut-floor">
                    <div className="etut-aisle" aria-hidden="true"><span /></div>
                    {publicRooms.map((room, index) => (
                      <Desk
                        key={room.id}
                        room={room}
                        label={getDeskLabel(index)}
                        selected={selection?.roomId === room.id}
                        seat={selection?.roomId === room.id ? selection.seat : null}
                        onSelect={selectRoom}
                      />
                    ))}
                    <div className="etut-floor-entrance" aria-hidden="true"><ArrowDownToLine size={14} /> GİRİŞ</div>
                  </div>
                </div>
              ) : (
                <div className="etut-room-list">
                  {publicRooms.map((room, index) => (
                    <button
                      key={room.id}
                      type="button"
                      className="etut-room-row"
                      aria-pressed={selection?.roomId === room.id}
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
              <div className="etut-map-footer">
                {view === "map" ? (
                  <div className="etut-legend" aria-label="Sandalye durumları">
                    <span><i className="etut-key-empty" aria-hidden="true" /> Boş</span>
                    <span><i className="etut-key-taken" aria-hidden="true" /> Dolu</span>
                    <span><i className="etut-key-selected" aria-hidden="true" /> Seçili</span>
                  </div>
                ) : <span />}
                <span className="etut-sample-note">Prototip · Örnek odalar</span>
              </div>
            </div>

            <aside className="etut-selection" aria-label="Seçilen oda">
              <AnimatePresence mode="wait" initial={false}>
                {selectedRoom && (
                  <RoomDetails
                    key={selectedRoom.id}
                    room={selectedRoom}
                    deskLabel={selectedDesk >= 0 ? getDeskLabel(selectedDesk) : null}
                    seat={selection?.seat ?? null}
                    showSeatPicker={view === "list"}
                    onSelectSeat={(seat) => selectRoom(selectedRoom, seat)}
                    onJoin={() => selection?.seat != null && setSession(selection)}
                  />
                )}
              </AnimatePresence>
            </aside>
          </section>

          {!!privateRooms.length && (
            <section className="etut-private" aria-labelledby="etut-private-heading">
              <h2 id="etut-private-heading"><LockKeyhole size={16} aria-hidden="true" /> Bu oturumdaki özel odaların</h2>
              {privateRooms.map((room) => (
                <button key={room.id} type="button" onClick={() => setSession({ roomId: room.id, seat: getSeat(room) })}>
                  {room.name}<ArrowRight size={17} aria-hidden="true" />
                </button>
              ))}
            </section>
          )}
        </main>
      )}

      {showCreate && <CreateRoomForm onCreate={createRoom} onClose={() => setShowCreate(false)} />}
    </div>
  );
}

type RoomDetailsProps = {
  room: Room;
  deskLabel: string | null;
  seat: number | null;
  showSeatPicker: boolean;
  onSelectSeat: (seat: number) => void;
  onJoin: () => void;
};

function RoomDetails({ room, deskLabel, seat, showSeatPicker, onSelectSeat, onJoin }: RoomDetailsProps) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      className="etut-room-detail"
      initial={reduceMotion ? false : { opacity: 0, y: 5 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduceMotion ? undefined : { opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
    >
      <div className="etut-detail-topline">
        {deskLabel ? (
          <span>MASA {deskLabel}</span>
        ) : (
          <span><LockKeyhole size={13} aria-hidden="true" /> ÖZEL ODA</span>
        )}
        <span data-phase={room.status} className="etut-phase"><i /> {phaseLabels[room.status]}</span>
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
          {Array.from({ length: room.capacity - room.participants }, (_, index) => {
            const chairNumber = room.participants + index + 1;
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

      <button
        type="button"
        className="etut-join"
        disabled={seat === null}
        onClick={onJoin}
      >
        <span>
          {seat === null ? "Oda dolu" : deskLabel ? `${deskLabel}${seat} sandalyesine otur` : "Odaya gir"}
        </span>
        <ArrowRight size={18} aria-hidden="true" />
      </button>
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
      return number <= room.participants ? (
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
