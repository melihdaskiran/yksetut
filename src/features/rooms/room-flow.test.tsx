// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialRooms } from './model';
import { CreateRoomForm } from './room-form';
import { StudyRoom } from './study-room';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('CreateRoomForm', () => {
  const prototype = HTMLDialogElement.prototype;
  const methods = ['showModal', 'close'] as const;
  const originalMethods = methods.map(method => Object.getOwnPropertyDescriptor(prototype, method));

  beforeEach(() => {
    Object.defineProperties(prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.setAttribute('open', '');
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.removeAttribute('open');
        },
      },
    });
  });

  afterEach(() => {
    cleanup();
    methods.forEach((method, index) => {
      const descriptor = originalMethods[index];
      if (descriptor) Object.defineProperty(prototype, method, descriptor);
      else Reflect.deleteProperty(prototype, method);
    });
  });

  it('creates a private room with a custom focus and break duration', () => {
    const onCreate = vi.fn();
    render(<CreateRoomForm onCreate={onCreate} onClose={vi.fn()} />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Oda adı' }), { target: { value: ' Gece etüdü ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ders veya konu' }), { target: { value: ' Fizik ' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Kapasite' }), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Özel' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Özel süre' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Odak (dk)' }), { target: { value: '35' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Mola (dk)' }), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));

    expect(onCreate).toHaveBeenCalledExactlyOnceWith({
      name: 'Gece etüdü',
      subject: 'Fizik',
      capacity: 10,
      visibility: 'private',
      workMinutes: 35,
      breakMinutes: 8,
    });
  });

  it('shows a validation error and clears it when the input is corrected', () => {
    const onCreate = vi.fn();
    render(<CreateRoomForm onCreate={onCreate} onClose={vi.fn()} />);

    const name = screen.getByRole('textbox', { name: 'Oda adı' });
    fireEvent.change(name, { target: { value: ' A ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ders veya konu' }), { target: { value: 'Matematik' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));

    expect(screen.getByRole('alert').textContent).toContain('Oda adı');
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: 'Sabah etüdü' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it('requests closing from the close button and the native cancel event', () => {
    const onClose = vi.fn();
    render(<CreateRoomForm onCreate={vi.fn()} onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'Oda oluştur' });
    fireEvent.click(screen.getByRole('button', { name: 'Kapat' }));
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('StudyRoom', () => {
  const room = { ...initialRooms[0], workMinutes: 5, breakMinutes: 1 };

  it('moves from focus through break and lets the student start another round or leave', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const onLeave = vi.fn();
    render(<StudyRoom room={room} onLeave={onLeave} seatLabel="Masa A3" />);

    const status = screen.getByRole('status');
    const timer = screen.getByRole('timer', { name: 'Kalan süre' });
    const progress = screen.getByRole<HTMLProgressElement>('progressbar', { name: 'Tur ilerlemesi' });
    expect(progress.max).toBe(360);
    expect(progress.value).toBe(0);
    expect(screen.getByText('Masa A3')).toBeTruthy();
    expect(status.textContent).toBe('Başlamaya hazır');
    expect(timer.textContent).toBe('05:00');

    fireEvent.click(screen.getByRole('button', { name: 'Odaklanmayı başlat' }));
    expect(status.textContent).toBe('Odaklanma');
    expect(screen.getByText('Tur 1')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(timer.textContent).toBe('04:59');
    expect(progress.value).toBe(1);

    act(() => {
      vi.setSystemTime(new Date('2026-12-01T12:05:00Z'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(status.textContent).toBe('Mola');
    expect(timer.textContent).toBe('01:00');
    expect(progress.value).toBe(300);

    act(() => {
      vi.setSystemTime(new Date('2026-12-01T12:06:00Z'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(status.textContent).toBe('Tur tamamlandı');
    expect(timer.textContent).toBe('00:00');
    expect(progress.value).toBe(360);

    fireEvent.click(screen.getByRole('button', { name: 'Yeni tur başlat' }));
    expect(status.textContent).toBe('Odaklanma');
    expect(screen.getByText('Tur 2')).toBeTruthy();
    expect(progress.value).toBe(0);
    expect(timer.textContent).toBe('05:00');

    fireEvent.click(screen.getByRole('button', { name: 'Haritaya dön' }));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('keeps rain off and announces when the browser cannot play it', () => {
    vi.stubGlobal('AudioContext', undefined);
    render(<StudyRoom room={room} onLeave={vi.fn()} />);

    const sound = screen.getByRole('button', { name: 'Yağmur sesi · Kapalı' });
    expect(sound.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(sound);

    expect(sound.getAttribute('aria-pressed')).toBe('false');
    expect(sound.hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('alert').textContent).toBe('Yağmur sesi açılamadı.');
  });
});
