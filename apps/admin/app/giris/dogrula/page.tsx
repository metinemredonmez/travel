'use client';
// Kayıt doğrulama (ADM-14, `adminPasswordRegisterConfirm`). E-postadaki bağlantı `/giris/dogrula#<token>` açar: token
// `#` parçasından bir kez okunur, adres hemen temizlenir, token yalnız bellekte durur ve yalnız düğmeye basınca
// gönderilir (bağlantı önizleyicileri ve tarayıcı ön yüklemesi hesabı kendiliğinden açmasın). 204: hesap rolsüz
// açıldı, oturum açılmaz; kullanıcı normal giriş yapar (şifre + ilk girişte doğrulayıcı kurulumu). Geçersiz, süresi
// dolmuş ve kullanılmış token aynı metni alır. Düzen giriş sayfasıyla aynı; fotoğraf kayıt sayfasınınki.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AuthFrame, authButton } from '@/components/auth-frame';
import { AuthHeading, focusTitle, inkLink, takeLinkToken, tooManyText } from '@/components/auth-form';
import { ApiError, api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

type View = { kind: 'loading' } | { kind: 'ready' } | { kind: 'done' } | { kind: 'invalid' } | { kind: 'conflict' };

export default function VerifyPage() {
  const { m } = useI18n();
  const token = useRef<string | null>(null);
  const started = useRef(false);
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      token.current = takeLinkToken('/giris/dogrula');
      setView(token.current === null ? { kind: 'invalid' } : { kind: 'ready' });
    }
    // Aynı sekmede ikinci bir bağlantı açılırsa yalnız `#` değişir, sayfa yeniden yüklenmez: yeni token alınır.
    const onHash = () => {
      const next = takeLinkToken('/giris/dogrula');
      if (next === null) return;
      token.current = next;
      setView({ kind: 'ready' });
      focusTitle();
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const show = (next: View) => {
    if (next.kind !== 'ready') token.current = null;
    setView(next);
    focusTitle();
  };

  const confirm = async () => {
    if (token.current === null) return show({ kind: 'invalid' });
    setBusy(true);
    setError(null);
    try {
      await api.passwordRegisterConfirm({ token: token.current });
      show({ kind: 'done' });
    } catch (err) {
      const kind = err instanceof ApiError ? err.kind : '';
      if (err instanceof ApiError && (kind === 'invalid-token' || err.status === 400 || err.status === 422)) show({ kind: 'invalid' });
      else if (err instanceof ApiError && err.status === 409) show({ kind: 'conflict' });
      else if (err instanceof ApiError && err.status === 429) setError(tooManyText(err, m));
      else setError(m.login.unavailable);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame photo="sade-yemek-odasi">
      <div className="flex w-full flex-col">
        {view.kind === 'loading' && <p className="text-center text-sm text-fu-muted" role="status">{m.login.working}</p>}

        {view.kind === 'ready' && (
          <>
            <AuthHeading title={m.login.verifyTitle} lead={m.login.verifyLead} />
            <button type="button" className={authButton} disabled={busy} onClick={() => void confirm()}>
              {busy ? m.login.working : m.login.verifyButton}
            </button>
            {error !== null && <p role="alert" className="mt-3 text-sm text-fu-negative-text">{error}</p>}
            <p className="mt-5 text-center text-sm"><Link href="/giris" className={inkLink}>{m.login.backToLogin}</Link></p>
          </>
        )}

        {view.kind === 'done' && (
          <>
            <AuthHeading title={m.login.verifiedTitle} lead={m.login.verifiedLead} />
            <Link href="/giris" className={authButton}>{m.login.signIn}</Link>
          </>
        )}

        {(view.kind === 'invalid' || view.kind === 'conflict') && (
          <>
            <AuthHeading
              title={view.kind === 'invalid' ? m.login.linkInvalidTitle : m.login.conflictTitle}
              lead={view.kind === 'invalid' ? m.login.linkInvalid : m.login.conflict}
            />
            <Link href="/giris#kayit" className={authButton}>{m.login.registerAgain}</Link>
            <p className="mt-5 text-center text-sm"><Link href="/giris" className={inkLink}>{m.login.backToLogin}</Link></p>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
