import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, RefreshCw, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { GoalTrail } from './goal-trail';
import { accessError } from './access-error';
import { peerTagLabels } from './peer-review';
import type { ProgressSummary } from './rooms-gateway';
import './progress.css';

type ProgressPanelProps = {
  summary: ProgressSummary | null;
  error: string | null;
  onRefresh: () => void;
  onSaveGoal: (targetMinutes: number) => Promise<void>;
  onClose: () => void;
};

const numbers = new Intl.NumberFormat('tr-TR');
const dates = new Intl.DateTimeFormat('tr-TR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

function validMinutes(minutes: number) {
  return Number.isInteger(minutes) && minutes >= 5 && minutes <= 600;
}

export function ProgressPanel({ summary, error, onRefresh, onSaveGoal, onClose }: ProgressPanelProps) {
  const titleId = useId();
  const targetId = useId();
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const week = summary ? new Date(summary.weekStart) : null;
  const weekLabel = week && !Number.isNaN(week.getTime()) ? dates.format(week) : null;
  const remaining = summary ? Math.max(0, summary.targetMinutes - summary.todayMinutes) : 0;

  const fraction = summary ? Math.min(1, summary.todayMinutes / summary.targetMinutes) : 0;
  const target = Number(draft ?? summary?.targetMinutes);
  const changed = summary && target !== summary.targetMinutes;
  const preview = changed && validMinutes(target) ? Math.max(0, target - summary.todayMinutes) : null;

  function editGoal(value: string) {
    setDraft(value === String(summary?.targetMinutes) ? null : value);
    setSaveError(null);
    setSaved(false);
  }

  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function saveGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || saving) return;
    setSaveError(null);
    setSaved(false);

    if (!validMinutes(target)) {
      input.current?.focus();
      setSaveError('5 ile 600 arasında tam dakika gir.');
      return;
    }

    if (!changed) return;
    setSaving(true);
    try {
      await onSaveGoal(target);
      setDraft(null);
      setSaved(true);
    } catch (error) {
      setSaveError(accessError(error, 'Hedef kaydedilemedi. Tekrar dene.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="progress-page" aria-labelledby={titleId}>
      <div className="progress-page-actions">
        <Button variant="ghost" type="button" onClick={onClose} aria-label="Geri dön" title="Geri dön">
          <ArrowLeft aria-hidden="true" />
        </Button>
        <h1 id={titleId} ref={heading} tabIndex={-1}>İlerleme</h1>
        <Button variant="ghost" type="button" onClick={onRefresh}>
          <RefreshCw aria-hidden="true" />{error ? 'Tekrar dene' : 'Yenile'}
        </Button>
      </div>
      {error && <p className="room-error" role="alert">{error}</p>}
      {!summary && !error && <p className="progress-muted" role="status">İlerlemen yükleniyor…</p>}

      {summary && (
        <div className="progress-grid">
          <div className="progress-personal">
            <section className="progress-goal" aria-label="Günlük hedef">
              <div className="progress-sky">
                <h2>Günlük hedef</h2>
                <div className="progress-minute-total">
                  <strong>{numbers.format(summary.todayMinutes)} dk</strong>
                  <span>/ {numbers.format(summary.targetMinutes)} dk</span>
                </div>
                <div className="progress-distance">
                  <p>{remaining ? `Hedefe ${numbers.format(remaining)} dk kaldı.` : 'Günlük hedef tamamlandı.'}</p>
                  <strong>%{Math.min(100, Math.floor(summary.todayMinutes * 100 / summary.targetMinutes))}</strong>
                </div>
                <progress
                  className="sr-only"
                  max={summary.targetMinutes}
                  value={Math.min(summary.todayMinutes, summary.targetMinutes)}
                  aria-label="Günlük hedef ilerlemesi"
                />
                <GoalTrail fraction={fraction} />
              </div>
              <form className="progress-goal-form" aria-busy={saving} onSubmit={saveGoal} noValidate>
                <label htmlFor={targetId}>Günlük hedef (dk)</label>
                <div className="progress-presets" role="group" aria-label="Hazır süreler">
                  {[25, 50, 75, 100].map(minutes => (
                    <Button
                      key={minutes}
                      type="button"
                      variant="outline"
                      disabled={saving}
                      aria-pressed={target === minutes}
                      onClick={() => editGoal(String(minutes))}
                    >
                      {minutes} dk
                    </Button>
                  ))}
                </div>
                <div className="progress-save">
                  <Input
                    ref={input}
                    aria-invalid={saveError !== null && !validMinutes(target)}
                    aria-describedby={targetId + '-hint'}
                    type="number"
                    inputMode="numeric"
                    id={targetId}
                    min={5}
                    max={600}
                    step={1}
                    required
                    disabled={saving}
                    value={draft ?? summary.targetMinutes}
                    onChange={event => editGoal(event.target.value)}
                  />
                  <Button type="submit" disabled={saving || !changed}>
                    {saving ? 'Kaydediliyor…' : 'Hedefi kaydet'}
                  </Button>
                </div>
                <div className="progress-hint" id={targetId + '-hint'}>
                  {saveError && <p className="room-error" role="alert">{saveError}</p>}
                  {saved && <p className="progress-accent" role="status">Hedef güncellendi.</p>}
                  <p className="progress-muted" aria-live="polite">
                    {!saveError && !saved && !saving && (preview === null
                      ? '5 ile 600 dakika arasında bir süre seç.'
                      : preview ? `Kaydedersen hedefe ${preview} dk kalacak.` : 'Bu süreyi bugün tamamladın.')}
                  </p>
                  {changed && !saving && (
                    <Button type="button" variant="link" onClick={() => editGoal(String(summary.targetMinutes))}>
                      Vazgeç
                    </Button>
                  )}
                </div>
              </form>
            </section>

            {summary.feedback.length > 0 && (
              <section className="progress-thanks" aria-label="Aldığın teşekkürler">
                <h2>Aldığın teşekkürler</h2>
                <ul className="progress-feedback" role="list">
                  {summary.feedback.map(feedback => (
                    <li key={feedback.tag}>
                      <span>{peerTagLabels[feedback.tag]}</span>
                      <strong>{numbers.format(feedback.count)}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <section className="progress-leaderboard" aria-label="Haftalık sıralama">
            <div className="progress-ranking-title">
              <h2><Trophy size={20} aria-hidden="true" /> Haftalık sıralama</h2>
              {weekLabel && <p className="progress-muted">{weekLabel} haftası</p>}
            </div>
            <div className="progress-my-rank">
              <span>{summary.myRank === null ? 'Henüz sıran yok' : `Sıran ${numbers.format(summary.myRank)}`}</span>
              <strong>{numbers.format(summary.myPoints)} puan</strong>
            </div>
            {summary.leaderboard.length === 0 ? (
              <p className="progress-muted">Bu hafta henüz puan alan öğrenci yok.</p>
            ) : (
              <table aria-label="Haftalık puanlar">
                <thead>
                  <tr><th scope="col">Sıra</th><th scope="col">Öğrenci</th><th scope="col">Puan</th></tr>
                </thead>
                <tbody>
                  {summary.leaderboard.map((entry, index) => (
                    <tr key={`${entry.rank}-${index}`} className={entry.isMe ? 'progress-own-rank' : undefined}>
                      <td>{numbers.format(entry.rank)}</td>
                      <td>{entry.isMe ? 'Sen' : entry.label}</td>
                      <td>{numbers.format(entry.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="progress-muted">Haftada ilk 10 tur 10’ar puan, en çok 5 teşekkür 2’şer puan getirir.</p>
          </section>
        </div>
      )}
      <Link className="progress-data" href="/gizlilik#hesap-verileri">Hesap verilerim</Link>
    </main>
  );
}
