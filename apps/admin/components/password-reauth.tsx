'use client';
// Şifreli hesapta yeniden doğrulama (ADM-07 AC2, SES-03): şifre + doğrulayıcı kodu, sayfadan ayrılmadan. SSO hesabı
// IdP'ye gider (session.reauth). Yanlış şifre ya da kod: 401 `reauth-required`, oturum açık kalır, neden ayırt
// edilmez. Rolsüz hesap 403 alır. Şifre ve kod yalnız bu pencerenin durumunda; kapanınca silinir.
import { type FormEvent, useState } from 'react';
import { Modal } from '@/components/ingot/shell/kit';
import { ApiError, api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

const CODE = /^[0-9]{6}$/;

export function PasswordReauth({ onDone, onCancel, onSignedOut }: { onDone: () => void; onCancel: () => void; onSignedOut: (err: unknown) => void }) {
  const { m } = useI18n();
  const t = m.reauthDialog;
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (password === '' || !CODE.test(code)) {
      setError(t.missing);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.passwordReauth({ password, code });
      setPassword('');
      setCode('');
      onDone();
    } catch (err) {
      setPassword('');
      setCode('');
      setBusy(false);
      if (err instanceof ApiError && err.status === 401 && err.kind === 'reauth-required') setError(t.wrong);
      else if (err instanceof ApiError && err.status === 401) onSignedOut(err);
      else if (err instanceof ApiError && err.status === 403) setError(t.forbidden);
      else if (err instanceof ApiError && err.status === 429) setError(err.retryAfterSeconds !== null ? m.login.tooManyWait(err.retryAfterSeconds) : m.login.tooMany);
      else setError(t.failed);
    }
  };

  return (
    <Modal
      title={t.title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="ig-btn" onClick={onCancel}>{t.cancel}</button>
          <button type="submit" form="password-reauth" className="ig-primary" disabled={busy}>{busy ? m.login.working : t.submit}</button>
        </>
      }
    >
      <form id="password-reauth" noValidate className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        <p className="text-sm text-fu-body">{t.lead}</p>
        <label className="ig-label">
          {t.password}
          <input
            className="ig-field"
            type="password"
            name="password"
            autoComplete="current-password"
            maxLength={256}
            value={password}
            disabled={busy}
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="ig-label">
          {t.code}
          <input
            className="ig-field"
            type="text"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            spellCheck={false}
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
        </label>
        {error !== null && <p role="alert" className="text-sm text-fu-negative-text">{error}</p>}
      </form>
    </Modal>
  );
}
