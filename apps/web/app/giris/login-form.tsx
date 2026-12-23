'use client';
// E-posta koduyla giriş ve kayıt (ACC-01, ACC-03): tek akış, e-posta → kod. Kapalı betada yeni hesap davet koduyla
// açılır; kod baştan "Davet kodum var" ile ya da sunucu istediğinde (beta-invite-required) girilir.
// Aynı origin: istekler /v1 üzerinden api'ye gider, CORS yok.
// Oturum çerezi HttpOnly'dir; JS yalnız CSRF değerini okur ve durum değiştiren isteklere ekler (WEB-03).
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useCopy } from '../auth-page';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { csrfFromCookie as readCsrf } from '../../lib/csrf';
import { errorField, focusTarget, type LoginField, type LoginView, type Problem, showStep, type Step } from '../../lib/login-form';

const csrfFromCookie = (): string | undefined => readCsrf(document.cookie);

const MESSAGES: Record<string, string> = {
  'otp-invalid': 'Kod yanlış, süresi geçmiş ya da kullanılmış. Yeni kod isteyin.',
  'captcha-required': 'Çok fazla deneme yapıldı. Bir süre sonra tekrar deneyin.',
  'rate-limited': 'Çok fazla istek. Bir süre sonra tekrar deneyin.',
  'beta-invite-required': 'Kapalı beta süresince yeni hesap için davet kodu gerekir.',
  'csrf-failed': 'Oturum doğrulanamadı. Sayfayı yenileyip tekrar deneyin.',
  'unsupported-media-type': 'İstek gönderilemedi.',
};

async function post<T>(path: string, body: unknown, csrf?: string): Promise<{ ok: true; data: T } | { ok: false; problem: Problem }> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (csrf) headers['x-csrf-token'] = csrf;
  const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return { ok: false, problem: {} };
  if (res.status === 204) return { ok: true, data: undefined as T };
  const json = (await res.json().catch(() => ({}))) as T & Problem;
  return res.ok ? { ok: true, data: json } : { ok: false, problem: json };
}

const EN: Record<string, string> = {
  'otp-invalid': 'The code is invalid, expired or already used. Request a new code.',
  'captcha-required': 'Too many attempts. Try again later.',
  'rate-limited': 'Too many requests. Try again later.',
  'beta-invite-required': 'New accounts require an invitation code during the closed beta.',
  'csrf-failed': 'Session verification failed. Refresh and try again.',
  'unsupported-media-type': 'Could not send the request.',
};

function message(problem: Problem, t: ReturnType<typeof useCopy>): string {
  const field = problem.errors?.[0];
  if (field) return t(field.detail, 'Please check the information you entered.');
  return t(MESSAGES[problem.code ?? ''] ?? 'Beklenmeyen bir hata oluştu.', EN[problem.code ?? ''] ?? 'Something went wrong. Please try again.');
}

