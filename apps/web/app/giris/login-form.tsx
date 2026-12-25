'use client';
// Giriş, kayıt ve unutulan şifre (ACC-01, ACC-03, G-69; Karar 30). Klasik form: e-posta ve şifre. Kayıt ve "şifremi unuttum"
// e-postaya gelen 6 haneli kodla başlar, kod doğrulanınca şifre belirlenir; ayrı sıfırlama bağlantısı yoktur. Şifre
// istemeyen yalnız kodla girer. Kapalı betada yeni hesap davet koduyla açılır.
// Aynı origin: istekler /v1 üzerinden api'ye gider, CORS yok. Oturum çerezi HttpOnly'dir; JS yalnız CSRF değerini okur ve
// durum değiştiren isteklere ekler (WEB-03). Şifre bileşen durumu dışında hiçbir yerde tutulmaz.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useCopy } from '../auth-page';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { csrfFromCookie } from '../../lib/csrf';
import { asksPassword, errorField, firstStep, focusTarget, type Intent, inviteProblem, type LoginField, type LoginView, PASSWORD_MIN, type Problem, showStep, type Step } from '../../lib/login-form';
import { afterLogin } from '../../lib/next-path';
import type { Provider } from '../../lib/oidc-return';
import { loginMessage } from './messages';
import { PasswordField } from './password-field';
import { SocialButtons } from './social';

const HEADINGS: Record<Intent, readonly [string, string]> = {
  code: ['E-posta koduyla gir', 'Sign in with an email code'],
  signup: ['Kayıt ol', 'Create your account'],
  reset: ['Şifreni yenile', 'Reset your password'],
};

/** Geldiği sayfaya, işletme girişinde panele döner; adres yalnız bu sitenin kendi yolu olabilir (safeNext). Tam yükleme: üst çubuk oturumu yeniden okur. */
function leave(member: Schemas['AuthResult']['claimableGuestMembership']): void {
  window.location.replace(member ? `/planlar/${member.tripId}?bagla=${member.memberId}` : (afterLogin(window.location) ?? '/'));
}

