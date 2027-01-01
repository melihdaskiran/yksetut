import { useId, useRef, useState } from 'react';
import type { FormEvent, Ref } from 'react';
import { ExternalLink, Headphones, Music2, Play, Plus, RefreshCw, RotateCcw, Trash2, Youtube } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accessError } from './access-error';
import { maxTrackTitleLength, parseTrackLink, playlistLimit, trackLink, youtubeEmbedLink } from './playlist-model';
import type { MusicProvider, RoomPlaylist, RoomTrack, TrackInput } from './playlist-model';
import './room-playlist.css';

type RoomPlaylistPanelProps = {
  playlist: RoomPlaylist | null;
  error: string;
  pending: boolean;
  canManage: boolean;
  onRefresh: () => void;
  onAdd: (input: TrackInput) => Promise<void>;
  onSelect: (id: string | null) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  getStartSeconds: () => number;
  allowYouTubeEmbed?: boolean;
};

const providerNames: Record<MusicProvider, string> = {
  youtube: 'YouTube',
  spotify: 'Spotify',
};

function TrackPlayer({ track, getStartSeconds, allowYouTubeEmbed }: {
  track: RoomTrack;
  getStartSeconds: () => number;
  allowYouTubeEmbed: boolean;
}) {
  const [source, setSource] = useState<{ url: string; revision: number }>();
  const [failed, setFailed] = useState(false);
  const playerControl = useRef<HTMLButtonElement>(null);
  const externalUrl = trackLink(track);
  const provider = providerNames[track.provider];

  function openPlayer() {
    const url = youtubeEmbedLink(track.mediaId, getStartSeconds());
    if (url) setSource(previous => ({ url, revision: (previous?.revision ?? 0) + 1 }));
    setFailed(!url);
  }

  return (
    <div className="room-playlist-player">
      <div className="room-playlist-selected-track">
        <span className="room-playlist-provider" data-provider={track.provider}>{provider}</span>
        <strong>{track.title}</strong>
      </div>
      {allowYouTubeEmbed && source && (
        <iframe
          key={source.revision}
          className="room-playlist-iframe"
          src={source.url}
          title={`YouTube oynatıcı · ${track.title}`}
          referrerPolicy="strict-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      )}
      {allowYouTubeEmbed && failed && <p className="room-error" role="alert">Bu parça oynatıcıda açılamadı.</p>}
      {track.provider === 'spotify' && (
        <p className="room-playlist-muted">Oynatma Spotify’daki kendi oturumunda başlar.</p>
      )}
      {track.provider === 'youtube' && allowYouTubeEmbed && !source && (
        <p className="room-playlist-muted">Oynatıcıyı açtığında tarayıcın YouTube’a bağlanır.</p>
      )}
      <div className="room-playlist-controls">
        {track.provider === 'youtube' && allowYouTubeEmbed && externalUrl && (
          <>
            <Button
              ref={playerControl}
              type="button"
              variant="ghost"
              className={source ? 'room-playlist-button' : 'room-playlist-button room-playlist-primary'}
              onClick={openPlayer}
            >
              {source ? <RefreshCw aria-hidden="true" /> : <Play aria-hidden="true" />}
              {source ? 'Oda müziğine eşitle' : 'YouTube oynatıcısını aç'}
            </Button>
            {source && (
              <Button type="button" variant="ghost" className="room-playlist-button" onClick={() => {
                setSource(undefined);
                playerControl.current?.focus({ preventScroll: true });
              }}>
                Oynatıcıyı kapat
              </Button>
            )}
          </>
        )}
        {externalUrl && (
          <a className="room-playlist-external" href={externalUrl} target="_blank" rel="noopener noreferrer">
            {provider}’da aç <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}

function TrackQueue({ tracks, currentId, duplicateId, duplicateRef, canManage, busy, onSelect, onRemove }: {
  tracks: RoomTrack[];
  currentId?: string;
  duplicateId?: string;
  duplicateRef: Ref<HTMLAnchorElement>;
  canManage: boolean;
  busy: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  if (!tracks.length) return <p className="room-playlist-muted">Henüz öneri yok.</p>;

  return (
    <ul className="room-playlist-queue" role="list" aria-label="Parça önerileri" tabIndex={tracks.length > 4 ? 0 : undefined}>
      {tracks.map(track => {
        const selected = currentId === track.id;
        const externalUrl = trackLink(track);
        return (
          <li key={track.id} className="room-playlist-track" data-selected={selected} aria-current={selected ? 'true' : undefined}>
            <span className="room-playlist-track-icon" data-provider={track.provider} aria-hidden="true">
              {track.provider === 'youtube' ? <Youtube size={17} /> : <Music2 size={17} />}
            </span>
            <div className="room-playlist-track-text">
              <strong>
                {externalUrl ? (
                  <a ref={track.id === duplicateId ? duplicateRef : undefined} href={externalUrl} target="_blank" rel="noopener noreferrer">
                    {track.title}
                  </a>
                ) : track.title}
              </strong>
              <span>{providerNames[track.provider]}{selected ? ' · Seçili' : ''}</span>
            </div>
            {canManage && (
              <div className="room-playlist-track-actions">
                <button
                  type="button"
                  className="room-playlist-icon-button"
                  aria-label={`${track.title} ${selected ? 'parçasını baştan seç' : 'parçasını seç'}`}
                  title={selected ? 'Baştan seç' : 'Oda için seç'}
                  disabled={busy}
                  onClick={() => onSelect(track.id)}
                >
                  {selected ? <RotateCcw size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className="room-playlist-icon-button"
                  aria-label={`${track.title} önerisini kaldır`}
                  title="Öneriyi kaldır"
                  disabled={busy}
                  onClick={() => onRemove(track.id)}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function RoomPlaylistPanel({
  playlist,
  error,
  pending,
  canManage,
  onRefresh,
  onAdd,
  onSelect,
  onRemove,
  getStartSeconds,
  allowYouTubeEmbed = true,
}: RoomPlaylistPanelProps) {
  const headingId = useId();
  const titleCountId = useId();
  const linkHintId = useId();
  const duplicateRef = useRef<HTMLAnchorElement>(null);
  const [link, setLink] = useState('');
  const [title, setTitle] = useState('');
  const [operation, setOperation] = useState<'add' | 'manage' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const tracks = playlist?.tracks ?? [];
  const parsed = parseTrackLink(link);
  const duplicate = parsed && tracks.find(track => track.provider === parsed.provider && track.mediaId === parsed.mediaId);
  const current = tracks.find(track => track.id === playlist?.selectedId);
  const full = tracks.length >= playlistLimit;
  const busy = pending || operation !== null;
  const titleChars = [...title.trim()].length;
  const titleTooLong = titleChars > maxTrackTitleLength;

  async function mutate(kind: 'add' | 'manage', perform: () => Promise<void>, fallback: string) {
    if (busy) return;
    setOperation(kind);
    setActionError(null);
    setFormError(null);
    setNotice(null);

    try {
      await perform();
    } catch (reason) {
      const message = accessError(reason, fallback);
      if (kind === 'add') setFormError(message);
      else setActionError(message);
    } finally {
      setOperation(null);
    }
  }

  function addTrack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !playlist || full || duplicate) return;

    setNotice(null);
    if (!parsed) {
      setFormError('Geçerli bir YouTube video veya Spotify parça bağlantısı gir.');
      return;
    }
    if (titleTooLong) {
      setFormError(`Başlık en fazla ${maxTrackTitleLength} karakter olabilir.`);
      return;
    }

    const track = { ...parsed, title: title.trim() || `${providerNames[parsed.provider]} · ${parsed.mediaId}` };
    void mutate('add', async () => {
      await onAdd(track);
      setLink('');
      setTitle('');
      setNotice('Bağlantı öneri listesinde.');
    }, 'Öneri eklenemedi. Tekrar dene.');
  }

  function chooseTrack(id: string | null) {
    if (canManage) void mutate('manage', () => onSelect(id), 'Oda müziği değiştirilemedi. Tekrar dene.');
  }

  function removeTrack(id: string) {
    if (canManage) void mutate('manage', () => onRemove(id), 'Öneri kaldırılamadı. Tekrar dene.');
  }

  return (
    <section className="room-playlist" aria-labelledby={headingId}>
      <div className="room-playlist-header">
        <h2 id={headingId}><Headphones size={19} aria-hidden="true" /> Oda müziği</h2>
        {error && (
          <button className="room-playlist-button" type="button" onClick={onRefresh} disabled={busy}>
            <RefreshCw size={14} aria-hidden="true" /> Tekrar dene
          </button>
        )}
      </div>
      {error && <p className="room-error" role="alert">{error}</p>}
      {actionError && <p className="room-error" role="alert">{actionError}</p>}
      {!playlist && !error && <p className="room-playlist-muted" role="status">Müzik listesi yükleniyor…</p>}
      {playlist && (
        <div className="room-playlist-grid">
          <div className="room-playlist-pane">
            <div className="room-playlist-pane-heading">
              <h3>Oda seçimi</h3>
              {canManage && current && (
                <button className="room-playlist-button" type="button" disabled={busy} onClick={() => chooseTrack(null)}>
                  Seçimi kaldır
                </button>
              )}
            </div>
            {current ? (
              <TrackPlayer
                key={`${current.id}:${current.provider}:${current.mediaId}:${playlist.startedAt}:${allowYouTubeEmbed}`}
                track={current}
                getStartSeconds={getStartSeconds}
                allowYouTubeEmbed={allowYouTubeEmbed}
              />
            ) : (
              <p className="room-playlist-muted">Henüz parça seçilmedi.</p>
            )}
            {full ? (
              <p className="room-playlist-muted" role="status">{playlistLimit} parçalık öneri listesi dolu.</p>
            ) : (
              <form className="room-playlist-form" onSubmit={addTrack} aria-busy={operation === 'add'}>
                <label>
                  <span>YouTube video veya Spotify parça bağlantısı</span>
                  <Input
                    name="trackLink"
                    type="text"
                    inputMode="url"
                    placeholder="https://…"
                    aria-describedby={duplicate ? linkHintId : undefined}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    value={link}
                    disabled={operation === 'add'}
                    onChange={event => {
                      setLink(event.target.value);
                      setFormError(null);
                      setNotice(null);
                    }}
                  />
                </label>
                {duplicate && (
                  <div className="room-playlist-duplicate">
                    <p id={linkHintId} role="status"><strong>{duplicate.title}</strong> zaten listede.</p>
                    <Button type="button" variant="ghost" onClick={() => duplicateRef.current?.focus()}>
                      Listede göster
                    </Button>
                  </div>
                )}
                <label>
                  <span>Başlık <small>İsteğe bağlı</small></span>
                  <Input
                    type="text"
                    name="trackTitle"
                    aria-describedby={titleCountId}
                    aria-invalid={titleTooLong}
                    value={title}
                    disabled={operation === 'add'}
                    onChange={event => {
                      setTitle(event.target.value);
                      setFormError(null);
                      setNotice(null);
                    }}
                  />
                </label>
                {formError && <p className="room-error" role="alert">{formError}</p>}
                <div className="room-playlist-form-actions">
                  <span id={titleCountId} className={titleTooLong ? 'room-error' : 'room-playlist-muted'}>{titleChars} / {maxTrackTitleLength} karakter</span>
                  <Button type="submit" className="room-playlist-button room-playlist-primary" disabled={busy || !link.trim() || titleTooLong || !!duplicate}>
                    <Plus size={15} aria-hidden="true" /> {operation === 'add' ? 'Ekleniyor…' : 'Öner'}
                  </Button>
                </div>
              </form>
            )}
            {notice && <p className="room-playlist-notice" role="status">{notice}</p>}
          </div>

          <div className="room-playlist-pane">
            <div className="room-playlist-pane-heading">
              <h3>Öneriler</h3>
              <span className="room-playlist-count" aria-label={`${tracks.length} / ${playlistLimit} parça`}>{tracks.length} / {playlistLimit}</span>
            </div>
            <TrackQueue
              tracks={tracks}
              currentId={current?.id}
              duplicateId={duplicate?.id}
              duplicateRef={duplicateRef}
              canManage={canManage}
              busy={busy}
              onSelect={chooseTrack}
              onRemove={removeTrack}
            />
          </div>
        </div>
      )}
    </section>
  );
}
