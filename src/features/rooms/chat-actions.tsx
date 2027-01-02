import { useRef, useState } from 'react';
import { Ban, Check, Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AccessDialog } from './access-dialog';
import type { ChatMessage } from './rooms-contract';

type ChatActionsProps = {
  message: ChatMessage;
  reported: boolean;
  busy: boolean;
  onReport: () => void;
  onBlock: () => void;
};

export function ChatActions({ message, reported, busy, onReport, onBlock }: ChatActionsProps) {
  const [action, setAction] = useState<'report' | 'block' | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const reporting = action === 'report';
  const close = () => setAction(null);

  return (
    <>
      <div className="break-chat-moderation">
        <Button
          type="button" variant="ghost" size="icon"
          disabled={busy || reported}
          title={reported ? 'Bildirildi' : 'Mesajı bildir'}
          aria-label={reported ? 'Bildirildi' : `${message.senderLabel} adlı kullanıcının mesajını bildir`}
          aria-haspopup="dialog"
          onClick={() => setAction('report')}
        >
          {reported ? <Check aria-hidden="true" /> : <Flag aria-hidden="true" />}
        </Button>
        <Button
          type="button" variant="ghost" size="icon"
          disabled={busy}
          title="Kullanıcıyı engelle"
          aria-label={`${message.senderLabel} adlı kullanıcıyı engelle`}
          aria-haspopup="dialog"
          onClick={() => setAction('block')}
        >
          <Ban aria-hidden="true" />
        </Button>
      </div>
      {action && (
        <AccessDialog
          title={reporting ? 'Mesajı bildir' : 'Kullanıcıyı engelle'}
          initialFocus={cancel}
          busy={busy}
          onClose={close}
        >
          <div className="break-chat-preview">
            <bdi>{message.senderLabel}</bdi>
            <blockquote dir="auto" tabIndex={0}>{message.body}</blockquote>
          </div>
          <p className="break-chat-effect">
            {reporting
              ? 'Bu mesaj incelenmek üzere yöneticilere gönderilir. Göndereni engellemezsin.'
              : 'Bu kişinin mesajları tüm odalarda senden gizlenir. Engeli mola sohbetinden kaldırabilirsin.'}
          </p>
          <div className="room-modal-actions break-chat-confirm">
            <Button ref={cancel} type="button" className="room-button room-button-quiet" onClick={close}>
              Vazgeç
            </Button>
            <Button
              type="button"
              className="room-button room-button-primary"
              disabled={busy || (reporting && reported)}
              onClick={() => {
                close();
                if (reporting) onReport();
                else onBlock();
              }}
            >
              {reporting ? <Flag aria-hidden="true" /> : <Ban aria-hidden="true" />}
              {reporting ? 'Bildir' : 'Engelle'}
            </Button>
          </div>
        </AccessDialog>
      )}
    </>
  );
}
