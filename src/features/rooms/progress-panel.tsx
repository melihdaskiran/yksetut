import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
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

export function ProgressPanel({ summary, error, onRefresh, onSaveGoal, onClose }: ProgressPanelProps) {
  const titleId = useId();
  const targetId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const week = summary ? new Date(summary.weekStart) : null;
  const weekLabel = week && !Number.isNaN(week.getTime()) ? dates.format(week) : null;
  const remaining = summary ? Math.max(0, summary.targetMinutes - summary.todayMinutes) : 0;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function saveGoal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || saving) return;
    const targetMinutes = Number(draft ?? summary.targetMinutes);
    setSaveError(null);
    setSaved(false);

    if (!Number.isInteger(targetMinutes) || targetMinutes < 5 || targetMinutes > 600) {
      setSaveError('5 ile 600 arasında tam dakika gir.');
      return;
    }

    setSaving(true);
    try {
      await onSaveGoal(targetMinutes);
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
        <button type="button" className="progress-action" onClick={onClose}><span aria-hidden="true">←</span> Geri dön</button>
        <Button asChild variant="outline" className="progress-action">
          <Link href="/gizlilik#hesap-verileri">Hesap verilerim</Link>
        </Button>
        <button type="button" className="progress-action" onClick={onRefresh}>{error ? 'Tekrar dene' : 'Yenile'}</button>
      </div>
      <h1 id={titleId} ref={heading} tabIndex={-1}>İlerleme</h1>
      {error && <p className="room-error" role="alert">{error}</p>}
      {!summary && !error && <p className="progress-muted" role="status">İlerlemen yükleniyor…</p>}

      {summary && (
        <div className="progress-grid">
          <div className="progress-personal">
            <section className="progress-card" aria-label="Günlük hedef">
              <h2>Günlük hedef</h2>
              <div className="progress-minute-total">
                <strong>{numbers.format(summary.todayMinutes)} dk</strong>
                <span>/ {numbers.format(summary.targetMinutes)} dk</span>
              </div>
              <progress
                className="progress-minute-meter"
                max={summary.targetMinutes}
                value={Math.min(summary.todayMinutes, summary.targetMinutes)}
                aria-label="Günlük hedef ilerlemesi"
              />
              <p className="progress-muted">
                {remaining ? `Hedefe ${numbers.format(remaining)} dk kaldı.` : 'Günlük hedef tamamlandı.'}
              </p>
              <form className="progress-goal-form" aria-busy={saving} onSubmit={saveGoal}>
                <label htmlFor={targetId}>Günlük hedef (dk)</label>
                <div>
                  <input
                    type="number"
                    id={targetId}
                    min={5}
                    max={600}
                    step={1}
                    required
                    disabled={saving}
                    value={draft ?? summary.targetMinutes}
                    onChange={event => {
                      setDraft(event.target.value);
                      setSaveError(null);
                      setSaved(false);
                    }}
                  />
                  <button type="submit" className="progress-action progress-action-primary" disabled={saving}>
                    {saving ? 'Kaydediliyor…' : 'Hedefi kaydet'}
                  </button>
                </div>
                {saveError && <p className="room-error" role="alert">{saveError}</p>}
                {saved && <p className="progress-accent" role="status">Hedef güncellendi.</p>}
              </form>
            </section>

            {summary.feedback.length > 0 && (
              <section className="progress-card" aria-label="Aldığın teşekkürler">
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

          <section className="progress-card progress-leaderboard" aria-label="Haftalık sıralama">
            <div className="progress-ranking-title">
              <h2>Haftalık sıralama</h2>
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
    </main>
  );
}
