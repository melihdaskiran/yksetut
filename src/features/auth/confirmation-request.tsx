import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { accessError } from '../rooms/access-error';
import type { RoomsGateway } from '../rooms/rooms-gateway';
import { EmailDeliveryError } from './email-delivery';

const cooldownKey = 'etut-confirmation-until';
const cooldownMs = 60_000;

function remaining(until: number) {
  const ms = until - Date.now();
  return ms > 0 && ms <= cooldownMs ? Math.ceil(ms / 1000) : 0;
}

// Remember only a deadline across signup and login in this tab, never the recipient.
function readDeadline() {
  try {
    return Number(window.sessionStorage.getItem(cooldownKey));
  } catch {
    return 0;
  }
}

// A local pause prevents repeated clicks. Supabase can enforce a longer project-wide limit.
export function useEmailCooldown(confirmation: boolean) {
  const [initial] = useState(() => confirmation ? readDeadline() : 0);
  const [seconds, setSeconds] = useState(() => remaining(initial));
  const deadline = useRef(initial);
  const waiting = seconds > 0;
  useEffect(() => {
    if (!waiting) return;
    const update = () => setSeconds(remaining(deadline.current));
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [waiting]);

  function pause() {
    deadline.current = Date.now() + cooldownMs;
    setSeconds(remaining(deadline.current));
    if (confirmation) {
      try {
        window.sessionStorage.setItem(cooldownKey, String(deadline.current));
      } catch { /* The in-memory pause still works when browser storage is unavailable. */ }
    }
  }
  return { seconds, pause };
}

type ConfirmationRequestProps = {
  email: string;
  inviteToken: string | null;
  request: RoomsGateway['resendConfirmation'];
  cooldown: ReturnType<typeof useEmailCooldown>;
  disabled: boolean;
};

export function ConfirmationRequest({ email, inviteToken, request, cooldown, disabled }: ConfirmationRequestProps) {
  const [state, setState] = useState<'idle' | 'pending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const pending = state === 'pending';

  async function resend() {
    if (inFlight.current || disabled || cooldown.seconds) return;
    inFlight.current = true;
    setState('pending');
    setError('');
    try {
      await request(email, inviteToken);
      cooldown.pause();
      setState('sent');
    } catch (cause) {
      if (cause instanceof EmailDeliveryError && cause.reason === 'rate-limit') cooldown.pause();
      setState('idle');
      setError(accessError(cause, 'Onay e-postası istenemedi.'));
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div className="auth-resend">
      {state === 'sent' && <p role="status">İstek alındı. Onay bekleyen bir hesabın varsa en yeni bağlantıyı kullan.</p>}
      {error && <p role="alert" className="auth-error">{error}</p>}
      <Button type="button" variant="outline" disabled={disabled || pending || cooldown.seconds > 0} onClick={resend}>
        {pending ? 'İsteniyor…' : 'Onay e-postasını tekrar iste'}
        {cooldown.seconds > 0 && <span>({cooldown.seconds} sn)</span>}
      </Button>
    </div>
  );
}
