export type MusicProvider = 'youtube' | 'spotify';

export type TrackInput = {
  provider: MusicProvider;
  mediaId: string;
  title: string;
};

export type RoomTrack = TrackInput & { id: string };

export type RoomPlaylist = {
  tracks: RoomTrack[];
  selectedId: string | null;
  startedAt: number | null;
  serverNow: number;
};

export const playlistLimit = 12;
export const maxTrackTitleLength = 80;

type TrackSource = Pick<TrackInput, 'provider' | 'mediaId'>;

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const youtubeEmbedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
export const youtubeIdPattern = /^[a-zA-Z0-9_-]{11}$/;
export const spotifyIdPattern = /^[a-zA-Z0-9]{22}$/;

export function parseTrackLink(raw: string): TrackSource | null {
  const value = raw.trim();
  if (/[\s\\]/.test(value)) return null;

  const parts = /^https:\/\/([a-z0-9.-]+)(\/[^?#]*)?(?:[?#]|$)/i.exec(value);
  if (!parts) return null;
  const host = parts[1].toLowerCase();
  const path = parts[2] ?? '/';

  if (host === 'open.spotify.com') {
    const mediaId = /^\/(?:intl-[a-zA-Z]{2}(?:-[a-zA-Z]{2}|-[0-9]{3})?\/)?track\/([a-zA-Z0-9]+)\/?$/.exec(path)?.[1];
    return mediaId && spotifyIdPattern.test(mediaId) ? { provider: 'spotify', mediaId } : null;
  }

  let mediaId: string | undefined;
  if (host === 'youtu.be') {
    mediaId = /^\/([^/]+)\/?$/.exec(path)?.[1];
  } else if (youtubeEmbedHosts.has(host)) {
    mediaId = /^\/embed\/([^/]+)\/?$/.exec(path)?.[1];
  } else if (youtubeHosts.has(host)) {
    if (path === '/watch' || path === '/watch/') {
      const videoIds = new URL(value).searchParams.getAll('v');
      if (videoIds.length === 1) mediaId = videoIds[0];
    } else {
      mediaId = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(path)?.[1];
    }
  }

  return mediaId && youtubeIdPattern.test(mediaId) ? { provider: 'youtube', mediaId } : null;
}

export function trackLink({ provider, mediaId }: TrackSource): string {
  if (provider === 'youtube' && youtubeIdPattern.test(mediaId)) {
    return `https://www.youtube.com/watch?v=${mediaId}`;
  }
  if (provider === 'spotify' && spotifyIdPattern.test(mediaId)) {
    return `https://open.spotify.com/track/${mediaId}`;
  }
  return '';
}

// Use only for a YouTube player the current listener has chosen to open.
export function youtubeEmbedLink(mediaId: string, startSeconds: number): string {
  if (!youtubeIdPattern.test(mediaId)) return '';

  const seconds = Math.floor(startSeconds);
  const start = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
  return `https://www.youtube-nocookie.com/embed/${mediaId}?autoplay=1&playsinline=1&start=${start}`;
}
