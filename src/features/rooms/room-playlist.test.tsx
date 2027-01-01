// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoomPlaylistPanel } from './room-playlist';
import { playlistLimit } from './playlist-model';
import type { RoomPlaylist, RoomTrack } from './playlist-model';

const youtube: RoomTrack = { id: 'youtube-track', provider: 'youtube', mediaId: 'kJQP7kiw5Fk', title: 'Gece müziği' };
const spotify: RoomTrack = { id: 'spotify-track', provider: 'spotify', mediaId: '04fZgABfL0H3n3R03BxtwJ', title: 'Çalışma parçası' };
const emptyPlaylist: RoomPlaylist = { tracks: [], selectedId: null, startedAt: null, serverNow: 1_000 };
const activePlaylist: RoomPlaylist = { tracks: [youtube, spotify], selectedId: youtube.id, startedAt: 500, serverNow: 1_000 };

function props() {
  return {
    playlist: emptyPlaylist,
    error: '',
    pending: false,
    canManage: false,
    onRefresh: vi.fn(),
    onAdd: vi.fn().mockResolvedValue(undefined),
    onSelect: vi.fn().mockResolvedValue(undefined),
    onRemove: vi.fn().mockResolvedValue(undefined),
    getStartSeconds: vi.fn().mockReturnValue(12),
  };
}

afterEach(cleanup);

