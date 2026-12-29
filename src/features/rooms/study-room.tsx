import { ArrowLeft, Globe, LockKeyhole, Timer, Waves } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { RoomAccessDeniedError } from './access-error';
import { formatRemaining, getRoundState, isSeatTaken } from './model';
import type { Room } from './model';
import { BreakChat } from './break-chat';
import { PeerReview } from './peer-review';
import { RoomPlaylistPanel } from './room-playlist';
import { StudyTable } from './study-table';
import { useSharedSession } from './use-shared-session';
import './rooms.css';

type StudyRoomProps = {
  room: Room;
  onLeave: () => void;
  seatLabel?: string;
  ownSeat?: number;
  username?: string;
  shared?: { accountId: string; canStart: boolean; accountSignal: AbortSignal };
  onAccessLost?: (roomId: string, error: RoomAccessDeniedError) => void;
  leavePending?: boolean;
};

const phaseLabels = {
  waiting: 'Başlamaya hazır',
  focus: 'Odaklanma',
  break: 'Mola',
  finished: 'Tur tamamlandı',
};

function createRain(context: AudioContext) {
  const length = context.sampleRate * 4;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const samples = buffer.getChannelData(0);

  for (let index = 0; index < length; index += 1) {
    samples[index] = Math.random() * 2 - 1;
  }

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const highPass = context.createBiquadFilter();
  highPass.type = 'highpass';
  highPass.frequency.value = 220;
  const lowPass = context.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = 2300;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, context.currentTime);
  gain.gain.linearRampToValueAtTime(0.17, context.currentTime + 0.3);

  source.connect(highPass);
  highPass.connect(lowPass);
  lowPass.connect(gain);
  gain.connect(context.destination);
  source.start();
}

