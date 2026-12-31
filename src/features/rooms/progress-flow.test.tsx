// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeerReview } from './peer-review';
import { ProgressPanel } from './progress-panel';
import type { ProgressSummary, RoundProgress } from './rooms-gateway';

const summary: ProgressSummary = {
  targetMinutes: 60,
  todayMinutes: 35,
  weekStart: '2026-11-30',
  myRank: 2,
  myPoints: 20,
  leaderboard: [
    { rank: 1, label: 'Öğrenci A', points: 32, isMe: false },
    { rank: 2, label: 'Öğrenci B', points: 20, isMe: true },
  ],
  feedback: [{ tag: 'helpful', count: 2 }],
};

const progress: RoundProgress = {
  completed: false,
  eligible: true,
  minutes: 25,
  peers: [
    { id: 'first-peer', label: 'Öğrenci A', reviewed: false },
    { id: 'previous-peer', label: 'Öğrenci B', reviewed: true },
  ],
};

afterEach(cleanup);

describe('ProgressPanel', () => {
  it('shows actual daily totals, received tags and weekly standings in Turkish', () => {
    render(<ProgressPanel summary={summary} error={null} onRefresh={vi.fn()} onSaveGoal={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByText('35 dk')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Hesap verilerim' }).getAttribute('href')).toBe('/gizlilik#hesap-verileri');
    expect(screen.getByText('Hedefe 25 dk kaldı.')).toBeTruthy();
    const meter = screen.getByRole('progressbar', { name: 'Günlük hedef ilerlemesi' });
    expect(meter.getAttribute('max')).toBe('60');
    expect(meter.getAttribute('value')).toBe('35');
    const feedback = screen.getByRole('region', { name: 'Aldığın teşekkürler' });
    expect(within(feedback).getByText('Yardımsever')).toBeTruthy();
    expect(within(feedback).getByText('2')).toBeTruthy();

    const ranking = screen.getByRole('region', { name: 'Haftalık sıralama' });
    expect(within(ranking).getByText('30 Kasım 2026 haftası')).toBeTruthy();
    expect(within(ranking).getByText('Sıran 2')).toBeTruthy();
    expect(within(ranking).getByText('20 puan')).toBeTruthy();
    const board = within(ranking).getByRole('table', { name: 'Haftalık puanlar' });
    expect(within(board).getByRole('row', { name: '1 Öğrenci A 32' })).toBeTruthy();
    expect(within(board).getByRole('row', { name: '2 Sen 20' })).toBeTruthy();
    expect(within(board).queryByText('Öğrenci B')).toBeNull();
  });

  it('keeps loading and error states honest, and provides refresh and return actions', () => {
    const props = { summary: null, error: null, onRefresh: vi.fn(), onSaveGoal: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<ProgressPanel {...props} />);

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'İlerleme' }));
    expect(screen.getByRole('status').textContent).toBe('İlerlemen yükleniyor…');
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yenile' }));
    expect(props.onRefresh).toHaveBeenCalledOnce();

    rerender(<ProgressPanel {...props} error="İlerleme yüklenemedi." />);
    expect(screen.getByRole('alert').textContent).toBe('İlerleme yüklenemedi.');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(props.onRefresh).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Geri dön' }));
    expect(props.onClose).toHaveBeenCalledOnce();

    rerender(<ProgressPanel {...props} summary={{ ...summary, weekStart: '', todayMinutes: 70, myRank: null, myPoints: 0, leaderboard: [], feedback: [] }} />);
    expect(screen.getByText('Henüz sıran yok')).toBeTruthy();
    expect(screen.getByText('Günlük hedef tamamlandı.')).toBeTruthy();
    expect(screen.getByText('%100')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe('60');
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Aldığın teşekkürler' })).toBeNull();
  });

  it('previews and discards a quick goal without changing recorded minutes or sending a write', async () => {
    const onSaveGoal = vi.fn().mockResolvedValue(undefined);
    render(<ProgressPanel summary={summary} error={null} onRefresh={vi.fn()} onSaveGoal={onSaveGoal} onClose={vi.fn()} />);
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Hedefi kaydet' });
    const input = screen.getByRole<HTMLInputElement>('spinbutton');
    expect(save.disabled).toBe(true);
    expect(screen.getByText('%58')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '25 dk' }));
    expect(screen.getByText('Bu süreyi bugün tamamladın.')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('max')).toBe('60');
    fireEvent.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(input.value).toBe('60');
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '75 dk' }));
    expect(input.value).toBe('75');
    expect(screen.getByText('Kaydedersen hedefe 40 dk kalacak.')).toBeTruthy();
    expect(onSaveGoal).not.toHaveBeenCalled();
    fireEvent.click(save);
    await screen.findByText('Hedef güncellendi.');
    expect(onSaveGoal).toHaveBeenCalledExactlyOnceWith(75);
  });

  it('validates integer minutes, preserves a failed goal change and shows successful saving', async () => {
    const onSaveGoal = vi.fn().mockRejectedValueOnce(new Error('Değişiklik kaydedilemedi.')).mockResolvedValueOnce(undefined);
    const { container } = render(<ProgressPanel summary={summary} error={null} onRefresh={vi.fn()} onSaveGoal={onSaveGoal} onClose={vi.fn()} />);
    const field = screen.getByRole('spinbutton', { name: 'Günlük hedef (dk)' }) as HTMLInputElement;
    const form = container.querySelector('form')!;

    fireEvent.change(field, { target: { value: '10.5' } });
    fireEvent.submit(form);
    expect(screen.getByRole('alert').textContent).toBe('5 ile 600 arasında tam dakika gir.');
    expect(onSaveGoal).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: '600' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
    expect(onSaveGoal).toHaveBeenCalledExactlyOnceWith(600);
    expect(field.disabled).toBe(true);
    fireEvent.submit(form);
    expect(onSaveGoal).toHaveBeenCalledOnce();
    expect((await screen.findByRole('alert')).textContent).toBe('Değişiklik kaydedilemedi.');
    expect(field.value).toBe('600');

    fireEvent.click(screen.getByRole('button', { name: 'Hedefi kaydet' }));
    expect((await screen.findByRole('status')).textContent).toBe('Hedef güncellendi.');
    expect(onSaveGoal).toHaveBeenNthCalledWith(2, 600);
  });
});