export function LoginForm() {
  const t = useCopy();
  // Adım ve hatası birlikte durur: adım değişince eski hata kalmaz.
  const [view, setView] = useState<LoginView>(showStep('loading'));
  const { step, error } = view;
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [betaCode, setBetaCode] = useState('');
  const [needsBeta, setNeedsBeta] = useState(false);
  const [hasInvite, setHasInvite] = useState(false);
  const [challengeId, setChallengeId] = useState('');
  const [user, setUser] = useState<Schemas['User'] | null>(null);
  const [csrf, setCsrf] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  // Adım değişince ya da alan hatasında odak ilgili alana gider (klavye ve ekran okuyucu). İlk açılışta gitmez.
  const moveFocus = useRef(false);
  const go = (next: Step) => {
    moveFocus.current = true;
    setView(showStep(next));
  };
  const fail = (problem: Problem) => {
    moveFocus.current = true;
    setView((v) => ({ ...v, error: problem }));
  };
  const clearError = () => setView((v) => ({ ...v, error: null }));
  useEffect(() => {
    if (!moveFocus.current || busy) return;
    moveFocus.current = false;
    const id = focusTarget(view);
    if (id !== null) document.getElementById(id)?.focus();
  }, [view, busy]);

  useEffect(() => {
    void fetch('/v1/me').then(async (res) => {
      if (res.ok) {
        setUser((await res.json()) as Schemas['User']);
        setCsrf(csrfFromCookie());
        setView(showStep('signedIn'));
      } else {
        setView(showStep('email'));
      }
    }).catch(() => setView(showStep('email')));
  }, []);

  async function requestCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    clearError();
    const r = await post<Schemas['OtpChallenge']>('/v1/auth/otp/request', { email: email.trim(), purpose: 'login' });
    setBusy(false);
    if (!r.ok) return fail(r.problem);
    setChallengeId(r.data.challengeId);
    setCode('');
    go('code');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    clearError();
    const body: Schemas['OtpVerifyInput'] = { challengeId, code: code.trim(), client: 'web' };
    if ((needsBeta || hasInvite) && betaCode.trim()) body.betaInviteCode = betaCode.trim().toUpperCase();
    const r = await post<Schemas['AuthResult']>('/v1/auth/otp/verify', body);
    setBusy(false);
    if (!r.ok) {
      if (r.problem.code === 'beta-invite-required') setNeedsBeta(true);
      return fail(r.problem);
    }
    setUser(r.data.user ?? null);
    setCsrf(r.data.csrfToken ?? csrfFromCookie());
    go('signedIn');
  }

  async function logout() {
    setBusy(true);
    clearError();
    const r = await post<undefined>('/v1/auth/logout', {}, csrf);
    setBusy(false);
    if (!r.ok) return fail(r.problem);
    setUser(null);
    setEmail('');
    setNeedsBeta(false);
    setHasInvite(false);
    setBetaCode('');
    go('email');
  }

  // E-posta adımının açıklaması; kod adımında ve girişten sonra görünmez.
  const lead = (
    <p className="auth-lead">
      {t('E-postanı yaz, sana 6 haneli bir giriş kodu gönderelim. Yeni hesap davetle açılır.', 'Enter your email to get a six-digit sign-in code. New accounts need an invitation.')}
    </p>
  );

  if (step === 'loading') return <>{lead}<p>{t('Yükleniyor…', 'Loading…')}</p></>;

  // Hata metni hatalı alanın altında ve ona bağlı (aria-describedby); alansız hatada da aynı yerde okunur.
  const wrong = errorField(view);
  const alert = error && <p role="alert" id="login-error" className="error">{message(error, t)}</p>;
  const invalid = (field: LoginField) => (wrong === field ? { 'aria-invalid': true, 'aria-describedby': 'login-error' } : {});

  if (step === 'signedIn') {
    return (
      <section>
        <p id="signed-in" tabIndex={-1}>
          {t('Giriş yapıldı', 'Signed in')} · <strong>{user?.email}</strong>
        </p>
        <button type="button" onClick={() => void logout()} disabled={busy}>
          {t('Çıkış yap', 'Sign out')}
        </button>
        {alert}
      </section>
    );
  }

  const invite = (required: boolean) => (
    <>
      <label htmlFor="beta">{t('Davet kodu', 'Invitation code')}</label>
      <input
        id="beta"
        name="beta"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={32}
        required={required}
        {...invalid('beta')}
        value={betaCode}
        onChange={(e) => setBetaCode(e.target.value)}
      />
    </>
  );

  if (step === 'code') {
    return (
      <form onSubmit={(e) => void verify(e)}>
        <p className="auth-lead">
          {t('6 haneli kodu', 'We sent a six-digit code to')} <strong>{email.trim()}</strong>
          {t(' adresine gönderdik. Kod 10 dakika geçerli.', '. The code expires in 10 minutes.')}
        </p>
        <label htmlFor="code">{t('Kod', 'Code')}</label>
        <input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          {...invalid('code')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {(needsBeta || hasInvite) && invite(needsBeta)}
        {alert}
        <button type="submit" className="ap-block" disabled={busy}>
          {t('Giriş yap', 'Sign in')}
        </button>
        <button type="button" className="link" onClick={() => go('email')} disabled={busy}>
          {t('Farklı e-posta / yeni kod', 'Change email or request another code')}
        </button>
      </form>
    );
  }

  return (
    <>
      {lead}
      <form onSubmit={(e) => void requestCode(e)}>
        <label htmlFor="email">{t('E-posta', 'Email')}</label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          spellCheck={false}
          maxLength={254}
          placeholder={t('ad@ornek.com', 'name@example.com')}
          required
          {...invalid('email')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {hasInvite && invite(false)}
        {alert}
        <button type="submit" className="ap-block" disabled={busy}>
          {t('Devam et', 'Continue')}
        </button>
        {!hasInvite && (
          <button type="button" className="link" onClick={() => setHasInvite(true)}>
            {t('Davet kodum var', 'I have an invitation code')}
          </button>
        )}
        {/* [HUKUK-UZMAN] Bağlantılı metinler taslaktır (G-60); onay sürümünü api PRIVACY_NOTICE_VERSION ile kaydeder. */}
        <p className="note ap-legal">
          {t('Devam ederek ', 'By continuing, you acknowledge that you have read the ')}
          <Link href="/gizlilik">{t('gizlilik metnini (taslak)', 'draft privacy notice')}</Link>
          {t(' okuduğunu kabul edersin. ', '. ')}
          <Link href="/kosullar">{t('Hizmet sözleşmesi', 'Terms of service')}</Link>
        </p>
      </form>
    </>
  );
}
