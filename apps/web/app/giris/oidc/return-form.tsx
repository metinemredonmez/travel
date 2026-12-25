'use client';
// Google ya da Apple'dan dönüşün son adımı (ACC-02 AC1, ACC-03). Çerezdeki değer bir kez okunur ve silinir; girişim sekmede
// saklanandır. Yeni hesap davet kodu isterse aynı girişim kodla tamamlanır; adres var olan bir hesaptaysa bağlama yalnız o
// adrese giden e-posta koduyla olur (otomatik bağlama yok).
import type { Schemas } from '@travel/contract';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useCopy } from '../../auth-page';
import { api, type Result } from '../../../lib/api';
import { inviteProblem, type Problem } from '../../../lib/login-form';
import { safeNext } from '../../../lib/next-path';
import { decodeReturn, type OidcReturn, PENDING_KEY, type Pending, readPending, RETURN_COOKIE, returnCookie } from '../../../lib/oidc-return';
import { loginMessage } from '../messages';

type Step = 'working' | 'invite' | 'linkEmail' | 'linkCode' | 'failed';
interface Attempt { pending: Pending; back: OidcReturn }

/** Çerez ve sekme kaydı okunur, ikisi de silinir. Biri yoksa ya da sağlayıcı tutmuyorsa giriş tamamlanmaz. */
function take(): Attempt | null {
  const back = decodeReturn(returnCookie(document.cookie));
  document.cookie = `${RETURN_COOKIE}=; Path=/; Secure; SameSite=Strict; Max-Age=0`;
  let pending: Pending | null = null;
  try {
    pending = readPending(sessionStorage.getItem(PENDING_KEY));
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Depolama kapalı: girişim bulunamaz.
  }
  return back !== null && !('cancelled' in back) && pending?.provider === back.provider ? { pending, back } : null;
}

export function ReturnForm() {
  const t = useCopy();
  const [step, setStep] = useState<Step>('working');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [beta, setBeta] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [busy, setBusy] = useState(false);
  // Efekt iki kez çalışsa da (React StrictMode) değerler bir kez okunur ve bir kez gönderilir.
  const attempt = useRef<Attempt | null | undefined>(undefined);

  const settle = useCallback((r: Result<Schemas['AuthResult']>, invite?: string) => {
    if (r.ok) {
      const member = r.data.claimableGuestMembership;
      window.location.replace(member ? `/planlar/${member.tripId}?bagla=${member.memberId}` : (safeNext(attempt.current?.pending.next) ?? '/'));
      return;
    }
    setBusy(false);
    setProblem(invite === undefined && r.problem.code === 'beta-invite-required' ? null : inviteProblem(r.problem, invite));
    if (r.problem.code === 'beta-invite-required') setStep('invite');
    else if (r.problem.code === 'account-link-required') { setProblem(null); setStep('linkEmail'); }
    else if (r.problem.code !== 'otp-invalid' && r.status !== 429 && r.status !== 0) setStep('failed');
    else setStep((s) => (s === 'working' ? 'failed' : s));
  }, []);

  const complete = useCallback(async (betaInviteCode?: string) => {
    const a = attempt.current;
    if (!a) return;
    settle(await api.completeOidc(a.back.provider, { attemptId: a.pending.attemptId, code: a.back.code, state: a.back.state, ...(betaInviteCode ? { betaInviteCode } : {}) }), betaInviteCode);
  }, [settle]);

  useEffect(() => {
    if (attempt.current !== undefined) return;
    attempt.current = take();
    if (attempt.current === null) setStep('failed');
    else void complete();
  }, [complete]);

  async function submitInvite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    await complete(beta.trim().toUpperCase());
  }

  async function requestLinkCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const r = await api.requestOtp({ email: email.trim(), purpose: 'link_identity' });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setChallengeId(r.data.challengeId);
    setStep('linkCode');
  }

  async function submitLinkCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    settle(await api.verifyOtp({ challengeId, code: code.trim(), client: 'web' }));
  }

  const alert = problem && <p role="alert" id="oidc-error" className="error">{loginMessage(problem, t)}</p>;
  const described = problem ? { 'aria-describedby': 'oidc-error' } : {};
  const back = <p className="ap-back"><a href="/giris">{t('Giriş sayfasına dön', 'Back to sign in')}</a></p>;

  if (step === 'working') return <><h1>{t('Giriş tamamlanıyor', 'Completing sign-in')}</h1><p className="auth-lead" role="status">{t('Bir saniye…', 'One moment…')}</p></>;
  if (step === 'failed') {
    return (
      <>
        <h1>{t('Giriş tamamlanamadı', 'Sign-in was not completed')}</h1>
        <section>
          {alert ?? <p role="alert">{t('Giriş yarıda kaldı ya da süresi doldu. Baştan dene ya da e-posta koduyla gir.', 'The sign-in was cancelled or expired. Start again or use an email code.')}</p>}
          {back}
        </section>
      </>
    );
  }
  if (step === 'invite') {
    return (
      <>
        <h1>{t('Davet kodunu yaz', 'Enter your invitation code')}</h1>
        <p className="auth-lead">{t('Yeni hesap davetle açılır.', 'New accounts need an invitation.')} <a href="/bekleme-listesi">{t('Bekleme listesi', 'Join the waitlist')}</a></p>
        <form onSubmit={(e) => void submitInvite(e)}>
          <label htmlFor="beta">{t('Davet kodu', 'Invitation code')}</label>
          <input id="beta" name="beta" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={32} required {...described} value={beta} onChange={(e) => setBeta(e.target.value)} />
          {alert}
          <button type="submit" className="ap-block" disabled={busy}>{t('Hesabı aç', 'Create account')}</button>
        </form>
        {back}
      </>
    );
  }
  if (step === 'linkEmail') {
    return (
      <>
        <h1>{t('Hesabını bağla', 'Link your account')}</h1>
        <p className="auth-lead">{t('Bu e-postayla zaten bir hesabın var. Senin olduğunu doğrulamak için adresini yaz, kod gönderelim.', 'You already have an account with this email. Enter the address and we will send a code to confirm it is yours.')}</p>
        <form onSubmit={(e) => void requestLinkCode(e)}>
          <label htmlFor="email">{t('E-posta', 'Email')}</label>
          <input id="email" name="email" type="email" inputMode="email" autoComplete="email" maxLength={254} required {...described} value={email} onChange={(e) => setEmail(e.target.value)} />
          {alert}
          <button type="submit" className="ap-block" disabled={busy}>{t('Kod gönder', 'Send code')}</button>
        </form>
        {back}
      </>
    );
  }
  return (
    <>
      <h1>{t('E-postana bak', 'Check your email')}</h1>
      <p className="auth-lead">{t('Adres hesabınla eşleşiyorsa 6 haneli kod gönderdik. Kod 10 dakika geçerli.', 'If the address matches your account, we sent a six-digit code. It expires in 10 minutes.')}</p>
      <form onSubmit={(e) => void submitLinkCode(e)}>
        <label htmlFor="code">{t('Kod', 'Code')}</label>
        <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required {...described} value={code} onChange={(e) => setCode(e.target.value)} />
        {alert}
        <button type="submit" className="ap-block" disabled={busy}>{t('Bağla ve gir', 'Link and sign in')}</button>
        <button type="button" className="link" disabled={busy} onClick={() => { setProblem(null); setStep('linkEmail'); }}>{t('Farklı e-posta / yeni kod', 'Change email or request another code')}</button>
      </form>
      {back}
    </>
  );
}
