'use client';
// E-posta koduyla giriş ve kayıt (ACC-01, ACC-03): tek akış, e-posta → kod. Kapalı betada yeni hesap davet koduyla
// açılır; kod baştan "Davet kodum var" ile ya da sunucu istediğinde (beta-invite-required) girilir.
// Aynı origin: istekler /v1 üzerinden api'ye gider, CORS yok.
// Oturum çerezi HttpOnly'dir; JS yalnız CSRF değerini okur ve durum değiştiren isteklere ekler (WEB-03).
import type { Schemas } from '@travel/contract';
import { type FormEvent, useEffect, useState } from 'react';
import { csrfFromCookie as readCsrf } from '../../lib/csrf';

const csrfFromCookie = (): string | undefined => readCsrf(document.cookie);

type Step = 'loading' | 'email' | 'code' | 'signedIn';
type Problem = { code?: string; errors?: { pointer: string; detail: string }[] };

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
  const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
  if (res.status === 204) return { ok: true, data: undefined as T };
  const json = (await res.json().catch(() => ({}))) as T & Problem;
  return res.ok ? { ok: true, data: json } : { ok: false, problem: json };
}

function message(problem: Problem): string {
  const field = problem.errors?.[0];
  if (field) return field.detail;
  return MESSAGES[problem.code ?? ''] ?? 'Beklenmeyen bir hata oluştu.';
}

export function LoginForm() {
  const [step, setStep] = useState<Step>('loading');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [betaCode, setBetaCode] = useState('');
  const [needsBeta, setNeedsBeta] = useState(false);
  const [hasInvite, setHasInvite] = useState(false);
  const [challengeId, setChallengeId] = useState('');
  const [user, setUser] = useState<Schemas['User'] | null>(null);
  const [csrf, setCsrf] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch('/v1/me').then(async (res) => {
      if (res.ok) {
        setUser((await res.json()) as Schemas['User']);
        setCsrf(csrfFromCookie());
        setStep('signedIn');
      } else {
        setStep('email');
      }
    });
  }, []);

  async function requestCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await post<Schemas['OtpChallenge']>('/v1/auth/otp/request', { email: email.trim(), purpose: 'login' });
    setBusy(false);
    if (!r.ok) return setError(message(r.problem));
    setChallengeId(r.data.challengeId);
    setCode('');
    setStep('code');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body: Schemas['OtpVerifyInput'] = { challengeId, code: code.trim(), client: 'web' };
    if ((needsBeta || hasInvite) && betaCode.trim()) body.betaInviteCode = betaCode.trim().toUpperCase();
    const r = await post<Schemas['AuthResult']>('/v1/auth/otp/verify', body);
    setBusy(false);
    if (!r.ok) {
      if (r.problem.code === 'beta-invite-required') setNeedsBeta(true);
      return setError(message(r.problem));
    }
    setUser(r.data.user ?? null);
    setCsrf(r.data.csrfToken ?? csrfFromCookie());
    setStep('signedIn');
  }

  async function logout() {
    setBusy(true);
    const r = await post<undefined>('/v1/auth/logout', {}, csrf);
    setBusy(false);
    if (!r.ok) return setError(message(r.problem));
    setUser(null);
    setEmail('');
    setNeedsBeta(false);
    setHasInvite(false);
    setBetaCode('');
    setStep('email');
  }

  if (step === 'loading') return <p>Yükleniyor…</p>;

  if (step === 'signedIn') {
    return (
      <section>
        <p>
          Giriş yapıldı: <strong>{user?.email}</strong>
        </p>
        <button type="button" onClick={() => void logout()} disabled={busy}>
          Çıkış yap
        </button>
        {error && <p role="alert" className="error">{error}</p>}
      </section>
    );
  }

  const invite = (required: boolean) => (
    <>
      <label htmlFor="beta">Davet kodu</label>
      <input
        id="beta"
        name="beta"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={32}
        required={required}
        value={betaCode}
        onChange={(e) => setBetaCode(e.target.value)}
      />
    </>
  );

  if (step === 'code') {
    return (
      <form onSubmit={(e) => void verify(e)}>
        <p>
          <strong>{email.trim()}</strong> adresine 6 haneli bir kod gönderdik. Kod 10 dakika geçerli.
        </p>
        <label htmlFor="code">Kod</label>
        <input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {(needsBeta || hasInvite) && invite(needsBeta)}
        <button type="submit" className="ap-block" disabled={busy}>
          Giriş yap
        </button>
        <button type="button" className="link" onClick={() => setStep('email')} disabled={busy}>
          Farklı e-posta / yeni kod
        </button>
        {error && <p role="alert" className="error">{error}</p>}
      </form>
    );
  }

  return (
    <form onSubmit={(e) => void requestCode(e)}>
      <label htmlFor="email">E-posta</label>
      <input
        id="email"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        spellCheck={false}
        maxLength={254}
        placeholder="ad@ornek.com"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      {hasInvite && invite(false)}
      <button type="submit" className="ap-block" disabled={busy}>
        Devam et
      </button>
      {!hasInvite && (
        <button type="button" className="link" onClick={() => setHasInvite(true)}>
          Davet kodum var
        </button>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {/* [HUKUK-UZMAN] Aydınlatma metni hazırlanınca bağlantı eklenecek; sürümü api PRIVACY_NOTICE_VERSION ile kaydeder. */}
      <p className="note ap-legal">Devam ederek kişisel verilerin işlenmesine ilişkin aydınlatma metnini (taslak) okuduğunuzu kabul edersiniz.</p>
    </form>
  );
}
