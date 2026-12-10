'use client';

import { KeyRound, ShieldCheck } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { accessError } from '../rooms/access-error';

type TotpEnrollment = { factorId: string; secret: string; qrCode: string };
type AdminMfaPanelProps = {
  factorId?: string;
  pendingFactorId?: string;
  onEnroll: (pendingFactorId?: string) => Promise<TotpEnrollment>;
  onVerify: (factorId: string, code: string) => Promise<void>;
  onCancel?: (factorId: string) => Promise<void>;
};

const qrPrefix = 'data:image/svg+xml;utf-8,';

export function AdminMfaPanel({ factorId, pendingFactorId, onEnroll, onVerify, onCancel }: AdminMfaPanelProps) {
  const headingId = useId();
  const codeId = useId();
  const codeInput = useRef<HTMLInputElement>(null);
  const actionLock = useRef(false);
  const [action, setAction] = useState<'enroll' | 'verify' | 'cancel' | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [cancellingFactor, setCancellingFactor] = useState<string | null>(null);
  const [clearedPendingId, setClearedPendingId] = useState<string>();
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setup = factorId ? null : enrollment;
  const activeFactor = factorId ?? setup?.factorId;
  const restartFactorId = pendingFactorId !== clearedPendingId ? pendingFactorId : undefined;
  const qrCode = setup?.qrCode.startsWith(qrPrefix) ? setup.qrCode : null;
  const busy = action !== null;

  useEffect(() => {
    if (activeFactor && !busy && !verified) codeInput.current?.focus({ preventScroll: true });
  }, [activeFactor, busy, verified]);

  async function run(kind: 'enroll' | 'verify' | 'cancel', perform: () => Promise<void>, fallback: string) {
    if (actionLock.current) return;
    actionLock.current = true;
    setError(null);
    setAction(kind);

    try {
      await perform();
    } catch (reason) {
      setError(accessError(reason, fallback));
    } finally {
      actionLock.current = false;
      setAction(null);
    }
  }

  function enroll() {
    void run('enroll', async () => {
      const pending = await onEnroll(restartFactorId);
      if (restartFactorId) setClearedPendingId(restartFactorId);
      setEnrollment(pending);
    }, 'İki adımlı doğrulama kurulamadı. Tekrar dene.');
  }

  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeFactor || verified || actionLock.current) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get('code') ?? '').trim();
    if (!/^[0-9]{6}$/.test(code)) {
      setError('Doğrulama uygulamandaki altı haneli kodu gir.');
      return;
    }

    form.reset();
    void run('verify', async () => {
      await onVerify(activeFactor, code);
      setEnrollment(null);
      setVerified(true);
    }, 'Kod doğrulanamadı. Uygulamadaki güncel kodla tekrar dene.');
  }

  function cancel() {
    const pendingId = setup?.factorId ?? cancellingFactor;
    if (!pendingId || actionLock.current) return;
    void run('cancel', async () => {
      setEnrollment(null);
      setCancellingFactor(pendingId);
      await onCancel?.(pendingId);
      if (pendingFactorId === pendingId) setClearedPendingId(pendingId);
      setCancellingFactor(null);
    }, 'Kurulum iptal edilemedi. Tekrar dene.');
  }

  return (
    <Card className="w-full max-w-lg" role="region" aria-labelledby={headingId}>
      <CardHeader className="gap-2.5">
        <h1 id={headingId} className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <ShieldCheck className="shrink-0 text-primary" size={24} aria-hidden="true" />
          İki adımlı doğrulama
        </h1>
        <CardDescription>
          {activeFactor
            ? 'Doğrulama uygulamandaki güncel kodla yönetim paneline geç.'
            : restartFactorId
              ? 'Yarım kalan kurulumun yerine yeni bir doğrulama anahtarı oluştur.'
              : 'Yönetim paneline erişmek için doğrulama uygulamanı hesabına bağla.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {error && <p className="admin-error" role="alert">{error}</p>}

        {verified ? (
          <p className="admin-notice" role="status">Doğrulama tamamlandı.</p>
        ) : activeFactor ? (
          <>
            {setup && (
              <div className="grid justify-items-start gap-3 rounded-lg border bg-background/45 p-3">
                <p className="text-sm text-muted-foreground">
                  {qrCode
                    ? 'Doğrulama uygulamanda yeni bir hesap aç ve QR kodunu tara.'
                    : 'Doğrulama uygulamanda yeni bir hesap aç ve kurulum anahtarını gir.'}
                </p>
                {qrCode && (
                  <Image
                    src={qrCode}
                    alt="Doğrulama uygulaması için kurulum QR kodu"
                    width={208}
                    height={208}
                    unoptimized
                    className="h-auto max-w-full rounded-md bg-white p-2"
                  />
                )}
                <details className="w-full min-w-0 text-sm">
                  <summary className="w-fit cursor-pointer text-primary">Kurulum anahtarını göster</summary>
                  <code className="mt-2 block rounded-md border bg-secondary px-2 py-1.5 [overflow-wrap:anywhere]">{setup.secret}</code>
                </details>
              </div>
            )}

            <form className="grid gap-3" onSubmit={verify} onChange={() => setError(null)} aria-busy={action === 'verify'}>
              <div className="grid gap-1.5">
                <Label htmlFor={codeId}>Altı haneli doğrulama kodu</Label>
                <Input
                  ref={codeInput}
                  id={codeId}
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  disabled={busy}
                  className="max-w-[13rem] font-mono tracking-[0.2em]"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={busy}>
                  <KeyRound aria-hidden="true" /> {action === 'verify' ? 'Doğrulanıyor…' : 'Doğrula'}
                </Button>
                {setup && <Button type="button" variant="outline" onClick={cancel} disabled={busy}>Vazgeç</Button>}
              </div>
            </form>
          </>
        ) : cancellingFactor ? (
          <Button type="button" variant="outline" className="w-fit" onClick={cancel} disabled={busy}>
            {action === 'cancel' ? 'İptal ediliyor…' : 'İptali tekrar dene'}
          </Button>
        ) : (
          <Button type="button" className="w-fit" onClick={enroll} disabled={busy}>
            <KeyRound aria-hidden="true" />
            {action === 'enroll' ? 'Hazırlanıyor…' : (restartFactorId ? 'Kurulumu yeniden başlat' : 'Doğrulamayı kur')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
