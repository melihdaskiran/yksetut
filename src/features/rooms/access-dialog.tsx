import { useEffect, useId, useRef } from 'react';
import type { ReactNode, RefObject } from 'react';
import './rooms.css';
import './access-dialog.css';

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
