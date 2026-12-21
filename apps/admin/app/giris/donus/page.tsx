'use client';
// IdP dönüşü (ADM-S): `code` ve `state` adres satırından alınır, hemen silinir (geçmişte ve Referer'da kalmaz;
// Referrer-Policy: no-referrer), girişim kimliğiyle api-admin'e gönderilir. Kod tek kullanımlıktır.
// Düzen giriş sayfasıyla aynı kartlı kalıp (fotoğraf tek tarafta); fotoğraf girişteki ile aynı: kapıdan bavulla giren
// iki kişi (sahibin ilettiği fotoğraf, 21.12.2026).
import { AuthFrame, authButton } from '@/components/auth-frame';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api, takeSso } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

type View =
  | { kind: 'working' }
  | { kind: 'failed'; reason: 'mfa' | 'generic' | 'denied' | 'missing' | 'ssoDisabled' }
  // Yeniden doğrulama düşerse oturum açık kalır: kullanıcı girişe değil geldiği sayfaya döner.
  | { kind: 'reauthFailed'; reason: 'mfa' | 'generic' | 'ssoDisabled'; returnTo: string };

export default function CallbackPage() {
  const { m } = useI18n();
  const router = useRouter();
  const started = useRef(false);
  const [view, setView] = useState<View>({ kind: 'working' });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = new URLSearchParams(window.location.search);
    window.history.replaceState(null, '', '/giris/donus');
    const pending = takeSso();
    if (q.get('error') !== null) return setView({ kind: 'failed', reason: 'denied' });
    const code = q.get('code');
    const state = q.get('state');
    if (pending === null || code === null || state === null) return setView({ kind: 'failed', reason: 'missing' });
    api
      .completeSso({ attemptId: pending.attemptId, code, state })
      .then(() => {
        if (pending.purpose === 'reauth') sessionStorage.setItem('travel-admin.reauthed', '1');
        router.replace(pending.returnTo);
      })
      .catch((err: unknown) => {
        // SSO bu kurulumda kapalıysa (OIDC ayarı yok) uçlar `sso-disabled` döner.
        const kind = err instanceof ApiError ? err.kind : '';
        const reason = kind === 'sso-disabled' ? 'ssoDisabled' : kind === 'mfa-required' ? 'mfa' : 'generic';
        if (pending.purpose === 'reauth') return setView({ kind: 'reauthFailed', reason, returnTo: pending.returnTo });
        setView({ kind: 'failed', reason });
      });
  }, [router]);

  return (
    <AuthFrame>
      <div className="text-center">
        {view.kind === 'working' ? (
          <p className="text-sm text-fu-body" role="status">{m.callback.working}</p>
        ) : view.kind === 'reauthFailed' ? (
          <>
            <h1 className="mb-1.5 text-2xl font-normal leading-tight tracking-tight text-fu-ink">{m.callback.reauthTitle}</h1>
            <p className="mb-6 text-sm text-fu-body" role="alert">{view.reason === 'ssoDisabled' ? m.callback.ssoDisabled : view.reason === 'mfa' ? m.callback.reauthMfa : m.callback.reauthFailed}</p>
            <Link className={authButton} href={view.returnTo}>{m.callback.reauthBack}</Link>
          </>
        ) : (
          <>
            <h1 className="mb-1.5 text-2xl font-normal leading-tight tracking-tight text-fu-ink">{m.callback.failedTitle}</h1>
            <p className="mb-6 text-sm text-fu-body" role="alert">{m.callback[view.reason]}</p>
            <Link className={authButton} href="/giris">{m.callback.back}</Link>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
