import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { formatRemaining, getRoundState } from './model';
import type { Room } from './model';
import './rooms.css';

type StudyRoomProps = {
  room: Room;
  onLeave: () => void;
  seatLabel?: string;
  connected?: boolean;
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

export function StudyRoom({ room, onLeave, seatLabel, connected = false, leavePending = false }: StudyRoomProps) {
  const titleId = useId();
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const [round, setRound] = useState(0);
  const [rainState, setRainState] = useState<'off' | 'loading' | 'on'>('off');
  const [rainError, setRainError] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const { phase, remainingMs } = getRoundState(startedAt, now, room.workMinutes, room.breakMinutes);
  const running = phase === 'focus' || phase === 'break';
  const totalMs = (phase === 'break' ? room.breakMinutes : room.workMinutes) * 60_000;
  const progress = phase === 'waiting' ? 0 : Math.max(0, Math.min(1, 1 - remainingMs / totalMs));

  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now());
    const interval = window.setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [running]);

  useEffect(() => () => {
    const context = audio.current;
    audio.current = null;
    if (context) void context.close().catch(() => {});
  }, []);

  function startRound() {
    const timestamp = Date.now();
    setNow(timestamp);
    setStartedAt(timestamp);
    setRound(previous => previous + 1);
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
      <button className="room-button room-button-quiet room-back-button" type="button" disabled={leavePending} onClick={onLeave}>
        <span aria-hidden="true">←</span> Haritaya dön
      </button>

      <header className="study-room-header">
        <div>
          <p>{room.subject}</p>
          <h1 id={titleId}>{room.name}</h1>
        </div>
        <span className="study-room-visibility">{room.visibility === 'private' ? 'Özel oda' : 'Herkese açık'}</span>
      </header>

      <div className="study-room-grid">
        <div className={`study-timer study-timer-${phase}`}>
          <div className="study-timer-info">
            <span role="status">{phaseLabels[phase]}</span>
            {round > 0 && <span>Tur {round}</span>}
          </div>
          {connected && <p className="study-timer-note">Kişisel sayaç · Bu cihazda çalışır</p>}
          <div className="study-timer-ring" style={{ '--room-progress': `${progress * 100}%` } as CSSProperties}>
            <div className="study-timer-face">
              <span className="study-timer-time" role="timer" aria-label="Kalan süre">{formatRemaining(remainingMs)}</span>
              <span>{room.workMinutes} dk odak · {room.breakMinutes} dk mola</span>
            </div>
          </div>
          {running ? (
            <p className="study-timer-note">{phase === 'focus' ? 'Mola otomatik başlayacak.' : 'Mola bitince yeni bir tur başlatabilirsin.'}</p>
          ) : (
            <button className="room-button room-button-primary" type="button" onClick={startRound}>
              {phase === 'finished' ? 'Yeni tur başlat' : 'Odaklanmayı başlat'}
            </button>
          )}
        </div>

        <aside className="study-room-sidebar" aria-label="Oda bilgileri">
          <div className="study-side-card">
            <div className="study-side-heading">
              <h2>Katılımcılar</h2>
              <span>{connected ? room.participants : 1} / {room.capacity}</span>
            </div>
            <div className="study-person">
              <span className="study-person-avatar" aria-hidden="true">S</span>
              <div>
                <span>Sen</span>
                {seatLabel && <small>{seatLabel}</small>}
              </div>
            </div>
          </div>
          <div className="study-side-card">
            <h2>Ortam sesi</h2>
            <button
              className="room-button room-button-quiet study-audio-button"
              type="button"
              aria-pressed={rainState === 'on'}
              disabled={rainState === 'loading'}
              onClick={toggleRain}
            >
              {rainState === 'on' ? 'Yağmur sesi · Açık' : 'Yağmur sesi · Kapalı'}
            </button>
            {rainError && <p className="room-error" role="alert">Yağmur sesi açılamadı.</p>}
          </div>
        </aside>
      </div>
    </main>
  );
}
