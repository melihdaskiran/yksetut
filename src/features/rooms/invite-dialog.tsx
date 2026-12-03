import { useRef, useState } from 'react';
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
  const passwordRef = useRef<HTMLInputElement>(null);
  const joinRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const password = invite.requiresPassword ? String(data.get('roomPassword') ?? '') : '';
    setError(null);
    setBusy(true);

    try {
      await onJoin(password);
      onClose();
    } catch (error) {
      setError(accessError(error, 'Odaya katılınamadı. Tekrar dene.'));
    } finally {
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
            <Input name="roomPassword" type="password" ref={passwordRef} autoComplete="off" required disabled={busy} />
          </label>
        )}
        {error && <p className="room-error" role="alert">{error}</p>}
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
