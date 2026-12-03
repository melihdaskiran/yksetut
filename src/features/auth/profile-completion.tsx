'use client';

import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { accessError } from '../rooms/access-error';
import { ProfileFields } from './profile-fields';
import { readProfileInput } from './profile-model';
import type { ProfileInput } from './profile-model';
import './auth-page.css';
import './profile-fields.css';

type ProfileCompletionProps = {
  onComplete: (input: ProfileInput) => Promise<void>;
};

export function ProfileCompletion({ onComplete }: ProfileCompletionProps) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved'>('ready');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== 'ready') return;

    setError(null);
    try {
      const profile = readProfileInput(new FormData(event.currentTarget));
      setStatus('saving');
      await onComplete(profile);
      setStatus('saved');
    } catch (reason) {
      setError(accessError(reason, 'Profil kaydedilemedi. Tekrar dene.'));
      setStatus('ready');
    }
  }

  return (
    <main className="profile-completion" aria-labelledby={headingId}>
      <Card className="profile-completion-card">
        <div className="auth-heading">
          <h1 id={headingId} ref={heading} tabIndex={-1}>Profilini tamamla</h1>
          <p>Çalışma salonuna katılmak için kullanıcı adını ve yaşını kaydet.</p>
        </div>
        <form className="auth-form" onSubmit={submit} onChange={() => setError(null)} aria-busy={status === 'saving'}>
          <ProfileFields disabled={status !== 'ready'} />
          {error && <p className="auth-error" role="alert">{error}</p>}
          {status === 'saved' && <p className="auth-notice" role="status">Profil kaydedildi.</p>}
          <Button className="auth-submit" type="submit" disabled={status !== 'ready'}>
            {status === 'saving' ? 'Kaydediliyor…' : 'Kaydet ve salona geç'} <ArrowRight size={17} aria-hidden="true" />
          </Button>
        </form>
      </Card>
    </main>
  );
}
