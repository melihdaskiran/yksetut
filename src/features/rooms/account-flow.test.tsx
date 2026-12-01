// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountDialog } from './account-dialog';
import { InviteDialog } from './invite-dialog';
import { CreateRoomForm } from './room-form';

const dialogPrototype = HTMLDialogElement.prototype;
const dialogMethods = ['showModal', 'close'] as const;
const originalMethods = dialogMethods.map(method => Object.getOwnPropertyDescriptor(dialogPrototype, method));

beforeEach(() => {
  Object.defineProperties(dialogPrototype, {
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
  dialogMethods.forEach((method, index) => {
    const descriptor = originalMethods[index];
    if (descriptor) Object.defineProperty(dialogPrototype, method, descriptor);
    else Reflect.deleteProperty(dialogPrototype, method);
  });
});

describe('AccountDialog', () => {
  it('opens on sign-in, forwards the password unchanged, and waits for authentication', async () => {
    const onClose = vi.fn();
    const onAuthenticate = vi.fn().mockRejectedValueOnce(new Error('Hatalı giriş.')).mockResolvedValueOnce('signed-in');
    render(<AccountDialog onAuthenticate={onAuthenticate} onClose={onClose} />);

    const dialog = screen.getByRole('dialog', { name: 'ETÜT hesabı' });
    const email = screen.getByRole('textbox', { name: 'E-posta' });
    expect(document.activeElement).toBe(email);
    fireEvent.change(email, { target: { value: ' user@example.com ' } });
    fireEvent.change(screen.getByLabelText('Parola'), { target: { value: ' örnek parola ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));

    expect(onAuthenticate).toHaveBeenCalledExactlyOnceWith('sign-in', 'user@example.com', ' örnek parola ');
    expect((screen.getByRole('button', { name: 'Bekleniyor…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();

    expect((await screen.findByRole('alert')).textContent).toBe('Hatalı giriş.');
    fireEvent.click(screen.getByRole('button', { name: 'Giriş yap' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('keeps sign-up confirmation visible and brings the email back into sign-in', async () => {
    const onClose = vi.fn();
    const onAuthenticate = vi.fn().mockResolvedValue('confirm-email');
    render(<AccountDialog onAuthenticate={onAuthenticate} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: 'Kayıt' }));
    const email = screen.getByRole('textbox', { name: 'E-posta' });
    fireEvent.change(email, { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText('Parola'), { target: { value: 'örnek parola' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hesap oluştur' }));

    expect(onAuthenticate).toHaveBeenCalledExactlyOnceWith('sign-up', 'user@example.com', 'örnek parola');
    expect((await screen.findByRole('status')).textContent).toContain('user@example.com');
    expect(onClose).not.toHaveBeenCalled();
    const returnButton = screen.getByRole('button', { name: 'Girişe dön' });
    expect(document.activeElement).toBe(returnButton);
    fireEvent.click(returnButton);
    const signInEmail = screen.getByRole('textbox', { name: 'E-posta' }) as HTMLInputElement;
    expect(signInEmail.value).toBe('user@example.com');
    expect(document.activeElement).toBe(signInEmail);
    expect((screen.getByLabelText('Parola') as HTMLInputElement).value).toBe('');
  });
});

describe('InviteDialog', () => {
  const invite = { id: 'room-1', name: 'Gece etüdü', subject: 'Fizik', capacity: 6, requiresPassword: false };

  it('joins a passwordless invite only after an explicit action', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<InviteDialog invite={invite} onJoin={onJoin} onClose={onClose} />);

    expect(screen.getByRole('heading', { name: 'Gece etüdü' })).toBeTruthy();
    expect(screen.getByText('Fizik · 6 kişilik')).toBeTruthy();
    expect(screen.queryByLabelText('Oda parolası')).toBeNull();
    expect(onJoin).not.toHaveBeenCalled();
    const joinButton = screen.getByRole('button', { name: 'Odaya katıl' });
    expect(document.activeElement).toBe(joinButton);
    fireEvent.click(joinButton);
    expect(onJoin).toHaveBeenCalledExactlyOnceWith('');
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('keeps a password-protected invite open on rejection and lets the student retry', async () => {
    const onJoin = vi.fn().mockRejectedValueOnce('Oda şifresi yanlış.').mockResolvedValueOnce(undefined);
    const onClose = vi.fn();
    render(<InviteDialog invite={{ ...invite, requiresPassword: true }} onJoin={onJoin} onClose={onClose} />);

    const password = screen.getByLabelText('Oda parolası');
    expect(document.activeElement).toBe(password);
    fireEvent.change(password, { target: { value: 'yanlış' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odaya katıl' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Oda şifresi yanlış.');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(password, { target: { value: ' ğüç ' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Odaya katıl' }));
    expect(onJoin).toHaveBeenNthCalledWith(2, ' ğüç ');
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('can close a dialog before starting a join', () => {
    const onJoin = vi.fn();
    const onClose = vi.fn();
    render(<InviteDialog invite={invite} onJoin={onJoin} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Özel oda daveti' });
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onJoin).not.toHaveBeenCalled();
  });
});

describe('CreateRoomForm connected mode', () => {
  it('validates optional private room passwords by byte length and reports a rejected create', async () => {
    const onCreate = vi.fn().mockRejectedValueOnce({ code: 'unknown' }).mockResolvedValueOnce(undefined);
    render(<CreateRoomForm onCreate={onCreate} onClose={vi.fn()} allowInvitePassword />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Oda adı' }), { target: { value: 'Gece etüdü' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Ders veya konu' }), { target: { value: 'Fizik' } });
    expect(screen.queryByLabelText(/Oda parolası/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Özel' }));
    const password = screen.getByLabelText(/Oda parolası/);

    fireEvent.change(password, { target: { value: 'ğü' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));
    expect(screen.getByRole('alert').textContent).toMatch(/6.*72/);
    expect(onCreate).not.toHaveBeenCalled();

    fireEvent.change(password, { target: { value: 'ğüç' } });
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));
    expect(onCreate).toHaveBeenCalledExactlyOnceWith({
      name: 'Gece etüdü',
      subject: 'Fizik',
      capacity: 6,
      visibility: 'private',
      workMinutes: 25,
      breakMinutes: 5,
      password: 'ğüç',
    });
    expect((screen.getByRole('button', { name: 'Oluşturuluyor…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((await screen.findByRole('alert')).textContent).toBe('Oda oluşturulamadı. Tekrar dene.');

    fireEvent.click(screen.getByRole('radio', { name: 'Herkese açık' }));
    expect(screen.queryByLabelText(/Oda parolası/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Odayı oluştur' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Odayı oluştur' })).toBeTruthy());
    expect(onCreate.mock.calls[1][0]).not.toHaveProperty('password');
  });
});
