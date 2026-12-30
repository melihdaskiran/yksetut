'use client';

import Image from 'next/image';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowRight, Eye, EyeOff, Layers3, MailCheck, MailWarning, Compass } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { themeStyle, useEtutTheme } from '../theme';
import { accessError } from '../rooms/access-error';
import { getRoomsGateway } from '../rooms/rooms-gateway';
import type { RoomsGateway } from '../rooms/rooms-gateway';
import { accountPath, readInvite, salonPath } from './auth-navigation';
import { ConfirmationRequest, useEmailCooldown } from './confirmation-request';
import { EmailDeliveryError } from './email-delivery';
import { FloorPlan } from './floor-plan';
import { ProfileFields } from './profile-fields';
import { readProfileInput } from './profile-model';
import './auth-page.css';

type AuthMode = 'sign-in' | 'sign-up' | 'forgot' | 'reset';
type AuthPageProps = { mode: AuthMode };
type Recovery = { accountId: string; revision: number; lifetime: AbortController };
type Gate =
  | { status: 'checking' | 'unconfigured' | 'redirecting' }
  | { status: 'ready'; recovery?: Recovery }
  | { status: 'invalid-recovery'; fromLink: boolean }
  | { status: 'failed'; message: string };
type Confirmation = { kind: 'sign-up'; email: string } | { kind: 'forgot' } | { kind: 'reset'; accountId: string };

const content: Record<AuthMode, { heading: string; description: string; action: string }> = {
  'sign-in': {
    heading: 'Giriş yap',
    description: '',
    action: 'Giriş yap',
  },
  'sign-up': {
    heading: 'Hesap oluştur',
    description: 'Kayıttan sonra e-postana gelen bağlantıyla hesabını onayla.',
    action: 'Hesap oluştur',
  },
  forgot: {
    heading: 'Şifreni mi unuttun?',
    description: 'Şifreni yenilemek için hesabına ait e-posta adresini gir.',
    action: 'Yenileme bağlantısı gönder',
  },
  reset: {
    heading: 'Yeni şifre belirle',
    description: 'ETÜT hesabın için yeni bir şifre seç.',
    action: 'Şifreyi güncelle',
  },
};

