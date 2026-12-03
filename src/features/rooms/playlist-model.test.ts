import { describe, expect, it } from 'vitest';
import { parseTrackLink, trackLink, youtubeEmbedLink } from './playlist-model';

const videoId = 'dQw4w9WgXcQ';
const spotifyId = '11dFghVXANMlKmJXsNCbNl';

describe('parseTrackLink', () => {
  it.each([
    ` https://youtube.com/watch?v=${videoId} `,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${videoId}&list=PLdemo&t=90`,
    `https://m.youtube.com/watch/?v=${videoId}`,
    `https://music.youtube.com/watch?v=${videoId}&feature=share`,
    `https://youtu.be/${videoId}?si=share`,
    `https://www.youtube.com/shorts/${videoId}`,
    `https://www.youtube.com/live/${videoId}/#share`,
    `https://www.youtube.com/embed/${videoId}`,
    `https://www.youtube-nocookie.com/embed/${videoId}?start=15`,
  ])('extracts the video ID from %s', url => {
    expect(parseTrackLink(url)).toEqual({ provider: 'youtube', mediaId: videoId });
  });

  it.each([
    `https://open.spotify.com/track/${spotifyId}`,
    `https://open.spotify.com/intl-tr/track/${spotifyId}/?si=share`,
    `https://open.spotify.com/intl-pt-BR/track/${spotifyId}`,
    `https://open.spotify.com/intl-es-419/track/${spotifyId}`,
  ])('extracts the Spotify track ID from %s', url => {
    expect(parseTrackLink(url)).toEqual({ provider: 'spotify', mediaId: spotifyId });
  });

  it.each([
    '',
    'not a link',
    `www.youtube.com/watch?v=${videoId}`,
    `http://youtu.be/${videoId}`,
    `//youtu.be/${videoId}`,
    `https:////youtu.be/${videoId}`,
    `https://user:secret@youtu.be/${videoId}`,
    `https://@youtu.be/${videoId}`,
    `https://youtu.be:443/${videoId}`,
    `https://youtu.be./${videoId}`,
    `https://www.youtube.com.example.test/watch?v=${videoId}`,
    `https://unlisted.youtube.com/watch?v=${videoId}`,
    `https://%79outu.be/${videoId}`,
    `https://www.youtube-nocooKie.com/embed/${videoId}`,
    `https://you\ttu.be/${videoId}`,
    `https://youtu.be/\\other/${videoId}`,
    `https://www.youtube.com/other/../watch?v=${videoId}`,
    `https://www.youtube-nocookie.com/watch?v=${videoId}`,
    `https://www.youtube.com/playlist?list=${videoId}`,
    `https://www.youtube.com/watch?list=${videoId}`,
    `https://www.youtube.com/watch?v=${videoId}&v=${videoId}`,
    `https://www.youtube.com/watch#v=${videoId}`,
    `https://www.youtube.com/watch?v=${videoId}x`,
    `https://youtu.be/${videoId}/other`,
    'https://youtu.be',
    `https://spotify.link/${spotifyId}`,
    `spotify:track:${spotifyId}`,
    `https://open.spotify.com/episode/${spotifyId}`,
    `https://open.spotify.com/album/${spotifyId}`,
    `https://open.spotify.com/track/${spotifyId.slice(0, -1)}_`,
    `https://open.spotify.com/track/${spotifyId}/other`,
  ])('rejects invalid or unsupported links (%s)', url => {
    expect(parseTrackLink(url)).toBeNull();
  });
});

describe('trackLink', () => {
  it('builds canonical destinations for validated IDs', () => {
    expect(trackLink({ provider: 'youtube', mediaId: videoId })).toBe(`https://www.youtube.com/watch?v=${videoId}`);
    expect(trackLink({ provider: 'spotify', mediaId: spotifyId })).toBe(`https://open.spotify.com/track/${spotifyId}`);
  });

  it('does not construct a URL from a malformed ID', () => {
    expect(trackLink({ provider: 'youtube', mediaId: `${videoId}&x=1` })).toBe('');
    expect(trackLink({ provider: 'spotify', mediaId: `../${spotifyId}` })).toBe('');
  });
});

describe('youtubeEmbedLink', () => {
  it('creates the official privacy-enhanced player URL with a rounded-down start', () => {
    expect(youtubeEmbedLink(videoId, 12.8)).toBe(
      `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&start=12`,
    );
  });

  it.each([0, -2, Number.NaN, Infinity, Number.MAX_VALUE])('uses a zero start for %s', seconds => {
    expect(new URL(youtubeEmbedLink(videoId, seconds)).searchParams.get('start')).toBe('0');
  });

  it('does not construct an embed from an invalid ID', () => {
    expect(youtubeEmbedLink(`${videoId}?autoplay=0`, 0)).toBe('');
  });
});
