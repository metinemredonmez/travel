'use client';
// Admin girişi (ADM-S; düzen 20.12.2026): yalnız kurumsal SSO, parola alanı yok (AUT-01: MFA IdP'de zorunlu).
// Üretimde IdP Google Workspace (EKSIKLER karar 15); yerelde aynı düğme yerel deneme IdP'sini açar.
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { primaryButton, secondaryButton } from '@/components/buttons';
import { Icons } from '@/components/ingot/shell/kit';
import { api, goToIdp, rememberSso } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { takeReturn } from '@/lib/session';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden focusable="false">
      <path className="tr-g-red" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path className="tr-g-blue" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path className="tr-g-yellow" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path className="tr-g-green" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function BrandMark({ large = false }: { large?: boolean }) {
  return (
    <span
      className={`grid place-items-center rounded-fu-sm font-semibold ${large ? 'size-16 text-3xl' : 'size-8 text-base'} bg-fu-accent text-fu-accent-ink`}
      aria-hidden
    >
      t
    </span>
  );
}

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
    <main className="grid min-h-screen bg-fu-surface lg:grid-cols-2">
      {/* Sol: marka paneli (geniş ekranda). */}
      <aside className="tr-login-brand relative hidden flex-col overflow-hidden p-10 lg:flex" aria-hidden>
        <svg className="absolute inset-0 h-full w-full opacity-10" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id="tr-login-pattern" x="0" y="0" width="64" height="64" patternUnits="userSpaceOnUse">
              <circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" strokeWidth="1" />
              <circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" strokeWidth="1" />
              <circle cx="32" cy="32" r="3" fill="currentColor" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#tr-login-pattern)" />
        </svg>
        <div className="relative z-10 flex items-center gap-2 text-lg font-medium">
          <span className="grid size-8 place-items-center rounded-fu-sm border tr-login-line font-semibold">t</span>
          {m.brand}
        </div>
        <div className="relative z-10 my-auto flex flex-col items-center text-center">
          <span className="mb-8 grid size-20 place-items-center rounded-full border-2 tr-login-line text-4xl font-semibold">t</span>
          <h2 className="mb-4 text-3xl font-semibold">{m.login.panelTitle}</h2>
          <p className="tr-login-soft max-w-sm">{m.login.panelLead}</p>
        </div>
        <div className="relative z-10 mt-auto border-l-2 tr-login-line pl-4">
          <p className="text-lg italic">{m.login.panelLine}</p>
          <p className="tr-login-soft mt-2 text-sm">{m.login.panelFoot}</p>
        </div>
      </aside>

      {/* Sağ: giriş. */}
      <section className="flex items-center justify-center p-6 lg:p-10" aria-labelledby="login-title">
        <div className="flex w-full max-w-sm flex-col">
          <div className="mb-8 flex items-center gap-2 text-fu-ink lg:hidden">
            <BrandMark />
            <span className="font-semibold">{m.brand}</span>
          </div>
          <h1 id="login-title" className="mb-2 text-2xl font-semibold tracking-tight text-fu-ink">{m.login.title}</h1>
          <p className="mb-8 text-sm text-fu-body">{m.login.lead}</p>
          {local ? (
            <button className={`${primaryButton} h-11 w-full rounded-full`} disabled={busy} onClick={() => void start()}>
              <Icons.Shield size={16} />
              {busy ? m.login.working : m.login.devButton}
            </button>
          ) : (
            <button className={`${secondaryButton} h-11 w-full rounded-full font-medium`} disabled={busy} onClick={() => void start()}>
              <GoogleMark />
              {busy ? m.login.working : m.login.button}
            </button>
          )}
          {failed && <p className="mt-3 text-sm text-fu-negative-text" role="alert">{m.login.failed}</p>}
          <p className="mt-8 text-xs text-fu-muted">{m.login.note}</p>
          {local && <p className="mt-2 text-xs text-fu-muted">{m.login.devNote}</p>}
          <button className="mt-8 inline-flex items-center gap-1 self-start text-xs text-fu-muted hover:text-fu-ink" onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
            <Icons.Language size={14} />
            {m.common.switchLanguage}
          </button>
        </div>
      </section>
    </main>
  );
}