/** `business`: işletme girişi (Karar 34). Hesap ve akış siteyle aynıdır; başlık, açıklama ve dönüş yeri değişir. */
export function LoginForm({ password: passwordOpen, providers, business = false }: { password: boolean; providers: readonly Provider[]; business?: boolean }) {
  const t = useCopy();
  // Adım ve hatası birlikte durur: adım değişince eski hata kalmaz.
  const [view, setView] = useState<LoginView>(showStep('loading'));
  const { step, error } = view;
  const [intent, setIntent] = useState<Intent>('code');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [betaCode, setBetaCode] = useState('');
  const [needsBeta, setNeedsBeta] = useState(false);
  const [hasInvite, setHasInvite] = useState(false);
  const [challengeId, setChallengeId] = useState('');
  const [user, setUser] = useState<Schemas['User'] | null>(null);
  const [member, setMember] = useState<Schemas['AuthResult']['claimableGuestMembership']>(null);
  const [busy, setBusy] = useState(false);
  // Bu tarayıcı bir plana misafir katılmış olabilir (ACC-04): hesap davet kodu istemeden açılır, kayıt sonra bağlanır.
  const [guest, setGuest] = useState(false);

  // Adım değişince ya da alan hatasında odak ilgili alana gider (klavye ve ekran okuyucu). İlk açılışta gitmez.
  const moveFocus = useRef(false);
  const go = (next: Step, why: Intent = intent) => {
    moveFocus.current = true;
    setIntent(why);
    setPassword('');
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
    const first = firstStep(passwordOpen, new URLSearchParams(window.location.search).get('gorunum'));
    const open = () => { setIntent(first.intent); setHasInvite(first.intent === 'signup'); setView(showStep(first.step)); };
    // Oturum çerezi yoksa istek atılmaz (D-05).
    if (csrfFromCookie(document.cookie) === undefined) return open();
    void api.me().then((r) => {
      if (!r.ok) { setGuest(true); return open(); }
      setUser(r.data);
      setView(showStep('signedIn'));
    });
  }, [passwordOpen]);

  async function signIn(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    clearError();
    const r = await api.loginWithPassword({ email: email.trim(), password });
    if (r.ok) return leave(r.data.claimableGuestMembership);
    setBusy(false);
    fail(r.problem);
  }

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
      return fail(inviteProblem(r.problem, body.betaInviteCode));
    }
    // Silinmek üzere olan hesapta şifre belirlenemez; önce silmeyi geri alır (her sayfada görünen uyarı).
    if (r.data.user?.status === 'pending_deletion' || !asksPassword(intent, passwordOpen, r.data.user?.authMethods ?? [])) return leave(r.data.claimableGuestMembership);
    setMember(r.data.claimableGuestMembership);
    setBusy(false);
    go('newPassword');
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    if ([...newPassword].length < PASSWORD_MIN) {
      return fail({ errors: [{ pointer: '/newPassword', detail: `Şifre en az ${PASSWORD_MIN} karakter olmalı.` }] });
    }
    setBusy(true);
    clearError();
    const r = await api.setPassword({ newPassword });
    if (r.ok) return leave(member);
    setBusy(false);
    fail(r.problem);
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
    go(passwordOpen ? 'password' : 'email', 'code');
  }

  // Hata metni hatalı alanın altında ve ona bağlı (aria-describedby); alansız hatada da aynı yerde okunur.
  const wrong = errorField(view);
  const alert = error && <p role="alert" id="login-error" className="error">{loginMessage(error, t)}</p>;
  const invalid = (field: LoginField) => (wrong === field ? { 'aria-invalid': true, 'aria-describedby': 'login-error' } : {});
  const social = <SocialButtons providers={providers} busy={busy} onBusy={setBusy} onProblem={fail} />;

  if (step === 'loading') return <><h1>{t('Giriş yap', 'Sign in')}</h1><p className="auth-lead">{t('Yükleniyor…', 'Loading…')}</p></>;

  if (step === 'signedIn') {
    return (
      <>
        <h1>{t('Giriş yapıldı', 'Signed in')}</h1>
        <section>
          <p id="signed-in" tabIndex={-1}><strong>{user?.email}</strong></p>
          <button type="button" onClick={() => void logout()} disabled={busy}>
            {t('Çıkış yap', 'Sign out')}
          </button>
          {alert}
          <p className="ap-back">{business ? <a href="/isletme">{t('İşletme paneline git', 'Go to the business panel')}</a> : <a href="/">{t('Ana sayfaya git', 'Go to home')}</a>}</p>
        </section>
      </>
    );
  }

  const emailField = (
    <>
      <label htmlFor="email">{t('E-posta', 'Email')}</label>
      <input
        id="email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete={step === 'password' ? 'username' : 'email'}
        spellCheck={false}
        maxLength={254}
        placeholder={t('ad@ornek.com', 'name@example.com')}
        required
        {...invalid('email')}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
    </>
  );

  if (step === 'password') {
    return (
      <>
        <h1>{business ? t('İşletme girişi', 'Business sign-in') : t('Giriş yap', 'Sign in')}</h1>
        {business ? <p className="auth-lead">{t('Tesisini yönetmek için hesabınla gir. Hesabın yoksa buradan açabilirsin.', 'Sign in with your account to manage your place, or create one here.')}</p> : null}
        <form onSubmit={(e) => void signIn(e)}>
          {emailField}
          <span className="ap-label-row">
            <label htmlFor="password">{t('Şifre', 'Password')}</label>
            <button type="button" className="link" disabled={busy} onClick={() => go('email', 'reset')}>{t('Şifremi unuttum', 'Forgot password')}</button>
          </span>
          <PasswordField id="password" value={password} onChange={setPassword} invalid={wrong === 'password'} {...(wrong === 'password' ? { describedBy: 'login-error' } : {})} />
          {alert}
          <button type="submit" className="ap-block" disabled={busy}>{t('Giriş yap', 'Sign in')}</button>
          <button type="button" className="link" disabled={busy} onClick={() => go('email', 'code')}>{t('Şifresiz gir: e-postama kod gönder', 'No password? Email me a code')}</button>
        </form>
        {social}
        <p className="ap-switch">
          {t('Hesabın yok mu?', 'No account yet?')}{' '}
          <button type="button" className="link" disabled={busy} onClick={() => { setHasInvite(true); go('email', 'signup'); }}>{t('Kayıt ol', 'Sign up')}</button>
        </p>
      </>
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
      <>
        <h1>{t('E-postana bak', 'Check your email')}</h1>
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
            {intent === 'code' ? t('Giriş yap', 'Sign in') : t('Devam et', 'Continue')}
          </button>
          <button type="button" className="link" onClick={() => go('email')} disabled={busy}>
            {t('Farklı e-posta / yeni kod', 'Change email or request another code')}
          </button>
        </form>
      </>
    );
  }

  if (step === 'newPassword') {
    return (
      <>
        <h1>{t('Şifre belirle', 'Set a password')}</h1>
        <form onSubmit={(e) => void savePassword(e)}>
          <p className="auth-lead">
            {intent === 'reset'
              ? t('Kaydedince diğer cihazlardaki oturumların kapanır.', 'Saving it signs you out on your other devices.')
              : t('Hesabın hazır. Sonraki girişte e-postan ve bu şifre yeter.', 'Your account is ready. Next time your email and this password are enough.')}
          </p>
          {/* Şifre yöneticisi kaydı doğru hesapla eşlesin. */}
          <input type="email" name="username" autoComplete="username" value={email.trim()} readOnly hidden />
          <label htmlFor="newPassword">{t('Yeni şifre', 'New password')}</label>
          <PasswordField id="newPassword" fresh value={newPassword} onChange={setNewPassword} invalid={wrong === 'newPassword'} describedBy={wrong === 'newPassword' ? 'login-error password-hint' : 'password-hint'} />
          <p className="note" id="password-hint">{t(`En az ${PASSWORD_MIN} karakter. Birkaç kelimelik bir cümle hem güçlü hem kolay hatırlanır.`, `At least ${PASSWORD_MIN} characters. A sentence of a few words is strong and easy to remember.`)}</p>
          {alert}
          <button type="submit" className="ap-block" disabled={busy}>{t('Kaydet ve devam et', 'Save and continue')}</button>
          <button type="button" className="link" disabled={busy} onClick={() => leave(member)}>{t('Şimdi değil', 'Not now')}</button>
        </form>
      </>
    );
  }

  const signup = intent === 'signup';
  return (
    <>
      <h1>{passwordOpen || signup ? t(...HEADINGS[intent]) : business ? t('İşletme girişi', 'Business sign-in') : t('Giriş yap veya kaydol', 'Sign in or sign up')}</h1>
      <p className="auth-lead">
        {intent === 'reset'
          ? t('E-postanı yaz, 6 haneli bir kod gönderelim. Kodu yazınca yeni şifreni belirlersin.', 'Enter your email to get a six-digit code. After the code you set a new password.')
          : t('E-postanı yaz, sana 6 haneli bir kod gönderelim.', 'Enter your email to get a six-digit code.')}
        {intent !== 'reset' && (signup || !passwordOpen) && (
          <>
            {' '}{t('Yeni hesap davetle açılır.', 'New accounts need an invitation.')}{' '}
            <Link href="/bekleme-listesi">{t('Bekleme listesi', 'Join the waitlist')}</Link>
          </>
        )}
      </p>
      <form onSubmit={(e) => void requestCode(e)}>
        {emailField}
        {hasInvite && intent !== 'reset' && invite(false)}
        {alert}
        <button type="submit" className="ap-block" disabled={busy}>
          {t('Kod gönder', 'Send code')}
        </button>
        {!hasInvite && intent !== 'reset' && (
          <button type="button" className="link" onClick={() => setHasInvite(true)}>
            {t('Davet kodum var', 'I have an invitation code')}
          </button>
        )}
        {/* Sözleşmenin kabulü ile aydınlatma ayrı cümlede: aydınlatma onaya bağlanmaz (Aydınlatma Tebliği md. 5).
            [HUKUK-UZMAN] Bağlantılı metinler taslaktır (G-60); onay sürümünü api PRIVACY_NOTICE_VERSION ile kaydeder. */}
        {intent !== 'reset' && (
          <p className="note ap-legal">
            {t('Hesap açınca ', 'By creating an account you accept the ')}
            <Link href="/kosullar">{t('hizmet sözleşmesini (taslak)', 'terms of service (draft)')}</Link>
            {t(' kabul etmiş olursun. Verini nasıl işlediğimiz ', '. How we process your data is explained in the ')}
            <Link href="/aydinlatma">{t('aydınlatma metninde', 'privacy notice')}</Link>
            {t(' yazar.', '.')}
          </p>
        )}
      </form>
      {signup || !passwordOpen ? social : null}
      {passwordOpen && (
        <p className="ap-switch">
          {signup ? `${t('Hesabın var mı?', 'Already have an account?')} ` : null}
          <button type="button" className="link" disabled={busy} onClick={() => go('password', 'code')}>{signup ? t('Giriş yap', 'Sign in') : t('Şifreyle gir', 'Sign in with a password')}</button>
        </p>
      )}
    </>
  );
}
