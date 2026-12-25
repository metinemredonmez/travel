'use client';
// E-posta koduyla giriş ve kayıt (ACC-01, ACC-03): tek akış, e-posta → kod. Kapalı betada yeni hesap davet koduyla
// açılır; kod baştan "Davet kodum var" ile ya da sunucu istediğinde (beta-invite-required) girilir.
// Aynı origin: istekler /v1 üzerinden api'ye gider, CORS yok.
// Oturum çerezi HttpOnly'dir; JS yalnız CSRF değerini okur ve durum değiştiren isteklere ekler (WEB-03).
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useCopy } from '../auth-page';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { csrfFromCookie } from '../../lib/csrf';
import { errorField, focusTarget, type LoginField, type LoginView, type Problem, showStep, type Step } from '../../lib/login-form';
import { safeNext } from '../../lib/next-path';

const MESSAGES: Record<string, string> = {
  'otp-invalid': 'Kod uymadı. E-postadaki son kodu yazdığından emin ol. Beş yanlış denemeden ya da 10 dakikadan sonra kod geçersiz olur; o zaman yeni kod iste.',
  'captcha-required': 'Çok fazla deneme yapıldı. Bir süre sonra yeniden dene.',
  'rate-limited': 'Çok fazla istek. Bir süre sonra yeniden dene.',
  'beta-invite-required': 'Kapalı beta süresince yeni hesap için davet kodu gerekir.',
  'csrf-failed': 'Oturum doğrulanamadı. Sayfayı yenileyip yeniden dene.',
  offline: 'Bağlantı kurulamadı. İnternetini kontrol edip yeniden dene.',
};

const EN: Record<string, string> = {
  'otp-invalid': 'That code did not match. Use the latest code in your email. A code stops working after five wrong tries or 10 minutes; then request a new one.',
  'captcha-required': 'Too many attempts. Try again later.',
  'rate-limited': 'Too many requests. Try again later.',
  'beta-invite-required': 'New accounts require an invitation code during the closed beta.',
  'csrf-failed': 'Session verification failed. Refresh and try again.',
  offline: 'Could not connect. Check your internet connection and try again.',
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
  const [busy, setBusy] = useState(false);
  // Bu tarayıcı bir plana misafir katılmış olabilir (ACC-04): hesap davet kodu istemeden açılır, kayıt sonra bağlanır.
  const [guest, setGuest] = useState(false);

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
    // Oturum çerezi yoksa istek atılmaz (D-05).
    if (csrfFromCookie(document.cookie) === undefined) return setView(showStep('email'));
    void api.me().then((r) => {
      if (r.ok) setUser(r.data);
      else setGuest(true);
      setView(showStep(r.ok ? 'signedIn' : 'email'));
    });
  }, []);

  async function requestCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    clearError();
    let r = await api.requestOtp({ email: email.trim(), purpose: guest ? 'guest_upgrade' : 'login' });
    // Misafir oturumu yoksa ya da bittiyse 422 döner; normal girişe geçilir.
    if (guest && !r.ok && r.status === 422) {
      setGuest(false);
      r = await api.requestOtp({ email: email.trim(), purpose: 'login' });
    }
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
    const r = await api.verifyOtp(body);
    if (!r.ok) {
      setBusy(false);
      if (r.problem.code === 'beta-invite-required') setNeedsBeta(true);
      return fail(r.problem);
    }
    // Geldiği sayfaya döner; adres yalnız bu sitenin kendi yolu olabilir (safeNext). Tam yükleme: üst çubuk oturumu
    // yeniden okur.
    const member = r.data.claimableGuestMembership;
    window.location.replace(member ? `/planlar/${member.tripId}?bagla=${member.memberId}` : (safeNext(new URLSearchParams(window.location.search).get('next')) ?? '/'));
  }

  async function logout() {
    setBusy(true);
    clearError();
    const r = await api.logout();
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
      {t('E-postanı yaz, sana 6 haneli bir giriş kodu gönderelim. Yeni hesap davetle açılır.', 'Enter your email to get a six-digit sign-in code. New accounts need an invitation.')}{' '}
      <Link href="/bekleme-listesi">{t('Bekleme listesi', 'Join the waitlist')}</Link>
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
        <p className="ap-back"><a href="/">{t('Ana sayfaya git', 'Go to home')}</a></p>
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
