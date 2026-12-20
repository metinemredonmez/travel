'use client';
// Admin girişi (ADM-S; düzen 20.12.2026): yalnız kurumsal SSO, parola alanı yok (AUT-01: MFA IdP'de zorunlu).
// Klasik görünüm (sahip kararı, 20.12.2026): iş e-postası + "Devam et", "veya", "Google ile devam et". E-posta yalnız
// IdP'ye hesap seçimi ipucudur (login_hint); kimlik IdP'nin imzalı belirtecinden gelir, ipucu saklanmaz.
// Üç görünüm (sahip kararı, 20.12.2026: "giriş, kayıt, şifremi unuttum hepsi olsun"; güvenlik modeli değişmez).
// Sade düzen (sahip, aynı gün: "daha minimalist"): sekme çubuğu, adım listesi ve dipnotlar yok; her görünümde başlık,
// tek satır açıklama, tek ana düğme ve görünümler arası küçük bağlantılar.
// - Kayıt ol: aynı SSO girişini başlatır; ilk girişte rolsüz hesap açılır (JIT), rolü yönetici verir, her rol ikinci
//   bir yöneticinin onayından geçer (ADM-07). Davetsiz rol yok (AZ-05).
// - Şifremi unuttum: panel parola tutmaz; parola şirket Google hesabındadır, kurtarma Google'ın sayfasındadır.
// Görünüm adresin `#kayit` / `#sifremi-unuttum` parçasıyla paylaşılabilir.
// Üretimde IdP Google Workspace (EKSIKLER karar 15); yerelde ikinci düğme yerel deneme IdP'sini açar.
// Düzen ortak fotoğraflı giriş kalıbıdır (@travel/auth-layout): geniş ekranda solda sisli göl videosu, dar ekranda
// üstte poster karesi.
import { useRouter } from 'next/navigation';
import { AuthFrame, authButton } from '@/components/auth-frame';
import { type FormEvent, useEffect, useState } from 'react';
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
  'h-12 w-full rounded-fu-lg border border-fu-line bg-fu-surface px-4 text-base text-fu-ink placeholder:text-fu-faint focus-visible:border-fu-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-fu-accent aria-invalid:border-fu-negative-text';
const quietLink =
  'inline-flex min-h-11 min-w-11 items-center rounded-fu-sm text-fu-muted underline-offset-4 hover:text-fu-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent';
const inkLink =
  'inline-flex min-h-11 min-w-11 items-center rounded-fu-sm font-medium text-fu-ink underline underline-offset-4 decoration-fu-line-strong hover:decoration-fu-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent';
// Ortak düğme sınıflarından daha iri ve gölgesiz: girişte tek ana eylem öne çıkar.
const buttonBase =
  'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-fu-lg px-4 text-base font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fu-accent disabled:cursor-not-allowed disabled:opacity-60';
const plainButton = `${buttonBase} border border-fu-line bg-fu-surface text-fu-ink hover:bg-fu-hover`;

export default function LoginPage() {
  const { m } = useI18n();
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
    // Görünüm değişince odak yeni başlığa gider (ekran okuyucu yeni içeriği okur).
    requestAnimationFrame(() => document.getElementById('auth-title')?.focus());
  };

  const link = (next: View, label: string, className: string) => (
    <a href={HASH[next] || '#'} className={className} onClick={(e) => { e.preventDefault(); go(next); }}>
      {label}
    </a>
  );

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

  const heading = (title: string, lead: string) => (
    <header className="mb-5">
      <h1 id="auth-title" tabIndex={-1} className="text-4xl font-semibold leading-tight tracking-tight text-fu-ink focus:outline-none">
        {title}
      </h1>
      <p className="mt-2 text-base text-fu-muted">{lead}</p>
    </header>
  );

  const ssoForm = (submitLabel: string, googleLabel: string) => (
    <>
      <form noValidate onSubmit={submit} aria-labelledby="auth-title">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <label htmlFor="login-email" className="text-sm font-medium text-fu-ink">{m.login.emailLabel}</label>
          {view === 'login' && link('forgot', m.login.forgotLink, `text-sm ${quietLink}`)}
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
        {invalid && <p role="alert" id="login-email-error" className="mt-2 text-sm text-fu-negative-text">{m.login.emailInvalid}</p>}
        <button type="submit" className={`${authButton} mt-4`} disabled={busy}>
          {busy ? m.login.working : submitLabel}
          {!busy && <svg aria-hidden width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 12h16m-7-7 7 7-7 7" /></svg>}
        </button>
      </form>
      <div className="my-4 flex items-center gap-3 text-sm text-fu-faint" role="separator" aria-label={m.login.or}>
        <span className="h-px flex-1 bg-fu-line opacity-30" aria-hidden />
        <span aria-hidden>{m.login.or}</span>
        <span className="h-px flex-1 bg-fu-line opacity-30" aria-hidden />
      </div>
      <button type="button" className={plainButton} disabled={busy} onClick={() => void start()}>
        {local ? <Icons.Shield size={16} /> : <GoogleMark />}
        {local ? m.login.devButton : googleLabel}
      </button>
      {failed && <p className="mt-3 text-sm text-fu-negative-text" role="alert">{m.login.failed}</p>}
    </>
  );

  return (
    <AuthFrame>
      <div className="flex w-full flex-col">
        {view === 'login' && (
          <>
            {heading(m.login.title, m.login.lead)}
            {ssoForm(m.login.continue, m.login.button)}
            <p className="mt-5 text-center text-sm text-fu-muted">
              {m.login.noAccount} {link('register', m.login.registerLink, inkLink)}
            </p>
          </>
        )}

        {view === 'register' && (
          <>
            {heading(m.login.registerTitle, m.login.registerLead)}
            {ssoForm(m.login.registerButton, m.login.registerGoogle)}
            <p className="mt-5 text-center text-sm text-fu-muted">
              {m.login.haveAccount} {link('login', m.login.loginLink, inkLink)}
            </p>
          </>
        )}

        {view === 'forgot' && (
          <>
            {heading(m.login.forgotTitle, m.login.forgotLead)}
            <a href={GOOGLE_RECOVERY} target="_blank" rel="noopener noreferrer" className={authButton}>
              {m.login.forgotButton}
              <span className="sr-only">{m.login.opensNewTab}</span>
            </a>
            <p className="mt-4 text-sm text-fu-muted">{m.login.forgotHelp}</p>
            <p className="mt-5 text-center text-sm">{link('login', m.login.backToLogin, inkLink)}</p>
          </>
        )}
      </div>
    </AuthFrame>
  );
}
