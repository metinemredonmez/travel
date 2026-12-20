'use client';
// IdP dönüşü (ADM-S): `code` ve `state` adres satırından alınır, hemen silinir (geçmişte ve Referer'da kalmaz;
// Referrer-Policy: no-referrer), girişim kimliğiyle api-admin'e gönderilir. Kod tek kullanımlıktır.
// Düzen giriş sayfasıyla aynı fotoğraflı kalıp ve aynı fotoğraf (önbellekten gelir, sayfa geçişinde sıçrama olmaz).
import { AuthPhotoLayout } from '@travel/auth-layout';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { secondaryButton } from '@/components/buttons';
import { ApiError, api, takeSso } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

type View =
  | { kind: 'working' }
  | { kind: 'failed'; reason: 'mfa' | 'generic' | 'denied' | 'missing' }
  // Yeniden doğrulama düşerse oturum açık kalır: kullanıcı girişe değil geldiği sayfaya döner.
  | { kind: 'reauthFailed'; mfa: boolean; returnTo: string };

export default function CallbackPage() {
  const { m, lang } = useI18n();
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
        const mfa = err instanceof ApiError && err.kind === 'mfa-required';
        if (pending.purpose === 'reauth') return setView({ kind: 'reauthFailed', mfa, returnTo: pending.returnTo });
        setView({ kind: 'failed', reason: mfa ? 'mfa' : 'generic' });
      });
  }, [router]);

  return (
    <AuthPhotoLayout
      photo="sisli-gol"
      video="sisli-gol"
      lang={lang}
      className="bg-fu-surface"
      brand={
        <>
          <span className="ap-mark" aria-hidden>b</span>
          {m.brand}
        </>
      }
      title={m.login.panelTitle}
    >
      <div>
        {view.kind === 'working' ? (
          <p className="text-sm text-fu-body" role="status">{m.callback.working}</p>
        ) : view.kind === 'reauthFailed' ? (
          <>
            <h1 className="mb-2 text-xl font-medium text-fu-ink">{m.callback.reauthTitle}</h1>
            <p className="mb-6 text-sm text-fu-body" role="alert">{view.mfa ? m.callback.reauthMfa : m.callback.reauthFailed}</p>
            <Link className={secondaryButton} href={view.returnTo}>{m.callback.reauthBack}</Link>
          </>
        ) : (
          <>
            <h1 className="mb-2 text-xl font-medium text-fu-ink">{m.callback.failedTitle}</h1>
            <p className="mb-6 text-sm text-fu-body" role="alert">{m.callback[view.reason]}</p>
            <Link className={secondaryButton} href="/giris">{m.callback.back}</Link>
          </>
        )}
      </div>
    </AuthPhotoLayout>
  );
}
