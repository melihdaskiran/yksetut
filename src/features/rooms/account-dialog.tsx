import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode, RefObject } from 'react';
import './rooms.css';
import './account.css';

type AuthMode = 'sign-in' | 'sign-up';

type AccountDialogProps = {
  onAuthenticate: (mode: AuthMode, email: string, password: string) => Promise<'signed-in' | 'confirm-email'>;
  onClose: () => void;
};

type AccessDialogProps = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy: boolean;
  initialFocus: RefObject<HTMLElement | null>;
};

export function AccessDialog({ title, onClose, children, busy, initialFocus }: AccessDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    initialFocus.current?.focus({ preventScroll: true });

    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [initialFocus]);

  return (
    <dialog
      className="room-modal access-dialog"
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={event => {
        if (!busy && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="room-modal-content">
        <div className="room-modal-header">
          <h2 id={titleId}>{title}</h2>
          <button className="room-close-button" type="button" aria-label="Kapat" onClick={onClose} disabled={busy}>
            ×
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function accessError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  return fallback;
}

export function AccountDialog({ onAuthenticate, onClose }: AccountDialogProps) {
  const emailRef = useRef<HTMLInputElement>(null);
  const confirmationButtonRef = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<AuthMode>('sign-in');
  const [email, setEmail] = useState('');
  const [confirmationAddress, setConfirmationAddress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signingUp = mode === 'sign-up';

  useEffect(() => {
    const input = confirmationAddress ? confirmationButtonRef.current : emailRef.current;
    input?.focus({ preventScroll: true });
  }, [confirmationAddress]);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const address = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    setError(null);
    setBusy(true);

    try {
      const result = await onAuthenticate(mode, address, password);
      if (result === 'confirm-email') {
        setConfirmationAddress(address);
      } else {
        onClose();
      }
    } catch (error) {
      setError(accessError(error, 'Hesap işlemi tamamlanamadı. Tekrar dene.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccessDialog title="ETÜT hesabı" onClose={onClose} busy={busy} initialFocus={emailRef}>
      {confirmationAddress ? (
        <div className="access-form">
          <div className="access-confirmation" role="status">
            <strong>E-postanı onayla</strong>
            <p><b>{confirmationAddress}</b> adresine gönderilen bağlantıyı aç. Ardından giriş yapabilirsin.</p>
          </div>
          <div className="room-modal-actions">
            <button
              className="room-button room-button-primary"
              type="button"
              ref={confirmationButtonRef}
              onClick={() => {
                switchMode('sign-in');
                setConfirmationAddress(null);
              }}
            >
              Girişe dön
            </button>
          </div>
        </div>
      ) : (
        <form className="access-form" onSubmit={submit} onChange={() => setError(null)} aria-busy={busy}>
          <div className="access-modes" role="group" aria-label="Hesap işlemi">
            <button type="button" aria-pressed={!signingUp} disabled={busy} onClick={() => switchMode('sign-in')}>
              Giriş
            </button>
            <button type="button" aria-pressed={signingUp} disabled={busy} onClick={() => switchMode('sign-up')}>
              Kayıt
            </button>
          </div>
          <label className="room-field">
            <span>E-posta</span>
            <input name="email" type="email" autoComplete="email" ref={emailRef} value={email} onChange={event => setEmail(event.target.value)} required disabled={busy} />
          </label>
          <label className="room-field">
            <span>Parola</span>
            <input
              key={mode}
              name="password"
              type="password"
              autoComplete={signingUp ? 'new-password' : 'current-password'}
              minLength={signingUp ? 6 : undefined}
              required
              disabled={busy}
            />
          </label>
          {error && <p className="room-error" role="alert">{error}</p>}
          <div className="room-modal-actions">
            <button className="room-button room-button-primary" type="submit" disabled={busy}>
              {busy ? 'Bekleniyor…' : signingUp ? 'Hesap oluştur' : 'Giriş yap'}
            </button>
          </div>
        </form>
      )}
    </AccessDialog>
  );
}