export function StudyRoom({ room, onLeave, seatLabel, ownSeat = 1, username, shared, onAccessLost, leavePending = false }: StudyRoomProps) {
  const titleId = useId();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [localRound, setLocalRound] = useState(0);
  const [rainState, setRainState] = useState<'off' | 'loading' | 'on'>('off');
  const [rainError, setRainError] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const session = useSharedSession(shared ? room.id : null, shared?.accountId ?? null, onAccessLost, shared?.accountSignal);
  const workMinutes = session.round?.workMinutes ?? room.workMinutes;
  const breakMinutes = session.round?.breakMinutes ?? room.breakMinutes;
  const localTimer = getRoundState(startedAt, now, workMinutes, breakMinutes);
  const { phase, remainingMs } = shared && session.timer ? session.timer : localTimer;
  const round = shared ? (session.round?.round ?? 0) : localRound;
  const running = phase === 'focus' || phase === 'break';
  const totalMs = (phase === 'break' ? breakMinutes : workMinutes) * 60_000;
  const progress = phase === 'waiting' ? 0 : Math.max(0, Math.min(1, 1 - remainingMs / totalMs));
  const ready = !shared || Boolean(session.timer);
  const canStart = ready && (!shared || shared.canStart);
  const clockLabel = ready ? phaseLabels[phase] : (session.error ? 'Sayaç yüklenemedi' : 'Sayaç yükleniyor…');
  const occupiedSeats = room.occupiedSeats ?? Array.from({ length: room.capacity }, (_, index) => index + 1)
    .filter(seat => isSeatTaken(room, seat));

  useEffect(() => {
    if (shared || !running) return;
    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running, shared]);

  useEffect(() => () => {
    const context = audio.current;
    audio.current = null;
    if (context) void context.close().catch(() => {});
  }, []);

  function startRound() {
    if (shared) {
      void session.startRound();
      return;
    }
    const timestamp = Date.now();
    setNow(timestamp);
    setStartedAt(timestamp);
    setLocalRound(previous => previous + 1);
  }

  async function toggleRain() {
    setRainError(false);
    const previous = audio.current;
    if (previous) {
      audio.current = null;
      void previous.close().catch(() => {});
      setRainState('off');
      return;
    }

    setRainState('loading');
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      audio.current = context;
      await context.resume();
      if (audio.current !== context) return;
      createRain(context);
      setRainState('on');
    } catch {
      if (context && audio.current !== context) return;
      audio.current = null;
      if (context) void context.close().catch(() => {});
      setRainState('off');
      setRainError(true);
    }
  }

  return (
    <main className="study-room" aria-labelledby={titleId}>
      <Button variant="outline" className="room-button room-button-quiet room-back-button" type="button" disabled={leavePending} onClick={onLeave}>
        <ArrowLeft aria-hidden="true" /> Haritaya dön
      </Button>

      <header className="study-room-header">
        <div>
          <p>{room.subject}</p>
          <h1 id={titleId}>{room.name}</h1>
        </div>
        <Badge variant="outline" className="study-room-visibility">
          {room.visibility === 'private' ? <><LockKeyhole aria-hidden="true" /> Özel oda</> : <><Globe aria-hidden="true" /> Herkese açık</>}
        </Badge>
      </header>

      <div className="study-room-grid">
        <StudyTable
          capacity={room.capacity}
          occupiedSeats={occupiedSeats}
          ownSeat={ownSeat}
          username={username}
          seatLabel={seatLabel}
          currentPhase={phase}
        />

        <Card className={`study-timer study-timer-${phase}`}>
          <div className="study-timer-info">
            <h2><Timer size={17} aria-hidden="true" /> {shared ? 'Ortak sayaç' : 'Çalışma sayacı'}</h2>
            {round > 0 && <Badge variant="outline" className="study-timer-round">Tur {round}</Badge>}
          </div>
          <div className="study-timer-ring" style={{ '--room-progress': `${progress * 100}%` } as CSSProperties}>
            <div className="study-timer-face">
              <span className="study-timer-time" role="timer" aria-label="Kalan süre">{ready ? formatRemaining(remainingMs) : '--:--'}</span>
              <span>{workMinutes} dk odak · {breakMinutes} dk mola</span>
            </div>
          </div>
          <div className="study-timer-actions">
            <Badge variant="outline" className="study-timer-phase" role="status">{clockLabel}</Badge>
            {running ? (
              <p className="study-timer-note">
                {phase === 'focus' ? 'Mola otomatik başlayacak.' : 'Mola sonunda bu tur tamamlanır.'}
              </p>
            ) : canStart ? (
              <Button className="room-button room-button-primary" type="button" onClick={startRound} disabled={session.starting}>
                {phase === 'finished' ? 'Yeni tur başlat' : 'Odaklanmayı başlat'}
              </Button>
            ) : ready && <p className="study-timer-note">Oda sahibinin turu başlatması bekleniyor.</p>}
          </div>
          {session.error && (
            <div className="study-timer-error">
              <p className="room-error" role="alert">{session.error}</p>
              <Button variant="outline" className="room-button room-button-quiet" type="button" onClick={() => { void session.refreshRound(); }}>Sayacı yenile</Button>
            </div>
          )}
        </Card>
      </div>

      <div className="study-room-tools">
        <aside className="study-room-sidebar" aria-label="Oda bilgileri">
          <Card className="study-side-card">
            <h2><Waves size={17} aria-hidden="true" /> Ortam sesi</h2>
            <Button
              variant="outline"
              className="room-button room-button-quiet study-audio-button"
              type="button"
              aria-pressed={rainState === 'on'}
              disabled={rainState === 'loading'}
              onClick={toggleRain}
            >
              {rainState === 'on' ? 'Yağmur sesi · Açık' : 'Yağmur sesi · Kapalı'}
            </Button>
            {rainError && <p className="room-error" role="alert">Yağmur sesi açılamadı.</p>}
          </Card>
          {shared && (
            <BreakChat
              key={round}
              accountId={shared.accountId}
              open={phase === 'break'}
              feed={session.chat}
              error={session.chatError}
              onSend={session.sendMessage}
              onReport={session.reportMessage}
              onBlock={session.setChatBlock}
            />
          )}
          {shared && (phase === 'break' || phase === 'finished') && (
            <PeerReview
              key={round}
              progress={session.progress.progress}
              error={session.progress.error}
              onComplete={session.progress.complete}
              onReview={session.progress.review}
            />
          )}
        </aside>
        <RoomPlaylistPanel
          playlist={session.music.playlist}
          error={session.music.error}
          pending={session.music.pending}
          canManage={!shared || shared.canStart}
          onRefresh={session.music.refresh}
          onAdd={session.music.addTrack}
          onSelect={session.music.selectTrack}
          onRemove={session.music.removeTrack}
          getStartSeconds={session.music.getStartSeconds}
        />
      </div>
    </main>
  );
}
