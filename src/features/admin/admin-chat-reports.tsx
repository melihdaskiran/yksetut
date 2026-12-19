'use client';

import { ArrowLeft, ArrowRight, MessageSquareWarning, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { accessError, AdminAccessDeniedError } from '../rooms/access-error';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { ChatReport, ChatReportCursor, ChatReportDecision, ChatReports, ChatReportStatus } from './admin-model';
import './admin-chat-reports.css';

type Query = { status: ChatReportStatus; cursors: (ChatReportCursor | null)[] };

const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const decisionLabels: Record<ChatReportDecision, string> = { violation: 'İhlal', no_action: 'İşlem gerekmez' };
const reviewNotices: Record<ChatReportDecision, string> = {
  violation: 'Mesaj sohbetten gizlendi.',
  no_action: 'Bildirim kararı kaydedildi.',
};
const initialQuery: Query = { status: 'pending', cursors: [null] };

function ReportDate({ value }: { value: string }) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return <span>Tarih bilgisi yok</span>;
  return <time dateTime={value}>{dateFormat.format(date)}</time>;
}

function ReportItem({ report, busy, saving, onReview }: {
  report: ChatReport;
  busy: boolean;
  saving: boolean;
  onReview?: (messageId: string, decision: ChatReportDecision) => void;
}) {
  const headingId = useId();
  const hidden = report.review?.decision === 'violation';
  return (
    <article className="admin-chat-report" aria-labelledby={headingId} aria-busy={saving}>
      <div className="admin-chat-report-heading">
        <h3 id={headingId}><bdi>{report.roomName}</bdi></h3>
        <Badge variant="outline">{report.reporterCount.toLocaleString('tr-TR')} bildirim</Badge>
      </div>
      <dl className="admin-chat-report-meta">
        <div><dt>Gönderen</dt><dd><bdi>{report.senderLabel}</bdi></dd></div>
        <div><dt>Gönderim</dt><dd><ReportDate value={report.sentAt} /></dd></div>
      </dl>
      <p className="admin-chat-report-message" dir="auto">{report.message}</p>
      {report.review ? (
        <div className="admin-chat-report-actions">
          <Badge variant={hidden ? 'destructive' : 'secondary'}>
            {decisionLabels[report.review.decision]}
            {hidden && ' · Sohbetten gizlendi'}
          </Badge>
          <span>İncelenme <ReportDate value={report.review.reviewedAt} /></span>
        </div>
      ) : onReview && (
        <div className="admin-chat-report-actions">
          <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={() => onReview(report.messageId, 'violation')}>İhlal olarak işaretle ve gizle</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onReview(report.messageId, 'no_action')}>İşlem gerekmez</Button>
          {saving && <span>Kaydediliyor…</span>}
        </div>
      )}
    </article>
  );
}

type AdminChatReportsProps = { accountId: string; onAccessDenied: (error: AdminAccessDeniedError) => void };

