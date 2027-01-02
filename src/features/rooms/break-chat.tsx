import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, Ref } from 'react';
import { ArrowDown, MessagesSquare, RefreshCw, Send, Timer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatRemaining } from './model';
import { maxMessageLength } from './rooms-contract';
import { ChatActions } from './chat-actions';
import { accessError } from './access-error';
import type { ChatFeed } from './rooms-gateway';
import './break-chat.css';

type BreakChatProps = {
  ref?: Ref<HTMLElement>;
  accountId: string;
  open: boolean;
  remainingMs: number;
  onRefresh: () => Promise<void>;
  feed: ChatFeed | null;
  error: string | null;
  onSend: (body: string, messageId: string) => Promise<void>;
  onReport: (id: string) => Promise<void>;
  onBlock: (userId: string, blocked: boolean) => Promise<void>;
};

const timeFormat = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' });

export function BreakChat({
  ref, accountId, open, remainingMs, feed, error, onRefresh, onSend, onReport, onBlock,
}: BreakChatProps) {
  const titleId = useId();
  const draftId = useId();
  const countId = useId();
  const sendErrorId = useId();
  const log = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [readingHistory, setReadingHistory] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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
  // A failed refresh may follow a moderation decision. Hide the old feed and
  // its action dialogs until a successful read, keeping the local draft intact.
  const visibleFeed = open && !error ? feed : null;
  const blockedUsers = visibleFeed?.blockedUsers ?? [];
  const blockedIds = new Set(blockedUsers.map(user => user.id));
  const messages = visibleFeed?.messages.filter(message => !blockedIds.has(message.senderId)) ?? [];
  const lastMessageId = messages.at(-1)?.id;

  useEffect(() => {
    const element = log.current;
    if (open && element && !readingHistory) element.scrollTop = element.scrollHeight;
  }, [lastMessageId, open, readingHistory]);

  useEffect(() => {
    if (open && sendError && !sending) composer.current?.focus({ preventScroll: true });
  }, [open, sendError, sending]);

  async function retry() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!visibleFeed || sendInFlight.current || !body || tooLong) return;
    sendInFlight.current = true;
    setSending(true);
    setSendError(null);

    try {
      const id = retryIds.current.get(body) ?? crypto.randomUUID();
      retryIds.current.set(body, id);
      await onSend(body, id);
      retryIds.current.delete(body);
      setReadingHistory(false);
      setDraft('');
    } catch (error) {
      setSendError(accessError(error, 'Mesaj gönderilemedi. Tekrar dene.'));
    } finally {
      sendInFlight.current = false;
      setSending(false);
    }
  }

  async function moderate(action: () => Promise<void>, notice: string) {
    if (!visibleFeed || moderating) return;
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
      <header>
        <h2 id={titleId}><MessagesSquare aria-hidden="true" size={18} />Mola sohbeti</h2>
        {open && (
          <span className="break-chat-clock" role="timer" aria-label="Kalan mola süresi" aria-live="off">
            <Timer size={16} aria-hidden="true" />{formatRemaining(remainingMs)}
          </span>
        )}
      </header>
      {!open ? (
        <p className="break-chat-muted">Sohbet molada açılır.</p>
      ) : (
        <>
          {error && (
            <div className="break-chat-retry">
              <p role="alert">{error}</p>
              <Button type="button" variant="ghost" aria-disabled={refreshing} onClick={retry}>
                <RefreshCw aria-hidden="true" />{refreshing ? 'Yenileniyor…' : 'Sohbeti yenile'}
              </Button>
            </div>
          )}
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
              setReadingHistory(element.scrollHeight - element.clientHeight - element.scrollTop > 32);
            }}
          >
            {visibleFeed && messages.length === 0 && <p className="break-chat-muted">Henüz mesaj yok.</p>}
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
                        {!own && (
                          <ChatActions
                            key={`${accountId}:${message.senderId}`}
                            message={message}
                            reported={wasReported}
                            busy={moderating}
                            onReport={() => report(message.id)}
                            onBlock={() => block(message.senderId, true)}
                          />
                        )}
                      </div>
                      <p dir="auto">{message.body}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {readingHistory && messages.length > 0 && (
            <Button type="button" variant="ghost" className="break-chat-latest" onClick={() => {
              setReadingHistory(false);
              log.current?.focus({ preventScroll: true });
            }}>
              <ArrowDown aria-hidden="true" /> Son mesaja git
            </Button>
          )}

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
            <label className="sr-only" htmlFor={draftId}>Mesaj</label>
            <textarea
              id={draftId}
              ref={composer}
              rows={2}
              placeholder="Mesaj yaz…"
              aria-keyshortcuts="Control+Enter Meta+Enter"
              onKeyDown={event => {
                if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }}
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
              <Button className="room-button room-button-primary" type="submit" disabled={!visibleFeed || sending || !body || tooLong}>
                <Send aria-hidden="true" /> {sending ? 'Gönderiliyor…' : 'Gönder'}
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
