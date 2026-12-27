import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AccessDialog } from './access-dialog';
import { accessError } from './access-error';

type InviteDialogProps = {
  invite: {
    id: string;
    name: string;
    subject: string;
    capacity: number;
    requiresPassword: boolean;
  };
  onJoin: (password: string) => Promise<void>;
  onClose: () => void;
};

export function InviteDialog({ invite, onJoin, onClose }: InviteDialogProps) {
  const errorId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const joinRef = useRef<HTMLButtonElement>(null);
  const joining = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (error && !busy) passwordRef.current?.focus({ preventScroll: true });
  }, [busy, error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (joining.current) return;
    joining.current = true;
    const form = event.currentTarget;
    const password = invite.requiresPassword ? String(new FormData(form).get('roomPassword') ?? '') : '';
    form.reset();
    setError(null);
    setBusy(true);

    try {
      await onJoin(password);
      if (form.isConnected) onClose();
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
          <h3>{invite.name}</h3>
          <p>{invite.subject} · {invite.capacity} kişilik</p>
        </div>
        {invite.requiresPassword && (
          <label className="room-field">
            <span>Oda parolası</span>
            <Input
              name="roomPassword" type="password" ref={passwordRef} autoComplete="off" required disabled={busy}
              aria-describedby={error ? errorId : undefined}
            />
          </label>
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
