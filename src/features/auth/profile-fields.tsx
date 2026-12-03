import { ArrowUpRight } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { privacyAcknowledgementRequired } from './profile-model';
import './profile-fields.css';

type ProfileFieldsProps = {
  disabled?: boolean;
};

export function ProfileFields({ disabled = false }: ProfileFieldsProps) {
  const usernameHintId = useId();
  const privacyId = useId();
  const privacyErrorId = useId();
  const privacyControl = useRef<HTMLButtonElement>(null);
  const [privacyInvalid, setPrivacyInvalid] = useState(false);

  return (
    <div className="profile-fields">
      <div className="profile-fields-row">
        <label className="auth-field">
          <span>Kullanıcı adı</span>
          <Input
            name="username"
            type="text"
            required
            pattern={String.raw`\s*[A-Za-z0-9_]{3,24}\s*`}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby={usernameHintId}
            disabled={disabled}
          />
        </label>
        <label className="auth-field">
          <span>Yaş</span>
          <Input
            name="age"
            type="number"
            inputMode="numeric"
            min={1}
            max={120}
            step={1}
            required
            disabled={disabled}
          />
        </label>
        <p id={usernameHintId} className="profile-field-hint">3–24 karakter. İngilizce harf, rakam veya alt çizgi (_).</p>
      </div>

      <div className="profile-privacy" onInvalid={(event) => {
        // Radix validates its hidden input, so send focus to the visible checkbox.
        event.preventDefault();
        setPrivacyInvalid(true);
        privacyControl.current?.focus();
      }}>
        <Checkbox
          name="privacyAcknowledged"
          id={privacyId}
          ref={privacyControl}
          required
          disabled={disabled}
          aria-invalid={privacyInvalid || undefined}
          aria-describedby={privacyInvalid ? privacyErrorId : undefined}
          onCheckedChange={(checked) => {
            if (checked === true) setPrivacyInvalid(false);
          }}
        />
        <div className="profile-privacy-copy">
          <label htmlFor={privacyId}>Kişisel verilerin işlenmesine ilişkin aydınlatma metnini okudum.</label>
          <a href="/gizlilik" target="_blank" rel="noopener noreferrer" aria-label="Aydınlatma metnini aç (yeni sekme)">
            Aydınlatma metnini aç <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </div>
        {privacyInvalid && <p id={privacyErrorId} className="profile-privacy-error" role="alert">{privacyAcknowledgementRequired}</p>}
      </div>
    </div>
  );
}
