import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, Ref } from 'react';
import { accessError } from './access-error';
import type { ChatFeed } from './rooms-gateway';
import './break-chat.css';

type BreakChatProps = {
  ref?: Ref<HTMLElement>;
  accountId: string;
  open: boolean;
  feed: ChatFeed | null;
  error: string | null;
  onSend: (body: string, messageId: string) => Promise<void>;
  onReport: (id: string) => Promise<void>;
  onBlock: (userId: string, blocked: boolean) => Promise<void>;
};

const maxMessageLength = 500;
const timeFormat = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' });

export function BreakChat({ ref, accountId, open, feed, error, onSend, onReport, onBlock }: BreakChatProps) {
  const titleId = useId();
  const draftId = useId();
  const countId = useId();
  const sendErrorId = useId();
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const followLog = useRef(true);
  const sendInFlight = useRef(false);
  const retryIds = useRef(new Map<string, string>());
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [moderating, setModerating] = useState(false);
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [moderationNotice, setModerationNotice] = useState<string | null>(null);
  const [reported, setReported] = useState(() => new Set<string>());

  const body = draft.trim();
  const characterCount = [...body].length;
  const tooLong = characterCount > maxMessageLength;
  const blockedUsers = feed?.blockedUsers ?? [];
  const blockedIds = new Set(blockedUsers.map(user => user.id));
  const messages = feed?.messages.filter(message => !blockedIds.has(message.senderId)) ?? [];
  const lastMessageId = messages.at(-1)?.id;

  useEffect(() => {
    if (!open) {
      followLog.current = true;
      return;
    }

    const element = log.current;
    if (element && followLog.current) element.scrollTop = element.scrollHeight;
  }, [lastMessageId, open]);

  useEffect(() => {
    if (open && sendError && !sending) composer.current?.focus({ preventScroll: true });
  }, [open, sendError, sending]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!open || sendInFlight.current || !body || tooLong) return;
    sendInFlight.current = true;
    setSending(true);
    setSendError(null);

    try {
      const id = retryIds.current.get(body) ?? crypto.randomUUID();
      retryIds.current.set(body, id);
      await onSend(body, id);
      retryIds.current.delete(body);
      setDraft('');
    } catch (error) {
      setSendError(accessError(error, 'Mesaj gönderilemedi. Tekrar dene.'));
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  async function moderate(action: () => Promise<void>, notice: string) {
    if (!open || moderating) return;
    setModerating(true);
    setModerationError(null);
    setModerationNotice(null);

    try {
      await action();
      setModerationNotice(notice);
    } catch (error) {
      setModerationError(accessError(error, 'İşlem tamamlanamadı. Tekrar dene.'));
    } finally {
      setModerating(false);
    }
  }

  function report(id: string) {
    void moderate(async () => {
      await onReport(id);
      setReported(previous => new Set(previous).add(id));
    }, 'Mesaj bildirildi.');
  }

  function block(userId: string, blocked: boolean) {
    void moderate(
      () => onBlock(userId, blocked),
      blocked ? 'Kullanıcı engellendi.' : 'Kullanıcının engeli kaldırıldı.',
    );
  }

  return (
    <section ref={ref} tabIndex={-1} className="break-chat" aria-labelledby={titleId}>
      <h2 id={titleId}>Mola sohbeti</h2>
      {!open ? (
        <p className="break-chat-muted">Sohbet molada açılır.</p>
      ) : (
        <>
          {error && <p className="room-error" role="alert">{error}</p>}
          {!feed && !error && <p className="break-chat-muted" role="status">Mesajlar yükleniyor…</p>}
          <div
            ref={log}
            className="break-chat-log"
            role="log"
            aria-label="Mola mesajları"
            aria-relevant="additions text"
            tabIndex={messages.length ? 0 : undefined}
            onScroll={event => {
              const element = event.currentTarget;
              followLog.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 32;
            }}
          >
            {feed && messages.length === 0 && <p className="break-chat-muted">Henüz mesaj yok.</p>}
            {messages.length > 0 && (
              <ol role="list">
                {messages.map(message => {
                  const own = message.senderId === accountId;
                  const wasReported = reported.has(message.id);
                  const date = new Date(message.createdAt);
                  return (
                    <li className={own ? 'break-chat-message break-chat-own' : 'break-chat-message'} key={message.id}>
                      <div className="break-chat-meta">
                        <strong>{own ? 'Sen' : message.senderLabel}</strong>
                        {!Number.isNaN(date.getTime()) && <time dateTime={message.createdAt}>{timeFormat.format(date)}</time>}
                      </div>
                      <p>{message.body}</p>
                      {!own && (
                        <div className="break-chat-moderation">
                          <button
                            type="button"
                            disabled={moderating || wasReported}
                            aria-label={wasReported ? undefined : `${message.senderLabel} adlı kullanıcının mesajını bildir`}
                            onClick={() => report(message.id)}
                          >
                            {wasReported ? 'Bildirildi' : 'Bildir'}
                          </button>
                          <button
                            type="button"
                            disabled={moderating}
                            aria-label={`${message.senderLabel} adlı kullanıcıyı engelle`}
                            onClick={() => block(message.senderId, true)}
                          >
                            Engelle
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {blockedUsers.length > 0 && (
            <details className="break-chat-blocked">
              <summary>Engellenen kullanıcılar ({blockedUsers.length})</summary>
              <ul role="list">
                {blockedUsers.map(user => (
                  <li key={user.id}>
                    <span>{user.label}</span>
                    <button
                      type="button"
                      disabled={moderating}
                      aria-label={`${user.label} adlı kullanıcının engelini kaldır`}
                      onClick={() => block(user.id, false)}
                    >
                      Engeli kaldır
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {moderationError && <p className="room-error" role="alert">{moderationError}</p>}
          {moderationNotice && <p className="break-chat-muted" role="status">{moderationNotice}</p>}

          <form className="break-chat-composer" onSubmit={submit} aria-busy={sending}>
            <label htmlFor={draftId}>Mesaj</label>
            <textarea
              id={draftId}
              ref={composer}
              rows={2}
              aria-describedby={sendError ? `${countId} ${sendErrorId}` : countId}
              aria-invalid={tooLong}
              value={draft}
              disabled={sending}
              onChange={event => {
                setDraft(event.target.value);
                setSendError(null);
              }}
            />
            {sendError && <p id={sendErrorId} className="room-error" role="alert">{sendError}</p>}
            <div className="break-chat-composer-actions">
              <span id={countId} className={tooLong ? 'room-error' : 'break-chat-muted'}>
                {characterCount} / {maxMessageLength} karakter
              </span>
              <button className="room-button room-button-primary" type="submit" disabled={sending || !body || tooLong}>
                {sending ? 'Gönderiliyor…' : 'Gönder'}
              </button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
