import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Armchair, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AccessDialog } from './access-dialog';
import { accessError } from './access-error';
import { validRoomPassword } from './room-limits';
import type { RoomInvite } from './rooms-contract';

type InviteDialogProps = {
  invite: RoomInvite;
  onJoin: (password: string) => Promise<void>;
  onClose: () => void;
};

export function InviteDialog({ invite, onJoin, onClose }: InviteDialogProps) {
  const errorId = useId();
  const passwordId = useId();
  const [revealed, setRevealed] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const joinRef = useRef<HTMLButtonElement>(null);
  const joining = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (error && !busy) (passwordRef.current ?? joinRef.current)?.focus();
  }, [busy, error]);

  useEffect(() => {
    const field = passwordRef.current;
    const conceal = () => setRevealed(false);
    document.addEventListener('visibilitychange', conceal);
    window.addEventListener('blur', conceal);
    return () => {
      if (field) field.value = '';
      document.removeEventListener('visibilitychange', conceal);
      window.removeEventListener('blur', conceal);
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (joining.current) return;
    const form = event.currentTarget;
    const password = invite.requiresPassword ? String(new FormData(form).get('roomPassword') ?? '') : '';
    setRevealed(false);
    if (!validRoomPassword(password, 0)) {
      setError('Oda parolası en fazla 72 bayt olabilir. Türkçe harfler birden fazla bayt tutabilir.');
      return;
    }
    joining.current = true;
    form.reset();
    setError(null);
    setBusy(true);

    try {
      await onJoin(password);
    } catch (reason) {
      setError(accessError(reason, 'Odaya katılınamadı. Tekrar dene.'));
    } finally {
      joining.current = false;
      setBusy(false);
    }
  }

  return (
    <AccessDialog title="Özel oda daveti" onClose={onClose} busy={busy} initialFocus={invite.requiresPassword ? passwordRef : joinRef}>
      <form className="access-form" onSubmit={submit} onChange={() => setError(null)} aria-busy={busy}>
        <div className="invite-room-heading">
          <div>
            <h3 dir="auto">{invite.name}</h3>
            <p>{invite.subject} · {invite.capacity} kişilik</p>
          </div>
          <svg viewBox="0 0 84 86" aria-hidden="true">
            <path d="M20 72V30a22 22 0 0 1 44 0v42M5 72h74M30 72 17 85m37-13 13 13M22 80h40" fill="none" stroke="currentColor" />
            <path d="M26 71V31a16 16 0 0 1 32 0v40Z" fill="var(--room-accent)" opacity=".12" />
            <path d="M26 56q13-12 32 3v12H26Z" fill="currentColor" opacity=".32" />
            <path d="M26 65q19-13 32-8v14H26ZM45 24a9 9 0 1 0 7 14 10 10 0 0 1-7-14Z" fill="var(--room-accent)" />
            <path d="M8 34h8m-4-4v8m57-18h10m-5-5v10M33 46h4m-2-2v4" stroke="var(--room-accent)" />
          </svg>
        </div>
        <p className="invite-seat-note"><Armchair size={18} aria-hidden="true" />Katılınca ilk boş sandalyeye oturursun.</p>
        {invite.requiresPassword && (
          <div className="room-field invite-password">
            <label htmlFor={passwordId}>Oda parolası</label>
            <Input
              id={passwordId} name="roomPassword" type={revealed ? 'text' : 'password'} ref={passwordRef}
              autoComplete="off" autoCapitalize="none" spellCheck={false} required disabled={busy}
              aria-describedby={error ? errorId : undefined}
            />
            <button type="button" aria-label={revealed ? 'Parolayı gizle' : 'Parolayı göster'}
              onClick={() => setRevealed(value => !value)} disabled={busy}>
              {revealed ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        )}
        {error && <p id={errorId} className="room-error" role="alert">{error}</p>}
        <div className="room-modal-actions">
          <Button variant="outline" className="room-button room-button-quiet" type="button" onClick={onClose} disabled={busy}>Vazgeç</Button>
          <Button className="room-button room-button-primary" type="submit" disabled={busy} ref={joinRef}>
            {busy ? 'Katılınıyor…' : 'Odaya katıl'}
          </Button>
        </div>
      </form>
    </AccessDialog>
  );
}
