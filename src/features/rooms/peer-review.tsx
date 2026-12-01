import { useId, useState } from 'react';
import { accessError } from './account-dialog';
import type { PeerTag, RoundProgress } from './rooms-gateway';
import './progress.css';

type PeerReviewProps = {
  progress: RoundProgress | null;
  error: string | null;
  onComplete: () => Promise<void>;
  onReview: (userId: string, tag: PeerTag) => Promise<void>;
};

export const peerTagLabels: Record<PeerTag, string> = {
  'on-time': 'Dakik',
  focused: 'Odaklı',
  helpful: 'Yardımsever',
};

const peerTags = Object.keys(peerTagLabels) as PeerTag[];

export function PeerReview({ progress, error, onComplete, onReview }: PeerReviewProps) {
  const titleId = useId();
  const [action, setAction] = useState<'complete' | 'review' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [credited, setCredited] = useState(false);
  const [sent, setSent] = useState(() => new Set<string>());
  const completed = Boolean(progress?.completed || credited);
  const shownError = actionError ?? error;

  async function run(kind: 'complete' | 'review', commit: () => Promise<void>, fallback: string) {
    if (action) return;
    setAction(kind);
    setActionError(null);

    try {
      await commit();
    } catch (error) {
      setActionError(accessError(error, fallback));
    } finally {
      setAction(null);
    }
  }

  return (
    <section className="peer-review" aria-labelledby={titleId}>
      <h2 id={titleId}>Tur özeti</h2>
      {shownError && <p className="room-error" role="alert">{shownError}</p>}
      {!progress && !shownError && <p className="progress-muted" role="status">Tur kaydı yükleniyor…</p>}
      {progress && (
        <>
          {completed ? (
            <p className="peer-review-credited" role="status">{progress.minutes} dk odak süresi kaydedildi.</p>
          ) : progress.eligible ? (
            <>
              <p className="progress-muted">Bu turun {progress.minutes} dakikasını günlük hedefine ekleyebilirsin.</p>
              <button
                type="button"
                className="room-button room-button-primary"
                disabled={Boolean(action)}
                onClick={() => void run('complete', async () => {
                  await onComplete();
                  setCredited(true);
                }, 'Tur kaydedilemedi. Tekrar dene.')}
              >
                {action === 'complete' ? 'Kaydediliyor…' : 'Turu kaydet'}
              </button>
            </>
          ) : (
            <p className="progress-muted">Odak süresinin tamamına katıldığında turu hedefine ekleyebilirsin.</p>
          )}

          {completed && progress.peers.length > 0 && (
            <div className="peer-review-thanks">
              <h3>Katılımcılara teşekkür et</h3>
              <ul role="list">
                {progress.peers.map(peer => (
                  <li key={peer.id} aria-live="polite">
                    <strong>{peer.label}</strong>
                    {peer.reviewed || sent.has(peer.id) ? (
                      <span className="progress-muted">Teşekkür gönderildi</span>
                    ) : (
                      <div className="peer-review-tags" role="group" aria-label={`${peer.label} için teşekkür`}>
                        {peerTags.map(tag => (
                          <button
                            key={tag}
                            type="button"
                            disabled={Boolean(action)}
                            onClick={() => void run('review', async () => {
                              await onReview(peer.id, tag);
                              setSent(previous => new Set(previous).add(peer.id));
                            }, 'Teşekkür gönderilemedi. Tekrar dene.')}
                          >
                            {peerTagLabels[tag]}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