export function AuthPage({ mode }: AuthPageProps) {
  const router = useRouter();
  const search = useSearchParams();
  const inviteToken = readInvite(search.toString());
  const theme = useEtutTheme();
  const invalidLink = mode === 'sign-in' && search.get('onay') === 'gecersiz';
  const next = salonPath(inviteToken);
  const signIn = accountPath('/giris', inviteToken);
  const signUp = accountPath('/uye-ol', inviteToken);
  const forgot = accountPath('/sifremi-unuttum', inviteToken);
  const resetting = mode === 'reset';
  const signingUp = mode === 'sign-up';
  const asksPassword = mode !== 'forgot';
  const copy = content[mode];
  const headingId = useId();
  const passwordId = useId();
  const passwordHintId = useId();
  const gatewayRef = useRef<RoomsGateway | null>(null);
  const recheckAccount = useRef<(() => void) | null>(null);
  const recoveryCallback = useRef(false);
  const recoveryRevision = useRef(0);
  const recoveryScope = useRef<Recovery | null>(null);
  const recoverySubmission = useRef<Recovery | null>(null);
  const redirected = useRef(false);
  const [gate, setGate] = useState<Gate>({ status: 'checking' });
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const cooldown = useEmailCooldown(signingUp || mode === 'sign-in');
  const paused = gate.status === 'ready' && (signingUp || mode === 'forgot') && cooldown.seconds > 0;
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goToSalon = useCallback(() => {
    if (redirected.current) return;
    redirected.current = true;
    setGate({ status: 'redirecting' });
    router.replace(next);
  }, [next, router]);

  useEffect(() => {
    let active = true;
    let suspended = false;
    let requestVersion = 0;
    let scheduled: number | undefined;

    // Capture the callback attempt before the provider consumes the fragment.
    // The verified recovery event and account authorize the form.
    if (resetting) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const query = new URLSearchParams(window.location.search);
      recoveryCallback.current ||= fragment.get('type') === 'recovery' || fragment.has('error') || query.has('code') || query.has('error');
    }
    const gateway = getRoomsGateway();
    gatewayRef.current = gateway;

    function closeRecoveryScope() {
      const recovery = recoveryScope.current;
      recoveryScope.current = null;
      recoverySubmission.current = null;
      recovery?.lifetime.abort();
    }

    function resetRecoveryForm(recovery: Recovery | null) {
      closeRecoveryScope();
      recoveryScope.current = recovery;
      setBusy(false);
      setReveal(false);
      setError(null);
      setGate(recovery ? { status: 'checking' } : { status: 'invalid-recovery', fromLink: recoveryCallback.current });
    }

    async function checkAccount() {
      if (!active || suspended) return;
      const version = ++requestVersion;
      const recovery = recoveryScope.current;
      try {
        const account = await (gateway ? gateway.getAccount() : Promise.resolve(null));
        if (!active || suspended || version !== requestVersion) return;

        if (!gateway) {
          setGate({ status: 'unconfigured' });
        } else if (resetting) {
          if (recovery && recovery === recoveryScope.current && recovery.accountId === account?.id) {
            setGate({ status: 'ready', recovery });
          } else {
            resetRecoveryForm(null);
          }
        } else if (account) {
          goToSalon();
        } else if (!redirected.current) {
          setGate({ status: 'ready' });
        }
      } catch (error) {
        if (!active || suspended || version !== requestVersion || redirected.current) return;
        setGate({ status: 'failed', message: accessError(error, 'Oturum kontrol edilemedi. Tekrar dene.') });
      }
    }

    function scheduleCheck() {
      if (!active || suspended) return;
      // Supabase notifies listeners inside its auth lock; verify after it releases.
      requestVersion += 1;
      if (scheduled !== undefined) return;
      scheduled = window.setTimeout(() => {
        scheduled = undefined;
        void checkAccount();
      }, 0);
    }
    recheckAccount.current = scheduleCheck;

    const unsubscribeRecovery = resetting ? gateway?.subscribeRecovery(accountId => {
      if (!active || suspended) return;
      recoveryCallback.current = true;
      setConfirmation(null);
      resetRecoveryForm({ accountId, revision: ++recoveryRevision.current, lifetime: new AbortController() });
      scheduleCheck();
    }) : undefined;
    const unsubscribeAccount = gateway?.subscribeAccount(account => {
      if (!active || suspended) return;
      if (resetting) {
        if (recoveryScope.current && recoveryScope.current.accountId !== account?.id) resetRecoveryForm(null);
        setConfirmation(previous => previous?.kind === 'reset' && previous.accountId !== account?.id ? null : previous);
      }
      scheduleCheck();
    });

    function clearRecoveryPage() {
      requestVersion++;
      if (scheduled !== undefined) window.clearTimeout(scheduled);
      scheduled = undefined;
      setConfirmation(null);
      resetRecoveryForm(null);
    }

    function onPageHide(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = true;
      // Drop the form, including any revealed password, before the history entry freezes.
      flushSync(clearRecoveryPage);
    }

    function onPageShow(event: PageTransitionEvent) {
      if (!event.persisted) return;
      suspended = false;
      clearRecoveryPage();
    }

    if (resetting) {
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('pageshow', onPageShow);
    }
    void checkAccount();

    return () => {
      active = false;
      closeRecoveryScope();
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      if (scheduled !== undefined) window.clearTimeout(scheduled);
      unsubscribeRecovery?.();
      unsubscribeAccount?.();
      gatewayRef.current = null;
      recheckAccount.current = null;
    };
  }, [goToSalon, resetting]);

  async function requestConfirmation(email: string, invite: string | null | undefined) {
    const gateway = gatewayRef.current;
    if (!gateway || redirected.current) throw new Error('Oturumu kontrol edip tekrar dene.');
    await gateway.resendConfirmation(email, invite);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const gateway = gatewayRef.current;
    if (gate.status !== 'ready' || !gateway || busy || paused) return;
    const recovery = gate.recovery;
    if (resetting && (!recovery || recoveryScope.current !== recovery || recoverySubmission.current === recovery)) return;
    const data = new FormData(event.currentTarget);
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    setError(null);
    setUnconfirmedEmail(null);

    if (resetting && password !== data.get('passwordAgain')) {
      setError('Şifreler eşleşmiyor.');
      return;
    }

    setBusy(true);
    setReveal(false);
    if (recovery) recoverySubmission.current = recovery;
    try {
      if (mode === 'forgot') {
        await gateway.requestPasswordReset(email, inviteToken);
        setConfirmation({ kind: 'forgot' });
      } else if (mode === 'reset') {
        if (!recovery) return;
        const signal = recovery.lifetime.signal;
        await gateway.updatePassword(recovery.accountId, password, signal);
        if (signal.aborted || recoveryScope.current !== recovery) return;
        recoveryScope.current = null;
        setConfirmation({ kind: 'reset', accountId: recovery.accountId });
      } else {
        const result = mode === 'sign-up'
          ? await gateway.authenticate(mode, email, password, inviteToken, readProfileInput(data))
          : await gateway.authenticate(mode, email, password, inviteToken);
        if (result === 'signed-in') goToSalon();
        else {
          cooldown.pause();
          setConfirmation({ kind: 'sign-up', email });
        }
      }
    } catch (error) {
      if (!recovery || recoveryScope.current === recovery) {
        if (error instanceof EmailDeliveryError) {
          if (error.reason === 'rate-limit') cooldown.pause();
          if (error.reason === 'unconfirmed' && mode === 'sign-in') setUnconfirmedEmail(email);
        }
        setError(accessError(error, 'İşlem tamamlanamadı. Tekrar dene.'));
      }
    } finally {
      if (!recovery || recoverySubmission.current === recovery) {
        recoverySubmission.current = null;
        setBusy(false);
      }
    }
  }

  const confirmationEmail = confirmation?.kind === 'sign-up' ? confirmation.email : unconfirmedEmail;
  const resend = confirmationEmail && gate.status === 'ready' && (
    <ConfirmationRequest
      key={confirmationEmail}
      email={confirmationEmail}
      inviteToken={inviteToken}
      request={requestConfirmation}
      cooldown={cooldown}
      disabled={busy}
    />
  );
  const formDisabled = gate.status !== 'ready' || busy;
  const showForm = !confirmation && gate.status !== 'redirecting' && gate.status !== 'failed' &&
    (resetting ? gate.status === 'ready' : true);

  return (
    <div className="auth-shell" style={themeStyle(theme)}>
      <header className="auth-header">
        <Link href={next} className="auth-brand" aria-label="ETÜT salonu">
          <span className="auth-brand-mark" aria-hidden="true"><Layers3 size={21} /></span>
          <span>ETÜT<span className="auth-accent">.</span></span>
        </Link>
        <Link href={next} className="auth-back"><ArrowLeft size={15} aria-hidden="true" /> Salona dön</Link>
      </header>

      <main className="auth-layout">
        <div className="auth-studio" aria-hidden="true">
          <Image src="/etut-desk.webp" alt="" fill sizes="(max-width: 780px) 1px, (max-width: 1200px) 52vw, 590px" />
          <FloorPlan />
          <div className="auth-studio-brand"><Compass size={19} /> Gece Haritası</div>
        </div>
        <Card className="auth-panel" role="region" aria-labelledby={headingId}>
          <div className="auth-panel-inner">
            <div className="auth-heading">
              <h1 id={headingId}>{copy.heading}</h1>
              {!confirmation && copy.description && <p>{copy.description}</p>}
            </div>

            {invalidLink && gate.status === 'ready' && !unconfirmedEmail && (
              <div className="auth-link-help" role="status">
                <MailWarning size={21} aria-hidden="true" />
                <div>
                  <strong>Onay bağlantısı geçersiz</strong>
                  <p>Bağlantı kullanılmış veya süresi dolmuş olabilir. Giriş yapmayı dene. Hesabın hâlâ onay bekliyorsa yeni bağlantı isteyebilirsin.</p>
                </div>
              </div>
            )}

            {gate.status === 'checking' && (
              <p className="auth-notice" role="status">{resetting ? 'Yenileme bağlantısı doğrulanıyor…' : 'Oturum kontrol ediliyor…'}</p>
            )}
            {gate.status === 'redirecting' && <p className="auth-notice" role="status">Salona geçiliyor…</p>}
            {gate.status === 'unconfigured' && (
              <p className="auth-notice" role="status">Hesap bağlantısı henüz kurulmadı. Salondaki örnek odaları inceleyebilirsin.</p>
            )}
            {gate.status === 'failed' && (
              <>
                <p className="auth-error" role="alert">{gate.message}</p>
                <Button
                  type="button"
                  className="auth-submit"
                  onClick={() => {
                    setGate({ status: 'checking' });
                    recheckAccount.current?.();
                  }}
                >
                  Tekrar dene <ArrowRight size={17} aria-hidden="true" />
                </Button>
                {mode === 'sign-in' && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setReveal(false);
                      setError(null);
                      setGate({ status: 'ready' });
                    }}
                  >
                    E-posta ve şifreyle giriş yap
                  </Button>
                )}
              </>
            )}
            {gate.status === 'invalid-recovery' && !confirmation && (
              <>
                <p className="auth-error" role="alert">
                  {gate.fromLink
                    ? 'Bu şifre yenileme bağlantısı doğrulanamadı. Yeni bir bağlantı iste.'
                    : 'Şifreni yenilemek için e-postandaki yenileme bağlantısını aç.'}
                </p>
                <Button asChild className="auth-submit"><Link href={forgot}>Yeni bağlantı iste <ArrowRight size={17} aria-hidden="true" /></Link></Button>
              </>
            )}

            {showForm && (
              <form
                key={gate.status === 'ready' ? gate.recovery?.revision : undefined}
                className="auth-form" onSubmit={submit} aria-busy={busy} onChange={() => { setError(null); setUnconfirmedEmail(null); }}
              >
                {!resetting && (
                  <label className="auth-field">
                    <span>E-posta</span>
                    <Input
                      name="email"
                      type="email"
                      autoComplete={mode === 'sign-in' ? 'username' : 'email'}
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      disabled={formDisabled}
                    />
                  </label>
                )}
                {asksPassword && (
                  <div className="auth-field">
                    <Label htmlFor={passwordId}>{resetting ? 'Yeni şifre' : 'Şifre'}</Label>
                    <span className="auth-password-input">
                      <Input
                        id={passwordId}
                        name="password"
                        type={reveal ? 'text' : 'password'}
                        autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
                        aria-describedby={signingUp || resetting ? passwordHintId : undefined}
                        minLength={signingUp || resetting ? 6 : undefined}
                        autoCapitalize="none"
                        spellCheck={false}
                        required
                        disabled={formDisabled}
                      />
                      <Button
                        type="button"
                        variant="ghost" size="icon" className="auth-password-toggle"
                        aria-label="Şifreyi göster"
                        aria-pressed={reveal}
                        title={reveal ? 'Şifreyi gizle' : 'Şifreyi göster'}
                        disabled={formDisabled}
                        onClick={() => setReveal(shown => !shown)}
                      >
                        {reveal ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                      </Button>
                    </span>
                  </div>
                )}
                {(signingUp || resetting) && <p className="auth-password-hint" id={passwordHintId}>En az 6 karakter kullan.</p>}
                {resetting && (
                  <label className="auth-field">
                    <span>Yeni şifreyi doğrula</span>
                    <Input name="passwordAgain" type="password" autoComplete="new-password" required disabled={formDisabled} />
                  </label>
                )}
                {mode === 'sign-in' && <Link href={forgot} className="auth-forgot">Şifremi unuttum</Link>}
                {signingUp && <ProfileFields disabled={formDisabled} />}
                {error && <p className="auth-error" role="alert">{error}</p>}
                <Button className="auth-submit" type="submit" disabled={formDisabled || paused}>
                  {busy ? 'Bekleniyor…' : paused ? `Tekrar dene (${cooldown.seconds} sn)` : copy.action} <ArrowRight size={17} aria-hidden="true" />
                </Button>
                {resend}
              </form>
            )}

            {confirmation && (
              <>
                <div className="auth-confirmation" role="status">
                  <MailCheck size={23} aria-hidden="true" />
                  {confirmation.kind === 'sign-up' ? (
                    <div>
                      <strong>E-postanı onayla</strong>
                      <p><b>{confirmation.email}</b> adresine gelen onay bağlantısını aç. E-posta yoksa spam klasörünü kontrol et. Hesabın zaten onaylıysa giriş yapabilirsin.</p>
                    </div>
                  ) : confirmation.kind === 'forgot' ? (
                    <div>
                      <strong>E-postanı kontrol et</strong>
                      <p>Bu adresle bir hesap varsa şifre yenileme bağlantısı gönderildi.</p>
                    </div>
                  ) : (
                    <div>
                      <strong>Şifren güncellendi</strong>
                      <p>Yeni şifrenle ETÜT hesabına giriş yapabilirsin.</p>
                    </div>
                  )}
                </div>
                {resend}
                <Button asChild className="auth-submit"><Link href={confirmation.kind === 'reset' ? next : signIn}>
                  {confirmation.kind === 'reset' ? 'Salona geç' : 'Girişe dön'} <ArrowRight size={17} aria-hidden="true" />
                </Link></Button>
              </>
            )}

            {!confirmation && gate.status !== 'redirecting' && (
              <nav className="auth-navigation" aria-label="Hesap seçenekleri">
                {mode === 'sign-in' ? (
                  <p>Hesabın yok mu? <Link href={signUp}>Üye ol</Link></p>
                ) : (
                  <Link href={signIn}>Girişe dön</Link>
                )}
              </nav>
            )}
          </div>
        </Card>
      </main>
    </div>
  );
}
