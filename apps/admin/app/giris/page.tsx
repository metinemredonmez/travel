'use client';
// Admin girişi (ADM-S; düzen 20.12.2026): yalnız kurumsal SSO, parola alanı yok (AUT-01: MFA IdP'de zorunlu).
// Klasik görünüm (sahip kararı, 20.12.2026): iş e-postası + "Devam et", "veya", "Google ile devam et". E-posta yalnız
// IdP'ye hesap seçimi ipucudur (login_hint); kimlik IdP'nin imzalı belirtecinden gelir, ipucu saklanmaz.
// Sekmeler (sahip kararı, 20.12.2026: "giriş, kayıt, şifremi unuttum hepsi olsun"; güvenlik modeli değişmez):
// - Kayıt ol: aynı SSO girişini başlatır; ilk girişte rolsüz hesap açılır (JIT), rolü yönetici verir, her rol ikinci
//   bir yöneticinin onayından geçer (ADM-07). Davetsiz rol yok (AZ-05).
// - Şifremi unuttum: panel parola tutmaz; parola şirket Google hesabındadır, kurtarma Google'ın sayfasındadır.
// Görünüm adresin `#kayit` / `#sifremi-unuttum` parçasıyla paylaşılabilir.
// Üretimde IdP Google Workspace (EKSIKLER karar 15); yerelde ikinci düğme yerel deneme IdP'sini açar.
// Düzen ortak fotoğraflı giriş kalıbıdır (@travel/auth-layout): geniş ekranda solda sisli göl videosu, dar ekranda
// üstte poster karesi.
import { useRouter } from 'next/navigation';
import { AuthPhotoLayout } from '@travel/auth-layout';
import { type FormEvent, useEffect, useState } from 'react';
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

const EMAIL = /^[^@\s]+@[^@\s]+$/;
/** Google hesap kurtarma sayfası (üretimde IdP Google Workspace; EKSIKLER karar 15). */
const GOOGLE_RECOVERY = 'https://accounts.google.com/signin/recovery';

type View = 'login' | 'register' | 'forgot';
const HASH: Record<View, string> = { login: '', register: '#kayit', forgot: '#sifremi-unuttum' };

function viewFromHash(hash: string): View {
  if (hash === HASH.register) return 'register';
  if (hash === HASH.forgot) return 'forgot';
  return 'login';
}

const field =
  'h-11 w-full rounded-full border border-fu-line bg-fu-surface px-4 text-sm text-fu-ink placeholder:text-fu-muted focus-visible:border-fu-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fu-accent aria-invalid:border-fu-negative-text';
const textLink = 'font-medium text-fu-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent';