function ReportQueue({ accountId, onClose, onAccessDenied }: AdminChatReportsProps & { onClose: () => void }) {
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState<ChatReports | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const latestQuery = useRef<Query>(initialQuery);
  const readVersion = useRef(0);
  const mutation = useRef(false);
  const mounted = useRef(false);
  const invalidateReads = useCallback(() => { readVersion.current++; }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const readPage = useCallback(async (target: Query) => {
    const revision = ++readVersion.current;
    setLoading(true);
    setLoadError('');

    try {
      const gateway = getRoomsGateway();
      if (!gateway) throw new Error('Yönetim bağlantısı bulunamadı.');
      const result = await gateway.listAdminChatReports(accountId, target.status, target.cursors.at(-1) ?? null);
      if (revision === readVersion.current) setPage(result);
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof AdminAccessDeniedError) {
        onAccessDenied(reason);
        return;
      }
      if (revision === readVersion.current) {
        setPage(null);
        setLoadError(accessError(reason, 'Sohbet bildirimleri yüklenemedi.'));
      }
    } finally {
      if (revision === readVersion.current) setLoading(false);
    }
  }, [accountId, onAccessDenied]);

  useEffect(() => {
    const scheduled = window.setTimeout(() => { void readPage(query); }, 0);
    return () => {
      window.clearTimeout(scheduled);
      invalidateReads();
    };
  }, [invalidateReads, query, readPage]);

  function navigate(next: Query) {
    latestQuery.current = next;
    invalidateReads();
    setPage(null);
    setLoading(true);
    setLoadError('');
    setReviewError('');
    setNotice('');
    setQuery(next);
  }

  function switchStatus(status: ChatReportStatus) {
    if (latestQuery.current.status !== status) navigate({ status, cursors: [null] });
  }

  async function review(messageId: string, decision: ChatReportDecision) {
    const startedFrom = latestQuery.current;
    if (startedFrom.status !== 'pending' || mutation.current || loading) return;
    mutation.current = true;
    setSaving(messageId);
    setReviewError('');
    setNotice('');

    try {
      const gateway = getRoomsGateway();
      if (!gateway) throw new Error('Yönetim bağlantısı bulunamadı.');
      const saved = await gateway.reviewAdminChatReport(accountId, messageId, decision);
      if (mounted.current) {
        setNotice(saved.decision === decision
          ? reviewNotices[decision]
          : `Bildirim daha önce “${decisionLabels[saved.decision]}” kararıyla incelendi.`);
        await readPage(latestQuery.current);
      }
    } catch (reason) {
      if (!mounted.current) return;
      if (reason instanceof AdminAccessDeniedError) {
        onAccessDenied(reason);
      } else if (latestQuery.current === startedFrom) {
        setReviewError(accessError(reason, 'Bildirim incelenemedi. Tekrar dene.'));
      }
    } finally {
      mutation.current = false;
      if (mounted.current) setSaving(null);
    }
  }

  const hasPrevious = query.cursors.length > 1;
  const nextCursor = page?.nextCursor;
  const busy = loading || saving !== null;
  const statusMessage = notice || (loading ? 'Bildirimler yükleniyor…' : '');

  return (
    <>
      <div className="admin-chat-reports-toolbar">
        <div role="group" aria-label="Sohbet bildirimi durumu" className="admin-chat-report-actions">
          <Button
            type="button" size="sm" aria-pressed={query.status === 'pending'}
            variant={query.status === 'pending' ? 'default' : 'ghost'} onClick={() => switchStatus('pending')}
          >Bekleyen</Button>
          <Button
            type="button" size="sm" aria-pressed={query.status === 'reviewed'}
            variant={query.status === 'reviewed' ? 'default' : 'ghost'} onClick={() => switchStatus('reviewed')}
          >İncelenen</Button>
        </div>
        <div className="admin-chat-report-actions">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => {
            setReviewError('');
            setNotice('');
            void readPage(query);
          }}>
            <RefreshCw aria-hidden="true" /> Bildirimleri yenile
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={saving !== null} onClick={onClose}>Bildirimleri kapat</Button>
        </div>
      </div>
      <div className="admin-chat-report-page">
        <p className="admin-chat-report-status" role="status">{statusMessage}</p>
        {loadError && <p className="admin-error" role="alert">{loadError}</p>}
        {reviewError && <p className="admin-error" role="alert">{reviewError}</p>}
        {page && page.reports.length === 0 && <p className="admin-chat-report-empty">Bu sayfada bildirim yok.</p>}
        {page && page.reports.length > 0 && (
          <ul role="list" className="admin-chat-report-list" aria-label={query.status === 'pending' ? 'Bekleyen bildirimler' : 'İncelenen bildirimler'}>
            {page.reports.map(report => (
              <li key={report.messageId}>
                <ReportItem
                  report={report}
                  busy={busy}
                  saving={saving === report.messageId}
                  onReview={query.status === 'pending' ? (id, decision) => { void review(id, decision); } : undefined}
                />
              </li>
            ))}
          </ul>
        )}
        {(hasPrevious || nextCursor) && (
          <nav className="admin-chat-report-pagination" aria-label="Bildirim sayfaları">
            <Button
              type="button" size="sm" variant="outline"
              disabled={busy || !hasPrevious}
              onClick={() => navigate({ ...query, cursors: query.cursors.slice(0, -1) })}
            >
              <ArrowLeft aria-hidden="true" /> Önceki sayfa
            </Button>
            <Button
              type="button" size="sm" variant="outline"
              disabled={busy || !nextCursor}
              onClick={() => { if (nextCursor) navigate({ ...query, cursors: [...query.cursors, nextCursor] }); }}
            >
              Sonraki sayfa <ArrowRight aria-hidden="true" />
            </Button>
          </nav>
        )}
      </div>
    </>
  );
}

export function AdminChatReports({ accountId, onAccessDenied }: AdminChatReportsProps) {
  const headingId = useId();
  const [open, setOpen] = useState(false);

  return (
    <section aria-labelledby={headingId}>
      <Card className="admin-panel">
        <CardHeader className="admin-panel-header">
          <h2 id={headingId}><MessageSquareWarning size={18} aria-hidden="true" /> Sohbet bildirimleri</h2>
        </CardHeader>
        <CardContent className="admin-chat-reports-content">
          {open ? (
            <ReportQueue accountId={accountId} onClose={() => setOpen(false)} onAccessDenied={onAccessDenied} />
          ) : (
            <Button type="button" variant="outline" onClick={() => setOpen(true)}>Bildirimleri aç</Button>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
