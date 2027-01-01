import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { accessError } from './access-error';
import { validateRoom } from './model';
import type { RoomInput } from './model';
import { passwordBytes, validRoomPassword } from './room-limits';
import { RoomSetupPreview } from './room-setup-preview';
import './rooms.css';
import './room-setup.css';

type CreateRoomFormProps = {
  onCreate: (input: RoomInput) => void | Promise<void>;
  onClose: () => void;
  allowInvitePassword?: boolean;
};

const presets = [
  { value: 'classic', workMinutes: 25, breakMinutes: 5 },
  { value: 'steady', workMinutes: 40, breakMinutes: 10 },
  { value: 'long', workMinutes: 50, breakMinutes: 10 },
] as const;

function RoomPasswordField({ disabled }: { disabled: boolean }) {
  const passwordId = useId();
  const hintId = useId();
  const [password, setPassword] = useState({ bytes: 0, invalid: false });

  return (
    <div className="room-field">
      <label htmlFor={passwordId}>Oda parolası <small>İsteğe bağlı</small></label>
      <Input
        id={passwordId} name="roomPassword" type="password" autoComplete="new-password"
        aria-describedby={hintId} aria-invalid={password.invalid} disabled={disabled}
        onChange={({ currentTarget: { value } }) => {
          setPassword({ bytes: passwordBytes(value), invalid: Boolean(value) && !validRoomPassword(value) });
        }}
      />
      <small id={hintId} aria-live="polite">
        {password.bytes ? `${password.bytes} bayt · 6–72 bayt olmalı` : 'Parola eklersen davet bağlantısı tek başına yetmez.'}
      </small>
    </div>
  );
}

export function CreateRoomForm({ onCreate, onClose, allowInvitePassword = false }: CreateRoomFormProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [capacity, setCapacity] = useState(6);
  const [privateRoom, setPrivateRoom] = useState(false);
  const [preset, setPreset] = useState<string>(presets[0].value);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    nameRef.current?.focus({ preventScroll: true });

    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const duration = presets.find(option => option.value === preset);
    const input: RoomInput = {
      name: String(data.get('name') ?? '').trim(),
      subject: String(data.get('subject') ?? '').trim(),
      capacity: Number(data.get('capacity')),
      visibility: data.get('visibility') === 'private' ? 'private' : 'public',
      workMinutes: duration?.workMinutes ?? Number(data.get('workMinutes')),
      breakMinutes: duration?.breakMinutes ?? Number(data.get('breakMinutes')),
    };

    if (allowInvitePassword && input.visibility === 'private') {
      const password = String(data.get('roomPassword') ?? '');
      if (password) input.password = password;
    }

    const validationError = validateRoom(input);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError(null);
    setBusy(true);

    try {
      const pending = onCreate(input);
      if (pending) await pending;
    } catch (error) {
      setError(accessError(error, 'Oda oluşturulamadı. Tekrar dene.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="room-modal room-setup"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={event => {
        if (!busy && event.target === event.currentTarget) onClose();
      }}
    >
      <RoomSetupPreview capacity={capacity} />
      <form className="room-modal-content" onSubmit={submit} onChange={() => setError(null)} aria-busy={busy}>
        <div className="room-modal-header">
          <h2 id={titleId}>Oda oluştur</h2>
          <Button variant="ghost" size="icon" className="room-close-button" type="button" aria-label="Kapat" onClick={onClose} disabled={busy}>
            ×
          </Button>
        </div>

        <label className="room-field">
          <span>Oda adı</span>
          <Input ref={nameRef} name="name" required minLength={2} maxLength={160} placeholder="Gece matematik etüdü" disabled={busy} />
        </label>
        <div className="room-form-grid">
          <label className="room-field">
            <span>Ders veya konu</span>
            <Input name="subject" required maxLength={160} placeholder="Matematik" disabled={busy} />
          </label>
          <label className="room-field">
            <span>Kapasite</span>
            <Input name="capacity" type="number" min={2} max={50} step={1} defaultValue={6} required disabled={busy}
              onChange={event => setCapacity(event.currentTarget.valueAsNumber)} />
          </label>
        </div>

        <fieldset className="room-field room-fieldset" disabled={busy}>
          <legend>Görünürlük</legend>
          <div className="room-choice-group">
            <label className="room-choice">
              <input type="radio" name="visibility" value="public" defaultChecked onChange={() => setPrivateRoom(false)} />
              <span>Herkese açık</span>
            </label>
            <label className="room-choice">
              <input type="radio" name="visibility" value="private" onChange={() => setPrivateRoom(true)} />
              <span>Özel</span>
            </label>
          </div>
          {allowInvitePassword && (
            <small aria-live="polite">
              {privateRoom ? 'Yalnızca davet bağlantısıyla katılınır.' : 'Odan salonda görünür. Herkes katılabilir.'}
            </small>
          )}
        </fieldset>

        {allowInvitePassword && privateRoom && <RoomPasswordField disabled={busy} />}

        <fieldset className="room-field room-fieldset" disabled={busy}>
          <legend>Odak ve mola süreleri</legend>
          <div className="room-choice-group">
            {presets.map(option => (
              <label className="room-choice" key={option.value}>
                <input type="radio" name="timerPreset" value={option.value} checked={preset === option.value} onChange={() => setPreset(option.value)} />
                <span>{option.workMinutes} / {option.breakMinutes} dk</span>
              </label>
            ))}
            <label className="room-choice">
              <input type="radio" name="timerPreset" value="custom" checked={preset === 'custom'} onChange={() => setPreset('custom')} />
              <span>Özel süre</span>
            </label>
          </div>
        </fieldset>

        {preset === 'custom' && (
          <div className="room-form-grid room-form-grid-even">
            <label className="room-field">
              <span>Odak (dk)</span>
              <Input name="workMinutes" type="number" min={5} max={120} step={1} defaultValue={25} required disabled={busy} />
            </label>
            <label className="room-field">
              <span>Mola (dk)</span>
              <Input name="breakMinutes" type="number" min={1} max={30} step={1} defaultValue={5} required disabled={busy} />
            </label>
          </div>
        )}

        {error && <p className="room-error" role="alert">{error}</p>}
        <div className="room-modal-actions">
          <Button variant="outline" className="room-button room-button-quiet" type="button" onClick={onClose} disabled={busy}>Vazgeç</Button>
          <Button className="room-button room-button-primary" type="submit" disabled={busy}>
            {busy ? 'Oluşturuluyor…' : 'Odayı oluştur'}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