export default function LoginPage() {
  const { m, lang, setLang } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [local, setLocal] = useState(false);
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [view, setView] = useState<View>('login');

  useEffect(() => {
    setLocal(['127.0.0.1', 'localhost'].includes(window.location.hostname));
    setView(viewFromHash(window.location.hash));
    const onHash = () => setView(viewFromHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    // Açık oturum varsa doğrudan panele.
    api.me().then(() => router.replace('/'), () => undefined);
    return () => window.removeEventListener('hashchange', onHash);
  }, [router]);

  const go = (next: View) => {
    setView(next);
    setFailed(false);
    setInvalid(false);
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${HASH[next]}`);
  };

  const start = async (loginHint?: string) => {
    setBusy(true);
    setFailed(false);
    try {
      const r = await api.startSso(loginHint);
      rememberSso({ attemptId: r.attemptId, purpose: 'login', returnTo: takeReturn() ?? '/' });
      goToIdp(r.authorizationUrl);
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = email.trim();
    // Sunucu şemasıyla aynı kural (AdminOidcStartInput.loginHint): boşluksuz, tek @.
    if (!EMAIL.test(value) || value.length > 254) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    void start(value);
  };

  const emailField = (
    <>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <label htmlFor="login-email" className="block text-sm font-medium text-fu-ink">{m.login.emailLabel}</label>
        {view === 'login' && (
          <a href={HASH.forgot} className={`text-xs ${textLink}`} onClick={(e) => { e.preventDefault(); go('forgot'); }}>
            {m.login.forgotLink}
          </a>
        )}
      </div>
      <input
        id="login-email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username"
        spellCheck={false}
        maxLength={254}
        placeholder={m.login.emailPlaceholder}
        value={email}
        disabled={busy}
        aria-invalid={invalid}
        aria-describedby={invalid ? 'login-email-error' : undefined}
        onChange={(e) => {
          setEmail(e.target.value);
          if (invalid) setInvalid(false);
        }}
        className={field}
      />
      {invalid && <p id="login-email-error" className="mt-1.5 text-xs text-fu-negative-text">{m.login.emailInvalid}</p>}
    </>
  );

  const idpButton = (label: string) => (
    <button type="button" className={`${secondaryButton} h-11 w-full rounded-full font-medium`} disabled={busy} onClick={() => void start()}>
      {local ? <Icons.Shield size={16} /> : <GoogleMark />}
      {label}
    </button>
  );

  const divider = (
    <div className="my-6 flex items-center gap-3 text-xs text-fu-muted" role="separator" aria-label={m.login.or}>
      <span className="h-px flex-1 bg-fu-line" aria-hidden />
      <span aria-hidden>{m.login.or}</span>
      <span className="h-px flex-1 bg-fu-line" aria-hidden />
    </div>
  );

  const tab = (id: Exclude<View, 'forgot'>, label: string) => (
    <button
      type="button"
      role="tab"
      id={`tab-${id}`}
      aria-selected={view === id}
      aria-controls="login-panel"
      tabIndex={view === id ? 0 : -1}
      onClick={() => go(id)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = id === 'login' ? 'register' : 'login';
          go(next);
          document.getElementById(`tab-${next}`)?.focus();
        }
      }}
      className={`h-9 flex-1 rounded-full text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fu-accent ${
        view === id ? 'bg-fu-raised text-fu-ink shadow-sm' : 'text-fu-muted hover:text-fu-ink'
      }`}
    >
      {label}
    </button>
  );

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
      lead={m.login.panelLead}
    >
      <div className="flex w-full flex-col">
        {view !== 'forgot' && (
          <div role="tablist" aria-label={m.login.tabsLabel} className="mb-8 flex gap-1 rounded-full border border-fu-line bg-fu-sunken p-1">
            {tab('login', m.login.tabLogin)}
            {tab('register', m.login.tabRegister)}
          </div>
        )}

        {view === 'login' && (
          <div id="login-panel" role="tabpanel" aria-labelledby="tab-login">
            <h1 id="login-title" className="mb-2 text-2xl font-semibold tracking-tight text-fu-ink">{m.login.title}</h1>
            <p className="mb-8 text-sm text-fu-body">{m.login.lead}</p>
            <form noValidate onSubmit={submit} aria-labelledby="login-title">
              {emailField}
              <button type="submit" className={`${primaryButton} mt-4 h-11 w-full rounded-full`} disabled={busy}>
                {busy ? m.login.working : m.login.continue}
              </button>
            </form>
            {divider}
            {idpButton(local ? m.login.devButton : m.login.button)}
            {failed && <p className="mt-3 text-sm text-fu-negative-text" role="alert">{m.login.failed}</p>}
            <p className="mt-8 text-sm text-fu-body">
              <span className="font-medium text-fu-ink">{m.login.noAccount}</span>{' '}
              <a href={HASH.register} className={textLink} onClick={(e) => { e.preventDefault(); go('register'); }}>
                {m.login.registerLink}
              </a>
            </p>
          </div>
        )}

        {view === 'register' && (
          <div id="login-panel" role="tabpanel" aria-labelledby="tab-register">
            <h1 id="register-title" className="mb-2 text-2xl font-semibold tracking-tight text-fu-ink">{m.login.registerTitle}</h1>
            <p className="mb-6 text-sm text-fu-body">{m.login.registerLead}</p>
            <ol className="mb-8 flex flex-col gap-3 text-sm text-fu-body">
              {m.login.registerSteps.map((step, i) => (
                <li key={step} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-fu-accent-soft text-xs font-semibold text-fu-accent-text" aria-hidden>
                    {i + 1}
                  </span>
                  <span className="pt-0.5">{step}</span>
                </li>
              ))}
            </ol>
            <form noValidate onSubmit={submit} aria-labelledby="register-title">
              {emailField}
              <button type="submit" className={`${primaryButton} mt-4 h-11 w-full rounded-full`} disabled={busy}>
                {busy ? m.login.working : m.login.registerButton}
              </button>
            </form>
            {divider}
            {idpButton(local ? m.login.devButton : m.login.registerGoogle)}
            {failed && <p className="mt-3 text-sm text-fu-negative-text" role="alert">{m.login.failed}</p>}
            <p className="mt-8 text-sm text-fu-body">
              <span className="font-medium text-fu-ink">{m.login.haveAccount}</span>{' '}
              <a href="#" className={textLink} onClick={(e) => { e.preventDefault(); go('login'); }}>
                {m.login.tabLogin}
              </a>
            </p>
          </div>
        )}

        {view === 'forgot' && (
          <section aria-labelledby="forgot-title">
            <a href="#" className={`mb-8 inline-flex items-center gap-1 text-sm ${textLink}`} onClick={(e) => { e.preventDefault(); go('login'); }}>
              <span aria-hidden>←</span>
              {m.login.backToLogin}
            </a>
            <h1 id="forgot-title" className="mb-2 text-2xl font-semibold tracking-tight text-fu-ink">{m.login.forgotTitle}</h1>
            <p className="mb-8 text-sm text-fu-body">{m.login.forgotLead}</p>
            <a
              href={GOOGLE_RECOVERY}
              target="_blank"
              rel="noopener noreferrer"
              className={`${primaryButton} h-11 w-full rounded-full`}
            >
              {m.login.forgotButton}
              <span className="sr-only">{m.login.opensNewTab}</span>
            </a>
            <div className="mt-6 flex flex-col gap-3 border-l-2 border-fu-line pl-4 text-sm text-fu-body">
              {m.login.forgotTips.map((tip) => (
                <p key={tip}>{tip}</p>
              ))}
            </div>
            {local && <p className="mt-6 text-xs text-fu-muted">{m.login.forgotDev}</p>}
          </section>
        )}

        <p className="mt-8 text-xs text-fu-muted">{m.login.note}</p>
        {local && view !== 'forgot' && <p className="mt-2 text-xs text-fu-muted">{m.login.devNote}</p>}
        <button type="button" className="mt-8 inline-flex items-center gap-1 self-start text-xs text-fu-muted hover:text-fu-ink" onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>
          <Icons.Language size={14} />
          {m.common.switchLanguage}
        </button>
      </div>
    </AuthPhotoLayout>
  );
}
