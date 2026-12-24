'use client';

import { Download } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { AccountData, RoomsGateway } from '../rooms/rooms-gateway';

type SessionStatus = 'checking' | 'unavailable' | 'signed-out' | 'signed-in' | 'failed';
type DownloadStatus = 'idle' | 'preparing' | 'started' | 'failed';
type Connection = {
  gateway: RoomsGateway;
  accountId?: string | null;
  revision: number;
  request?: AbortController;
};

function saveAccountSummary(data: AccountData) {
  const link = document.createElement('a');
  const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);

  try {
    link.href = url;
    link.download = 'etut-hesap-verileri.json';
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }
}

export function AccountDataDownload() {
  const titleId = useId();
  const section = useRef<HTMLElement>(null);
  const activeConnection = useRef<Connection | null>(null);
  const [session, setSession] = useState<SessionStatus>('checking');
  const [download, setDownload] = useState<DownloadStatus>('idle');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const gateway = getRoomsGateway();
    if (!gateway) {
      const timer = window.setTimeout(() => setSession('unavailable'), 0);
      return () => window.clearTimeout(timer);
    }

    const connection: Connection = { gateway, revision: 0 };
    activeConnection.current = connection;
    let suspended = false;

    function updateAccount(accountId: string | null | undefined) {
      if (activeConnection.current !== connection) return;
      connection.accountId = accountId;
      connection.revision++;
      connection.request?.abort();
      connection.request = undefined;
      setDownload('idle');
      if (accountId === undefined) setSession('checking');
      else setSession(accountId ? 'signed-in' : 'signed-out');
    }

    function verifyAccount() {
      const revision = connection.revision;
      const stillCurrent = () => !suspended && activeConnection.current === connection && connection.revision === revision;
      void connection.gateway.getAccount().then((account) => {
        if (stillCurrent()) updateAccount(account?.id ?? null);
      }).catch(() => {
        if (stillCurrent()) setSession('failed');
      });
    }

    const unsubscribe = gateway.subscribeAccount((account) => {
      const accountId = account?.id ?? null;
      if (!suspended && connection.accountId !== accountId) updateAccount(accountId);
    });

    function suspend(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = true;
      updateAccount(undefined);
    }

    function restore(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = false;
      updateAccount(undefined);
      verifyAccount();
    }

    verifyAccount();
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', restore);

    return () => {
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', restore);
      activeConnection.current = null;
      connection.request?.abort();
      unsubscribe();
    };
  }, [attempt]);

  async function exportSummary() {
    const connection = activeConnection.current;
    if (!connection?.accountId || connection.request) return;

    const request = new AbortController();
    const revision = connection.revision;
    const stillCurrent = () =>
      !request.signal.aborted && section.current?.isConnected &&
      activeConnection.current === connection && connection.revision === revision;

    connection.request = request;
    setDownload('preparing');

    try {
      const data = await connection.gateway.getAccountData(connection.accountId, request.signal);
      if (!stillCurrent()) return;
      saveAccountSummary(data);
      setDownload('started');
    } catch {
      if (stillCurrent()) setDownload('failed');
    } finally {
      if (stillCurrent()) connection.request = undefined;
    }
  }

  return (
    <section id="hesap-verileri" className="privacy-download" aria-labelledby={titleId} ref={section}>
      <Card>
        <CardHeader>
          <h2 id={titleId}>Hesap verisi özeti</h2>
          <CardDescription>Hesap bilgilerin, varsa günlük hedefin ve en son tamamladığın 100 çalışma turu.</CardDescription>
        </CardHeader>
        <CardContent className="privacy-download-actions">
          {session === 'checking' && <p role="status">Oturum kontrol ediliyor…</p>}
          {session === 'unavailable' && <p role="status">Hesap verisi indirme şu anda kullanılamıyor.</p>}
          {session === 'failed' && (
            <>
              <p role="alert" className="privacy-download-error">Oturum bilgisi yüklenemedi.</p>
              <Button type="button" variant="outline" onClick={() => {
                setSession('checking');
                setAttempt(previous => previous + 1);
              }}>
                Tekrar dene
              </Button>
            </>
          )}
          {session === 'signed-out' && (
            <>
              <p>Hesap verilerini indirmek için giriş yap.</p>
              <Button asChild variant="outline"><Link href="/giris">Giriş yap</Link></Button>
            </>
          )}
          {session === 'signed-in' && (
            <>
              <Button type="button" onClick={() => { void exportSummary(); }} disabled={download === 'preparing'}>
                <Download size={16} aria-hidden="true" /> Verilerimi indir
              </Button>
              {download === 'preparing' && <p role="status">Hesap verileri hazırlanıyor…</p>}
              {download === 'started' && <p role="status">JSON dosyasının indirilmesi başlatıldı.</p>}
              {download === 'failed' && <p role="alert" className="privacy-download-error">Hesap verileri indirilemedi. Tekrar dene.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
