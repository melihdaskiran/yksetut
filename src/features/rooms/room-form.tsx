import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { validateRoom } from './model';
import type { RoomInput } from './model';
import './rooms.css';

type CreateRoomFormProps = {
  onCreate: (input: RoomInput) => void;
  onClose: () => void;
};

const presets = [
  { value: 'classic', workMinutes: 25, breakMinutes: 5 },
  { value: 'steady', workMinutes: 40, breakMinutes: 10 },
  { value: 'long', workMinutes: 50, breakMinutes: 10 },
] as const;

export function CreateRoomForm({ onCreate, onClose }: CreateRoomFormProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [preset, setPreset] = useState<string>(presets[0].value);
  const [error, setError] = useState<string | null>(null);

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

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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

    const validationError = validateRoom(input);
    if (validationError) {
      setError(validationError);
      return;
    }
    onCreate(input);
  }

  return (
    <dialog
      ref={dialogRef}
      className="room-modal"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form className="room-modal-content" onSubmit={submit} onChange={() => setError(null)}>
        <div className="room-modal-header">
          <h2 id={titleId}>Oda oluştur</h2>
          <button className="room-close-button" type="button" aria-label="Kapat" onClick={onClose}>
            ×
          </button>
        </div>

        <label className="room-field">
          <span>Oda adı</span>
          <input ref={nameRef} name="name" required minLength={2} maxLength={80} placeholder="Gece matematik etüdü" />
        </label>
        <div className="room-form-grid">
          <label className="room-field">
            <span>Ders veya konu</span>
            <input name="subject" required placeholder="Matematik" />
          </label>
          <label className="room-field">
            <span>Kapasite</span>
            <input name="capacity" type="number" min={2} max={50} step={1} defaultValue={6} required />
          </label>
        </div>

        <fieldset className="room-field room-fieldset">
          <legend>Görünürlük</legend>
          <div className="room-choice-group">
            <label className="room-choice">
              <input type="radio" name="visibility" value="public" defaultChecked />
              <span>Herkese açık</span>
            </label>
            <label className="room-choice">
              <input type="radio" name="visibility" value="private" />
              <span>Özel</span>
            </label>
          </div>
        </fieldset>

        <fieldset className="room-field room-fieldset">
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
              <input name="workMinutes" type="number" min={5} max={120} step={1} defaultValue={25} required />
            </label>
            <label className="room-field">
              <span>Mola (dk)</span>
              <input name="breakMinutes" type="number" min={1} max={30} step={1} defaultValue={5} required />
            </label>
          </div>
        )}

        {error && <p className="room-error" role="alert">{error}</p>}
        <div className="room-modal-actions">
          <button className="room-button room-button-quiet" type="button" onClick={onClose}>Vazgeç</button>
          <button className="room-button room-button-primary" type="submit">Odayı oluştur</button>
        </div>
      </form>
    </dialog>
  );
}
