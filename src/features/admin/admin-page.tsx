'use client';

import { Activity, Armchair, ArrowLeft, ChevronLeft, ChevronRight, DoorOpen, MessageSquareWarning, RefreshCw, Search, ShieldCheck, UserRoundCheck, UserRoundX, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { accessError, AdminAccessDeniedError } from '../rooms/access-error';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { Account } from '../rooms/rooms-gateway';
import { AdminChatReports } from './admin-chat-reports';
import { cancelAdminTotp, enrollAdminTotp, getAdminMfaState, verifyAdminTotp } from './admin-mfa-gateway';
import { AdminMfaPanel } from './admin-mfa-panel';
import type { AdminMember, AdminMembers, AdminSummary, ModerationEvent } from './admin-model';
import './admin.css';

const pageSize = 25;
const dateFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const metrics = [
  ['members', 'Toplam üye', UsersRound],
  ['verifiedMembers', 'Doğrulanmış üye', UserRoundCheck],
  ['bannedMembers', 'Engellenen üye', UserRoundX],
  ['rooms', 'Çalışma odası', DoorOpen],
  ['occupiedSeats', 'Dolu sandalye', Armchair],
  ['reports', 'Sohbet bildirimi', MessageSquareWarning],
] as const;
type Query = { search: string; offset: number };
type DashboardData = {
  query: Query;
  summary: AdminSummary;
  members: AdminMembers;
  audit: ModerationEvent[];
};

function AdminDashboard({ accountId, accessSignal, onAccessDenied }: {
  accountId: string;
  accessSignal: AbortSignal;
  onAccessDenied: (error: AdminAccessDeniedError) => void;
}) {
  const [query, setQuery] = useState<Query>({ search: '', offset: 0 });
  const [data, setData] = useState<DashboardData>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [updating, setUpdating] = useState(false);
  const version = useRef(0);
  const mutation = useRef(false);
  const mounted = useRef(false);
  const current = data?.query === query ? data : undefined;
  const invalidate = useCallback(() => { version.current++; }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const checkAccess = useCallback(async <T,>(request: Promise<T>) => {
    try {
      return await request;
    } catch (reason) {
      if (mounted.current && !accessSignal.aborted && reason instanceof AdminAccessDeniedError) onAccessDenied(reason);
      throw reason;
    }
  }, [accessSignal, onAccessDenied]);

  const refresh = useCallback(async () => {
    const gateway = getRoomsGateway();
    if (!gateway || !mounted.current || accessSignal.aborted) return;
    const read = ++version.current;
    try {
      const [summary, members, audit] = await Promise.all([
        checkAccess(gateway.getAdminSummary(accountId, accessSignal)),
        checkAccess(gateway.getAdminMembers(accountId, query.search, query.offset, accessSignal)),
        checkAccess(gateway.getModerationLog(accountId, accessSignal)),
      ]);
      if (accessSignal.aborted || read !== version.current) return;
      setData({ query, summary, members, audit });
      setError('');
    } catch (reason) {
      if (!accessSignal.aborted && read === version.current) {
        setData(undefined);
        setError(accessError(reason, 'Yönetim bilgileri yüklenemedi.'));
      }
    }
  }, [accountId, accessSignal, checkAccess, query]);

  useEffect(() => {
    const scheduled = window.setTimeout(() => { void refresh(); }, 0);
    return () => {
      window.clearTimeout(scheduled);
      invalidate();
    };
  }, [invalidate, refresh]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('search') ?? '').trim();
    setQuery({ search: value, offset: 0 });
  }

  async function moderate(member: AdminMember) {
    const gateway = getRoomsGateway();
    if (!gateway || accessSignal.aborted || mutation.current || member.isAdmin) return;
    mutation.current = true;
    setUpdating(true);
    setNotice('');
    const banned = !member.bannedAt;
    try {
      await checkAccess(gateway.setMemberBan(accountId, member.id, banned, accessSignal));
      if (!mounted.current || accessSignal.aborted) return;
      setNotice(banned ? 'Üyenin ETÜT erişimi engellendi.' : 'Üyenin erişim engeli kaldırıldı.');
      await refresh();
    } catch (reason) {
      if (mounted.current && !accessSignal.aborted && !(reason instanceof AdminAccessDeniedError)) {
        setError(accessError(reason, 'Üye durumu güncellenemedi.'));
      }
    } finally {
      mutation.current = false;
      if (mounted.current && !accessSignal.aborted) setUpdating(false);
    }
  }

  return (
    <>
      <div className="admin-heading">
        <div>
          <h1><ShieldCheck aria-hidden="true" /> Yönetim</h1>
          <p>ETÜT istatistikleri ve üye yönetimi</p>
        </div>
        <Button variant="outline" type="button" onClick={() => { void refresh(); }} disabled={updating}><RefreshCw aria-hidden="true" /> Yenile</Button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {!current && !error && <p role="status">Yönetim bilgileri yükleniyor…</p>}
      {current && (
        <>
          <section aria-label="Site istatistikleri">
            <dl className="admin-stat-grid">
              {metrics.map(([key, label, Icon]) => (
                <Card className="admin-stat" key={key}>
                  <dt><Icon size={14} aria-hidden="true" /> {label}</dt>
                  <dd>{current.summary[key].toLocaleString('tr-TR')}</dd>
                </Card>
              ))}
            </dl>
          </section>
          <section aria-labelledby="admin-members">
            <Card className="admin-panel">
              <CardHeader className="admin-panel-header">
                <h2 id="admin-members">Üyeler</h2>
                <form className="admin-search" onSubmit={search}>
                  <Input name="search" type="search" aria-label="E-posta veya kullanıcı adı" placeholder="E-posta veya kullanıcı adı" maxLength={160} disabled={updating} />
                  <Button type="submit" disabled={updating}><Search aria-hidden="true" /> Ara</Button>
                </form>
              </CardHeader>
              {current.members.members.length ? (
                <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="Üye tablosu">
                  <table>
                    <thead><tr><th scope="col">Hesap</th><th scope="col">Durum</th><th scope="col">Üyelik tarihi</th><th scope="col">İşlem</th></tr></thead>
                    <tbody>
                      {current.members.members.map(member => (
                        <tr key={member.id}>
                          <th scope="row"><strong>{member.username ?? 'Profil tamamlanmadı'}</strong><small>{member.email ?? 'E-posta yok'}</small></th>
                          <td>
                            <Badge variant={member.bannedAt ? 'destructive' : member.verified ? 'secondary' : 'outline'}>
                              {member.bannedAt ? 'Engelli' : member.verified ? 'Doğrulandı' : 'Onay bekliyor'}
                            </Badge>
                          </td>
                          <td>
                            {member.createdAt ? (
                              <time dateTime={member.createdAt}>{dateFormat.format(new Date(member.createdAt))}</time>
                            ) : 'Tarih bilgisi yok'}
                          </td>
                          <td>{member.isAdmin ? <Badge variant="outline">Yönetici</Badge> : (
                            <Button
                              variant={member.bannedAt ? 'secondary' : 'destructive'}
                              size="sm"
                              type="button"
                              disabled={updating}
                              aria-label={`${member.email ?? member.username ?? 'Üye'} için ${member.bannedAt ? 'engeli kaldır' : 'erişimi engelle'}`}
                              onClick={() => { void moderate(member); }}
                            >{member.bannedAt ? 'Engeli kaldır' : 'Engelle'}</Button>
                          )}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <CardContent className="admin-empty">Aramaya uygun üye bulunamadı.</CardContent>}
              <CardContent className="admin-pagination">
                <span>{current.members.total} üye</span>
                <Button type="button" variant="outline" size="sm" disabled={query.offset === 0 || updating} onClick={() => setQuery({ ...query, offset: query.offset - pageSize })}>
                  <ChevronLeft aria-hidden="true" /> Önceki
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={query.offset + pageSize >= current.members.total || updating} onClick={() => setQuery({ ...query, offset: query.offset + pageSize })}>
                  Sonraki <ChevronRight aria-hidden="true" />
                </Button>
              </CardContent>
            </Card>
          </section>
          <section aria-labelledby="admin-audit">
            <Card className="admin-panel">
              <CardHeader className="admin-panel-header">
                <h2 id="admin-audit"><Activity size={18} aria-hidden="true" /> Son işlemler</h2>
              </CardHeader>
              <CardContent className="admin-audit-content">
                {current.audit.length ? (
                  <ul role="list" className="admin-audit">
                    {current.audit.map(event => (
                      <li key={event.id}>
                        <div>
                          <p><strong>{event.member ?? 'Silinmiş hesap'}</strong></p>
                          <small>{event.admin ?? 'Silinmiş yönetici'} · <time dateTime={event.occurredAt}>{dateFormat.format(new Date(event.occurredAt))}</time></small>
                        </div>
                        <Badge variant={event.banned ? 'destructive' : 'secondary'}>{event.banned ? 'Engellendi' : 'Engel kaldırıldı'}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : <p className="admin-empty">Henüz üye işlemi yok.</p>}
              </CardContent>
            </Card>
          </section>
        </>
      )}
      <AdminChatReports accountId={accountId} accessSignal={accessSignal} onAccessDenied={onAccessDenied} />
    </>
  );
}

type AdminAccess = Awaited<ReturnType<typeof getAdminMfaState>> | { status: 'denied' } | { status: 'revoked'; message: string };
type AdminAccessSnapshot = { accountId: string; revision: number; state: AdminAccess; signal: AbortSignal };
type AdminAccountScope = { accountId: string; lifetime: AbortController };
type AdminAccountSession = { account: Account | null | undefined; scope: AdminAccountScope | null; revision: number };

export function AdminPage() {
  const [session, setSession] = useState<AdminAccountSession>({ account: undefined, scope: null, revision: 0 });
  const [access, setAccess] = useState<AdminAccessSnapshot>();
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const accountScope = useRef<AdminAccountScope | null>(null);
  const accessRequest = useRef<AbortController | null>(null);
  const { account, scope } = session;
  const accountId = account?.id;
  const mfaSignal = scope?.lifetime.signal;
  const sameAccount = accountId && access?.accountId === accountId ? access : undefined;
  const lostAccess = sameAccount?.state.status === 'revoked' ? sameAccount.state : undefined;
  const cancelAdminRequests = useCallback(() => {
    const request = accessRequest.current;
    accessRequest.current = null;
    request?.abort();
  }, []);
  const cancelMfaActions = useCallback(() => {
    const current = accountScope.current;
    accountScope.current = null;
    current?.lifetime.abort();
  }, []);

  useEffect(() => {
    const gateway = getRoomsGateway();
    let active = true;
    let suspended = false;
    let readVersion = 0;

    function showAccount(next: Account | null) {
      const changed = accountScope.current?.accountId !== next?.id;
      if (changed) {
        cancelAdminRequests();
        cancelMfaActions();
        accountScope.current = next ? { accountId: next.id, lifetime: new AbortController() } : null;
        setAccess(undefined);
        setError('');
      }
      const current = accountScope.current;
      setSession(previous => ({ account: next, scope: current, revision: previous.revision + Number(changed) }));
    }

    function readAccount() {
      if (!active || suspended) return;
      if (!gateway) {
        showAccount(null);
        return;
      }
      const read = ++readVersion;
      const isCurrent = () => active && !suspended && read === readVersion;
      void gateway.getAccount().then(next => {
        if (isCurrent()) showAccount(next);
      }).catch(reason => {
        if (isCurrent()) setError(accessError(reason, 'Oturum açılamadı.'));
      });
    }

    const scheduled = window.setTimeout(() => {
      if (readVersion === 0) readAccount();
    }, 0);
    const unsubscribe = gateway?.subscribeAccount(next => {
      if (!active || suspended) return;
      readVersion++;
      cancelAdminRequests();
      showAccount(next);
      setRevision(value => value + 1);
    });

    function clearAccount() {
      readVersion++;
      cancelAdminRequests();
      cancelMfaActions();
      setSession(previous => ({ account: undefined, scope: null, revision: previous.revision + 1 }));
      setAccess(undefined);
      setError('');
      setRevision(value => value + 1);
    }

    function onPageHide(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = true;
      // Remove member details and MFA setup material before the history entry freezes.
      flushSync(clearAccount);
    }

    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = false;
      clearAccount();
      readAccount();
    }

    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      active = false;
      cancelAdminRequests();
      cancelMfaActions();
      window.clearTimeout(scheduled);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      unsubscribe?.();
    };
  }, [attempt, cancelAdminRequests, cancelMfaActions]);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!scope || accountScope.current !== scope || !gateway || lostAccess) return;
    const { accountId } = scope;
    const controller = new AbortController();
    const signal = controller.signal;
    accessRequest.current = controller;
    const isCurrent = () => !signal.aborted && accountScope.current === scope;
    const checkAccess = async () => {
      const allowed = await gateway.isAdmin(accountId, signal);
      if (!isCurrent()) return;
      const state: AdminAccess = allowed ? await getAdminMfaState(accountId, signal) : { status: 'denied' };
      if (isCurrent()) {
        if (state.status === 'denied') cancelMfaActions();
        setError('');
        setAccess({ accountId, revision, state, signal });
      }
    };
    void checkAccess().catch(reason => {
      if (isCurrent()) setError(accessError(reason, 'Yetki kontrol edilemedi.'));
    });
    return () => {
      if (accessRequest.current === controller) accessRequest.current = null;
      controller.abort();
    };
  }, [attempt, cancelMfaActions, lostAccess, revision, scope]);

  // Returning from an authenticator app can re-emit the current session.
  const completingMfa = sameAccount?.state.status === 'challenge' || sameAccount?.state.status === 'missing';
  const current = sameAccount && (completingMfa || (sameAccount.revision === revision && !sameAccount.signal.aborted))
    ? sameAccount.state : undefined;
  const accessSignal = sameAccount?.signal;

  const onAccessDenied = useCallback((reason: AdminAccessDeniedError) => {
    if (!accessSignal || accessRequest.current?.signal !== accessSignal) return;
    cancelAdminRequests();
    setAccess(previous => previous && previous.accountId === accountId && previous.revision === revision &&
      previous.state.status === 'verified'
      ? { ...previous, state: { status: 'revoked', message: reason.message } }
      : previous);
  }, [accessSignal, accountId, cancelAdminRequests, revision]);

  function retryAccess() {
    cancelAdminRequests();
    cancelMfaActions();
    setError('');
    setAccess(undefined);
    setAttempt(value => value + 1);
  }

  async function verify(factorId: string, code: string) {
    if (!scope || accountScope.current !== scope || !mfaSignal) throw new Error('Yönetim erişimini yeniden doğrula.');
    await verifyAdminTotp(scope.accountId, factorId, code, mfaSignal);
    if (accountScope.current === scope && !mfaSignal.aborted) {
      cancelAdminRequests();
      setRevision(value => value + 1);
    }
  }

  return (
    <div className="admin-shell">
      <main className="admin-wrap">
        <Button variant="ghost" className="admin-back" asChild><Link href="/salon"><ArrowLeft aria-hidden="true" /> Etüt salonu</Link></Button>
        {lostAccess || error ? (
          <Card className="admin-access-card">
            <CardContent>
              <p className="admin-error" role="alert">{lostAccess?.message ?? error}</p>
              <Button type="button" variant="secondary" onClick={retryAccess}>Tekrar dene</Button>
            </CardContent>
          </Card>
        ) : accountId && accessSignal && current?.status === 'verified' ? (
          <AdminDashboard key={`${accountId}:${revision}`} accountId={accountId} accessSignal={accessSignal} onAccessDenied={onAccessDenied} />
        ) : accountId && mfaSignal && !mfaSignal.aborted && (current?.status === 'challenge' || current?.status === 'missing') ? (
          <AdminMfaPanel
            key={`${accountId}:${session.revision}`}
            factorId={current.status === 'challenge' ? current.factorId : undefined}
            pendingFactorId={current.status === 'missing' ? current.pendingFactorId : undefined}
            onEnroll={pendingFactorId => enrollAdminTotp(accountId, pendingFactorId, mfaSignal)}
            onVerify={verify}
            onCancel={factorId => cancelAdminTotp(accountId, factorId, mfaSignal)}
          />
        ) : account === null || current?.status === 'denied' ? (
          <Card className="admin-access-card">
            <CardContent>
              <h1>Yönetim</h1>
              <p>Bu panele yönetici hesabıyla erişebilirsin.</p>
              {account === null && <Button asChild><Link href="/giris">Giriş yap</Link></Button>}
            </CardContent>
          </Card>
        ) : <p role="status">Yönetici erişimi kontrol ediliyor…</p>}
      </main>
    </div>
  );
}
