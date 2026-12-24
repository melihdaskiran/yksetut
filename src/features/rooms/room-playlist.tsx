import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { ExternalLink, Headphones, Music2, Play, Plus, RefreshCw, RotateCcw, Trash2, Youtube } from 'lucide-react';
import { accessError } from './access-error';
import { parseTrackLink, playlistLimit, trackLink, youtubeEmbedLink } from './playlist-model';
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

const maxTitleLength = 80;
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
      <div className="room-playlist-controls">
        {track.provider === 'youtube' && allowYouTubeEmbed && externalUrl && (
          source ? (
            <>
              <button type="button" className="room-playlist-button" onClick={openPlayer}>
                <RefreshCw size={14} aria-hidden="true" /> Oda müziğine eşitle
              </button>
              <button type="button" className="room-playlist-button" onClick={() => setSource(undefined)}>Oynatıcıyı kapat</button>
            </>
          ) : (
            <button type="button" className="room-playlist-button room-playlist-primary" onClick={openPlayer}>
              <Play size={15} aria-hidden="true" /> YouTube oynatıcısını aç
            </button>
          )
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

function TrackQueue({ tracks, currentId, canManage, busy, onSelect, onRemove }: {
  tracks: RoomTrack[];
  currentId?: string;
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
          <li key={track.id} className="room-playlist-track" data-selected={selected}>
            <span className="room-playlist-track-icon" data-provider={track.provider} aria-hidden="true">
              {track.provider === 'youtube' ? <Youtube size={17} /> : <Music2 size={17} />}
            </span>
            <div className="room-playlist-track-text">
              <strong>
                {externalUrl ? <a href={externalUrl} target="_blank" rel="noopener noreferrer">{track.title}</a> : track.title}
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
  const [link, setLink] = useState('');
  const [title, setTitle] = useState('');
  const [operation, setOperation] = useState<'add' | 'manage' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const tracks = playlist?.tracks ?? [];
  const current = tracks.find(track => track.id === playlist?.selectedId);
  const full = tracks.length >= playlistLimit;
  const busy = pending || operation !== null;
  const titleChars = [...title.trim()].length;
  const titleTooLong = titleChars > maxTitleLength;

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
    if (busy || !playlist || full) return;

    const parsed = parseTrackLink(link);
    setNotice(null);
    if (!parsed) {
      setFormError('Geçerli bir YouTube video veya Spotify parça bağlantısı gir.');
      return;
    }
    if (titleTooLong) {
      setFormError('Başlık en fazla 80 karakter olabilir.');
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
                key={`${current.id}:${playlist.startedAt}:${allowYouTubeEmbed}`}
                track={current}
                getStartSeconds={getStartSeconds}
                allowYouTubeEmbed={allowYouTubeEmbed}
              />
            ) : (
              <p className="room-playlist-muted">Henüz parça seçilmedi.</p>
            )}
          </div>

          <div className="room-playlist-pane">
            <div className="room-playlist-pane-heading">
              <h3>Öneriler</h3>
              <span className="room-playlist-count" aria-label={`${tracks.length} / ${playlistLimit} parça`}>{tracks.length} / {playlistLimit}</span>
            </div>
            <TrackQueue tracks={tracks} currentId={current?.id} canManage={canManage} busy={busy} onSelect={chooseTrack} onRemove={removeTrack} />

            {full ? (
              <p className="room-playlist-muted" role="status">{playlistLimit} parçalık öneri listesi dolu.</p>
            ) : (
              <form className="room-playlist-form" onSubmit={addTrack} aria-busy={operation === 'add'}>
                <label>
                  <span>YouTube video veya Spotify parça bağlantısı</span>
                  <input
                    name="trackLink"
                    type="text"
                    inputMode="url"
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
                <label>
                  <span>Başlık <small>İsteğe bağlı</small></span>
                  <input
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
                  <span id={titleCountId} className={titleTooLong ? 'room-error' : 'room-playlist-muted'}>{titleChars} / {maxTitleLength} karakter</span>
                  <button type="submit" className="room-playlist-button room-playlist-primary" disabled={busy || !link.trim() || titleTooLong}>
                    <Plus size={15} aria-hidden="true" /> {operation === 'add' ? 'Ekleniyor…' : 'Öner'}
                  </button>
                </div>
              </form>
            )}
            {notice && <p className="room-playlist-notice" role="status">{notice}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
