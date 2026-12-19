'use client';
// Admin girişi (ADM-S): yalnız kurumsal SSO; parola alanı yok (AUT-01: MFA IdP'de zorunlu).
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { primaryButton } from '@/components/buttons';
import { Icons } from '@/components/ingot/shell/kit';
import { api, goToIdp, rememberSso } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { takeReturn } from '@/lib/session';

export default function LoginPage() {
  const { m, lang, setLang } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState(false);

  useEffect(() => {
    setLocal(['127.0.0.1', 'localhost'].includes(window.location.hostname));
    // Açık oturum varsa doğrudan panele.
    api.me().then(() => router.replace('/'), () => undefined);
  }, [router]);

  const start = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const r = await api.startSso();
      rememberSso({ attemptId: r.attemptId, purpose: 'login', returnTo: takeReturn() ?? '/' });
      goToIdp(r.authorizationUrl);
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-fu-page p-6">
      <section className="w-full max-w-sm rounded-fu-lg bg-fu-surface p-8 shadow-fu-card" aria-labelledby="login-title">
        <div className="mb-6 flex items-center gap-2 text-fu-ink">
          <span className="grid size-7 place-items-center rounded-fu-sm bg-fu-accent text-sm font-semibold text-fu-accent-ink" aria-hidden>
            t
          </span>
          <span className="font-semibold">{m.brand}</span>
        </div>
        <h1 id="login-title" className="mb-2 text-xl font-medium text-fu-ink">{m.login.title}</h1>
        <p className="mb-6 text-sm text-fu-body">{m.login.lead}</p>
        <button className={`${primaryButton} w-full`} disabled={busy} onClick={() => void start()}>
          <Icons.Shield size={16} />
          {busy ? m.login.working : m.login.button}
        </button>
        {failed && <p className="mt-3 text-sm text-fu-negative-text" role="alert">{m.login.failed}</p>}
        <p className="mt-6 text-xs text-fu-muted">{m.login.note}</p>
        {local && <p className="mt-2 text-xs text-fu-muted">{m.login.devNote}</p>}
        <button className="mt-6 inline-flex items-center gap-1 text-xs text-fu-muted hover:text-fu-ink" onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
          <Icons.Language size={14} />
          {m.common.switchLanguage}
        </button>
      </section>
    </main>
  );
}
