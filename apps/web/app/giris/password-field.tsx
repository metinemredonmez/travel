'use client';
// Şifre alanı: göster ve gizle düğmesi, alan hatası ve şifre yöneticisi için doğru `autocomplete` (PWD-01: yapıştırma serbest).
import { useState } from 'react';
import { useCopy } from '../auth-page';
import { PASSWORD_MAX } from '../../lib/login-form';

export function PasswordField({ id, value, onChange, fresh = false, invalid, describedBy }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Yeni şifre yazılıyor: tarayıcı kayıtlı şifreyi doldurmaz, yenisini önerir. */
  fresh?: boolean;
  invalid: boolean;
  describedBy?: string;
}) {
  const t = useCopy();
  const [shown, setShown] = useState(false);
  return (
    <span className="ap-password">
      <input
        id={id}
        name={id}
        type={shown ? 'text' : 'password'}
        autoComplete={fresh ? 'new-password' : 'current-password'}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={PASSWORD_MAX}
        required
        {...(invalid ? { 'aria-invalid': true } : {})}
        {...(describedBy ? { 'aria-describedby': describedBy } : {})}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="link ap-reveal" aria-pressed={shown} aria-controls={id} aria-label={t('Şifreyi göster', 'Show password')} onClick={() => setShown((v) => !v)}>
        {shown ? t('Gizle', 'Hide') : t('Göster', 'Show')}
      </button>
    </span>
  );
}
