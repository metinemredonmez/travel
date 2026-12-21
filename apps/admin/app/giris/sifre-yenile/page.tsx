'use client';
// E-postayla şifre yenileme (ADM-14, `adminPasswordReset`). E-postadaki bağlantı `/giris/sifre-yenile#<token>` açar:
// token `#` parçasından bir kez okunur, adres hemen temizlenir, token yalnız bellekte durur ve yalnız düğmeye basınca
// gönderilir. Yeni şifre iki kez yazılır (PWD-01: 12–128 karakter, yaygın şifre ve hesap bilgisi sunucuda reddedilir).
// 204: şifre değişti, hesabın açık oturumları kapandı; oturum açılmaz ve doğrulayıcı (TOTP) değişmez: kullanıcı normal
// giriş yapar (şifre + kod). Geçersiz, süresi dolmuş ve kullanılmış token aynı metni alır. Fotoğraf şifremi unuttum
// sayfasınınki.
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AuthFrame, authButton } from '@/components/auth-frame';
import {
  AuthHeading, FieldError, FieldLabel, type FieldErrors, PASSWORD_MAX, PASSWORD_MIN, PasswordInput, fieldErrorsFrom,
  focusInvalid, focusTitle, inkLink, length, takeLinkToken, tooManyText,
} from '@/components/auth-form';
import { ApiError, api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

type View = 'loading' | 'ready' | 'done' | 'invalid';

export default function ResetPasswordPage() {
  const { m } = useI18n();
  const token = useRef<string | null>(null);
  const started = useRef(false);
  const [view, setView] = useState<View>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrs, setFieldErrs] = useState<FieldErrors>({});
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      token.current = takeLinkToken('/giris/sifre-yenile');
      setView(token.current === null ? 'invalid' : 'ready');
    }
    // Aynı sekmede ikinci bir bağlantı açılırsa yalnız `#` değişir, sayfa yeniden yüklenmez: yeni token alınır.
    const onHash = () => {
      const next = takeLinkToken('/giris/sifre-yenile');
      if (next === null) return;
      token.current = next;
      setView('ready');
      focusTitle();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const show = (next: View) => {
    if (next !== 'ready') token.current = null;
    setPassword('');
    setRepeat('');
    setShown(false);
    setView(next);
    focusTitle();
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (token.current === null) return show('invalid');
    const errs: Record<string, string> = {};
    if (length(password) < PASSWORD_MIN) errs['/password'] = password === '' ? m.login.fieldRequired : m.login.passwordShort;
    else if (length(password) > PASSWORD_MAX) errs['/password'] = m.login.passwordLong;
    else if (repeat !== password) errs['/repeat'] = m.login.passwordMismatch;
    setError(null);
    setFieldErrs(errs);
    if (Object.keys(errs).length > 0) {
      focusInvalid();
      return;
    }
    setBusy(true);
    try {
      await api.passwordReset({ token: token.current, password });
      show('done');
    } catch (err) {
      const fields = fieldErrorsFrom(err, m);
      if (err instanceof ApiError && (err.kind === 'invalid-token' || fields?.['/token'] !== undefined)) return show('invalid');
      setPassword('');
      setRepeat('');
      if (fields !== null) {
        setFieldErrs(fields);
        focusInvalid();
      } else if (err instanceof ApiError && err.status === 429) setError(tooManyText(err, m));
      else setError(m.login.unavailable);
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => setShown((v) => !v);
  const labels = { show: m.login.showPassword, hide: m.login.hidePassword };
  const pwInvalid = fieldErrs['/password'] !== undefined;
  const repeatInvalid = fieldErrs['/repeat'] !== undefined;

  return (
    <AuthFrame photo="sade-masa">
      <div className="flex w-full flex-col">
        {view === 'loading' && <p className="text-center text-sm text-fu-muted" role="status">{m.login.working}</p>}

        {view === 'ready' && (
          <>
            <AuthHeading title={m.login.resetTitle} lead={m.login.resetLead} />
            <form noValidate onSubmit={(e) => void submit(e)} aria-labelledby="auth-title">
              <FieldLabel htmlFor="reset-password" text={m.login.newPasswordLabel} />
              <PasswordInput id="reset-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password"
                disabled={busy} invalid={pwInvalid} describedBy={pwInvalid ? 'reset-password-error' : 'reset-password-help'}
                shown={shown} onToggle={toggle} labels={labels} />
              {pwInvalid ? <FieldError id="reset-password-error" text={fieldErrs['/password']} /> : (
                <p id="reset-password-help" className="mt-1.5 text-xs text-fu-muted">{m.login.newPasswordHelp}</p>
              )}
              <div className="mt-3">
                <FieldLabel htmlFor="reset-repeat" text={m.login.repeatPasswordLabel} />
                <PasswordInput id="reset-repeat" name="password-repeat" value={repeat} onChange={(e) => setRepeat(e.target.value)}
                  autoComplete="new-password" disabled={busy} invalid={repeatInvalid}
                  describedBy={repeatInvalid ? 'reset-repeat-error' : undefined} shown={shown} onToggle={toggle} labels={labels} />
                <FieldError id="reset-repeat-error" text={fieldErrs['/repeat']} />
              </div>
              {error !== null && <p role="alert" className="mt-3 text-sm text-fu-negative-text">{error}</p>}
              <button type="submit" className={`${authButton} mt-4`} disabled={busy}>{busy ? m.login.working : m.login.resetButton}</button>
            </form>
            <p className="mt-5 text-center text-sm"><Link href="/giris" className={inkLink}>{m.login.backToLogin}</Link></p>
          </>
        )}

        {view === 'done' && (
          <>
            <AuthHeading title={m.login.resetDoneTitle} lead={m.login.resetDoneLead} />
            <Link href="/giris" className={authButton}>{m.login.signIn}</Link>
          </>
        )}

        {view === 'invalid' && (
          <>
            <AuthHeading title={m.login.linkInvalidTitle} lead={m.login.linkInvalid} />
            <Link href="/giris#sifremi-unuttum" className={authButton}>{m.login.requestNewLink}</Link>
            <p className="mt-5 text-center text-sm"><Link href="/giris" className={inkLink}>{m.login.backToLogin}</Link></p>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