describe('PeerReview', () => {
  it('offers completion only for eligible attendance and waits when progress is unavailable', () => {
    const props = { progress: null, error: null, onComplete: vi.fn(), onReview: vi.fn() };
    const { rerender } = render(<PeerReview {...props} />);

    expect(screen.getByRole('status').textContent).toBe('Tur kaydı yükleniyor…');
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<PeerReview {...props} error="Tur kaydı bulunamadı." />);
    expect(screen.getByRole('alert').textContent).toBe('Tur kaydı bulunamadı.');
    expect(screen.queryByRole('button')).toBeNull();

    rerender(<PeerReview {...props} progress={{ ...progress, eligible: false }} />);
    const eligibility = screen.getByText('Odak süresinin tamamına katıldığında turu hedefine ekleyebilirsin.');
    expect(eligibility).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('credits a completed round and allows a single positive label per peer', async () => {
    const onComplete = vi.fn().mockRejectedValueOnce('Tur şu anda kaydedilemiyor.').mockResolvedValueOnce(undefined);
    const onReview = vi.fn().mockRejectedValueOnce(new Error('Teşekkür şu anda kaydedilemiyor.')).mockResolvedValueOnce(undefined);
    render(<PeerReview progress={progress} error={null} onComplete={onComplete} onReview={onReview} />);

    expect(screen.queryByRole('group')).toBeNull();
    const save = screen.getByRole('button', { name: 'Turu kaydet' });
    fireEvent.click(save);
    expect((screen.getByRole('button', { name: 'Kaydediliyor…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((await screen.findByRole('alert')).textContent).toBe('Tur şu anda kaydedilemiyor.');
    fireEvent.click(save);
    const credits = await screen.findByRole('status');
    expect(credits.textContent).toBe('25 dk odak süresi kaydedildi.');
    expect(onComplete).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Turu kaydet' })).toBeNull();

    expect(screen.getByText('Teşekkür gönderildi')).toBeTruthy();
    const options = screen.getByRole('group', { name: 'Öğrenci A için teşekkür' });
    expect(screen.queryByRole('group', { name: 'Öğrenci B için teşekkür' })).toBeNull();
    fireEvent.click(within(options).getByRole('button', { name: 'Odaklı' }));
    expect((within(options).getByRole('button', { name: 'Yardımsever' }) as HTMLButtonElement).disabled).toBe(true);
    expect((await screen.findByRole('alert')).textContent).toBe('Teşekkür şu anda kaydedilemiyor.');
    fireEvent.click(within(options).getByRole('button', { name: 'Yardımsever' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Öğrenci A için teşekkür' })).toBeNull());
    expect(onReview.mock.calls).toEqual([['first-peer', 'focused'], ['first-peer', 'helpful']]);
    expect(screen.getAllByText('Teşekkür gönderildi')).toHaveLength(2);
  });

  it('shows a server-recorded round without offering to count it again', () => {
    render(<PeerReview progress={{ ...progress, completed: true, peers: [] }} error={null} onComplete={vi.fn()} onReview={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toBe('25 dk odak süresi kaydedildi.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