describe('RoomPlaylistPanel', () => {
  it('shows loading, an actionable load error, and a genuine empty queue', () => {
    const setup = props();
    const { rerender } = render(<RoomPlaylistPanel {...setup} playlist={null} />);
    expect(screen.getByRole('status').textContent).toBe('Müzik listesi yükleniyor…');

    rerender(<RoomPlaylistPanel {...setup} playlist={null} error="Liste yüklenemedi." />);
    expect(screen.getByRole('alert').textContent).toBe('Liste yüklenemedi.');
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(setup.onRefresh).toHaveBeenCalledOnce();

    rerender(<RoomPlaylistPanel {...setup} />);
    expect(screen.getByText('Henüz öneri yok.')).toBeTruthy();
    expect(screen.getByText('Henüz parça seçilmedi.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tekrar dene' })).toBeNull();
  });

  it('parses copied provider links, validates title length in characters, and submits canonical media IDs', async () => {
    const setup = props();
    render(<RoomPlaylistPanel {...setup} />);
    const link = screen.getByRole('textbox', { name: 'YouTube video veya Spotify parça bağlantısı' }) as HTMLInputElement;
    const title = screen.getByRole('textbox', { name: /Başlık/ }) as HTMLInputElement;

    fireEvent.change(link, { target: { value: 'https://example.com/track/unsafe' } });
    fireEvent.click(screen.getByRole('button', { name: 'Öner' }));
    expect(screen.getByRole('alert').textContent).toContain('Geçerli bir YouTube');
    expect(setup.onAdd).not.toHaveBeenCalled();

    fireEvent.change(link, { target: { value: `https://youtu.be/${youtube.mediaId}?si=shared` } });
    fireEvent.change(title, { target: { value: '🌙'.repeat(81) } });
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: 'Öner' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('81 / 80 karakter')).toBeTruthy();

    fireEvent.change(title, { target: { value: '🌙'.repeat(80) } });
    fireEvent.click(screen.getByRole('button', { name: 'Öner' }));
    expect(setup.onAdd).toHaveBeenCalledExactlyOnceWith({ provider: 'youtube', mediaId: youtube.mediaId, title: '🌙'.repeat(80) });
    expect((screen.getByRole('button', { name: 'Ekleniyor…' }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(link.value).toBe(''));

    fireEvent.change(link, { target: { value: `https://open.spotify.com/intl-tr/track/${spotify.mediaId}?si=shared` } });
    fireEvent.click(screen.getByRole('button', { name: 'Öner' }));
    expect(setup.onAdd).toHaveBeenNthCalledWith(2, {
      provider: 'spotify', mediaId: spotify.mediaId, title: `Spotify · ${spotify.mediaId}`,
    });
    expect((await screen.findByRole('status')).textContent).toBe('Bağlantı öneri listesinde.');
  });

  it.each([
    [youtube, `https://youtu.be/${youtube.mediaId}?si=local`],
    [youtube, `https://music.youtube.com/watch?v=${youtube.mediaId}&list=queue`],
    [spotify, `https://open.spotify.com/intl-tr/track/${spotify.mediaId}?si=local`],
  ] as const)('locates a duplicate from %s without adding it or opening an external player', (track, url) => {
    const setup = props();
    const { rerender, container } = render(<RoomPlaylistPanel {...setup} playlist={activePlaylist} />);
    const link = screen.getByRole<HTMLInputElement>('textbox', { name: /Spotify parça bağlantısı/ });
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Öner' });
    fireEvent.change(link, { target: { value: url } });
    const hint = screen.getByRole('status');
    expect(hint.textContent).toBe(`${track.title} zaten listede.`);
    expect(link.getAttribute('aria-describedby')).toBe(hint.id);
    expect(submit.disabled).toBe(true);
    fireEvent.submit(link.form!);
    expect(setup.onAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Listede göster' }));
    expect(document.activeElement).toBe(screen.getByRole('link', { name: track.title }));
    expect(container.querySelector('iframe')).toBeNull();
    expect(setup.onSelect).not.toHaveBeenCalled();

    rerender(<RoomPlaylistPanel {...setup} playlist={emptyPlaylist} />);
    expect(screen.queryByRole('button', { name: 'Listede göster' })).toBeNull();
    expect(submit.disabled).toBe(false);
    expect(link.value).toBe(url);
  });

  it('requires a new opt-in if the selected source changes under the same record and start time', () => {
    const setup = props();
    const { rerender, container } = render(<RoomPlaylistPanel {...setup} playlist={activePlaylist} />);
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'YouTube oynatıcısını aç' }));
    open();
    const replacement = { ...youtube, mediaId: 'LocalVideo2' };
    rerender(<RoomPlaylistPanel {...setup} playlist={{ ...activePlaylist, tracks: [replacement] }} />);
    expect(container.querySelector('iframe')).toBeNull();
    open();
    expect(container.querySelector('iframe')?.src).toContain('/embed/LocalVideo2?');
    rerender(<RoomPlaylistPanel {...setup} playlist={{ ...activePlaylist, tracks: [{ ...spotify, id: youtube.id }] }} />);
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('button', { name: 'YouTube oynatıcısını aç' })).toBeNull();
  });

  it('shows add failures without losing the suggestion and disables proposals when full', async () => {
    const setup = props();
    setup.onAdd.mockRejectedValueOnce(new Error('Bağlantı kesildi.'));
    const { rerender } = render(<RoomPlaylistPanel {...setup} />);
    const link = screen.getByRole('textbox', { name: 'YouTube video veya Spotify parça bağlantısı' }) as HTMLInputElement;
    const url = `https://www.youtube.com/watch?v=${youtube.mediaId}`;
    fireEvent.change(link, { target: { value: url } });
    fireEvent.click(screen.getByRole('button', { name: 'Öner' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Bağlantı kesildi.');
    expect(link.value).toBe(url);

    rerender(<RoomPlaylistPanel
      {...setup}
      playlist={{
        ...emptyPlaylist,
        tracks: Array.from({ length: playlistLimit }, (_, index) => ({
          ...youtube, id: String(index), title: `Öneri ${index + 1}`,
        })),
      }}
    />);
    expect(screen.getByRole('status').textContent).toBe('12 parçalık öneri listesi dolu.');
    expect(screen.queryByRole('button', { name: 'Öner' })).toBeNull();
  });

  it('opens only after an opt-in and unloads the player on restart or close', () => {
    const setup = props();
    const { rerender } = render(<RoomPlaylistPanel {...setup} playlist={activePlaylist} />);
    expect(screen.queryByTitle('YouTube oynatıcı · Gece müziği')).toBeNull();
    expect(setup.getStartSeconds).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'YouTube oynatıcısını aç' }));
    const frame = screen.getByTitle('YouTube oynatıcı · Gece müziği');
    expect(frame.getAttribute('src')).toBe(`https://www.youtube-nocookie.com/embed/${youtube.mediaId}?autoplay=1&playsinline=1&start=12`);
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin');
    expect(screen.getByRole('link', { name: 'YouTube’da aç' }).getAttribute('href')).toBe(`https://www.youtube.com/watch?v=${youtube.mediaId}`);

    rerender(<RoomPlaylistPanel {...setup} playlist={{ ...activePlaylist, serverNow: 1_200 }} />);
    expect(screen.getByTitle('YouTube oynatıcı · Gece müziği')).toBe(frame);
    rerender(<RoomPlaylistPanel {...setup} playlist={{ ...activePlaylist, startedAt: 2_000, serverNow: 2_000 }} />);
    expect(screen.queryByTitle('YouTube oynatıcı · Gece müziği')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'YouTube oynatıcısını aç' }));
    const close = screen.getByRole('button', { name: 'Oynatıcıyı kapat' });
    close.focus();
    fireEvent.click(close);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'YouTube oynatıcısını aç' }));
    expect(screen.queryByTitle('YouTube oynatıcı · Gece müziği')).toBeNull();
    expect(setup.getStartSeconds).toHaveBeenCalledTimes(2);

    rerender(<RoomPlaylistPanel {...setup} playlist={activePlaylist} allowYouTubeEmbed={false} />);
    expect(screen.queryByRole('button', { name: 'YouTube oynatıcısını aç' })).toBeNull();
    expect(screen.getByRole('link', { name: 'YouTube’da aç' })).toBeTruthy();
  });

  it('resynchronizes the open player only on request and keeps focus on the control', () => {
    const setup = props();
    const title = 'YouTube oynatıcı · Gece müziği';
    const { rerender } = render(<RoomPlaylistPanel {...setup} playlist={activePlaylist} />);
    expect(screen.queryByRole('button', { name: 'Oda müziğine eşitle' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'YouTube oynatıcısını aç' }));
    const initialFrame = screen.getByTitle(title);

    setup.getStartSeconds.mockReturnValue(37);
    rerender(<RoomPlaylistPanel {...setup} playlist={{ ...activePlaylist, serverNow: 37_500 }} />);
    expect(screen.getByTitle(title)).toBe(initialFrame);
    expect(setup.getStartSeconds).toHaveBeenCalledTimes(1);

    const sync = screen.getByRole('button', { name: 'Oda müziğine eşitle' });
    sync.focus();
    fireEvent.click(sync);
    const syncedFrame = screen.getByTitle(title);
    expect(syncedFrame).not.toBe(initialFrame);
    expect(syncedFrame.getAttribute('src')).toMatch(/&start=37$/);
    expect(document.activeElement).toBe(sync);

    fireEvent.click(sync);
    const reloadedFrame = screen.getByTitle(title);
    expect(reloadedFrame).not.toBe(syncedFrame);
    expect(reloadedFrame.getAttribute('src')).toBe(syncedFrame.getAttribute('src'));
    expect(setup.getStartSeconds).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(sync);
  });

  it('uses Spotify’s external player and gates queue management to the room owner', async () => {
    const setup = props();
    const playingSpotify = { ...activePlaylist, selectedId: spotify.id };
    const { rerender } = render(<RoomPlaylistPanel {...setup} playlist={playingSpotify} />);
    expect(screen.getByRole('link', { name: 'Spotify’da aç' }).getAttribute('href')).toBe(`https://open.spotify.com/track/${spotify.mediaId}`);
    expect(screen.queryByRole('button', { name: /parçasını seç/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Seçimi kaldır' })).toBeNull();

    rerender(<RoomPlaylistPanel {...setup} playlist={playingSpotify} canManage pending />);
    const choose = screen.getByRole('button', { name: 'Gece müziği parçasını seç' }) as HTMLButtonElement;
    expect(choose.disabled).toBe(true);
    rerender(<RoomPlaylistPanel {...setup} playlist={playingSpotify} canManage />);
    fireEvent.click(choose);
    expect(setup.onSelect).toHaveBeenCalledExactlyOnceWith(youtube.id);
    await waitFor(() => expect(choose.disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Çalışma parçası parçasını baştan seç' }));
    expect(setup.onSelect).toHaveBeenNthCalledWith(2, spotify.id);
    await waitFor(() => expect(choose.disabled).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'Seçimi kaldır' }));
    expect(setup.onSelect).toHaveBeenNthCalledWith(3, null);
    await waitFor(() => expect(choose.disabled).toBe(false));
    setup.onRemove.mockRejectedValueOnce(new Error('Parça kaldırılamadı.'));
    fireEvent.click(screen.getByRole('button', { name: 'Gece müziği önerisini kaldır' }));
    expect(setup.onRemove).toHaveBeenCalledExactlyOnceWith(youtube.id);
    expect((await screen.findByRole('alert')).textContent).toBe('Parça kaldırılamadı.');
  });
});
