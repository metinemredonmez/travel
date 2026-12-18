'use client';
// E-postadaki giriş bağlantısı (D2-01, D3-01; AUT-02). Sayfa açılınca token kendiliğinden gönderilmez: e-posta
// istemcilerinin ve güvenlik tarayıcılarının ön izlemesi tokeni tüketemez. Kişi "Giriş yap"a basınca bir kez
// `POST /v1/auth/otp/link` çağrılır. Token okunur okunmaz adres çubuğundan ve tarayıcı geçmişinden silinir.
import type { Schemas } from '@travel/contract';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { LINK_MESSAGES, type LinkOutcome, linkOutcome, linkToken } from '../../../lib/login-link';

type Problem = { code?: string };

export function LinkForm() {
  // undefined: henüz okunmadı (sunucu çizimi); null: bağlantı yok ya da bozuk.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [outcome, setOutcome] = useState<LinkOutcome | null>(null);
  const [user, setUser] = useState<Schemas['User'] | null>(null);
  const [betaCode, setBetaCode] = useState('');
  const [busy, setBusy] = useState(false);

  // `#` bir kez okunur ve hemen silinir. Efekt yeniden çalışırsa (React StrictMode, yeniden bağlanma) değer ref'ten
  // gelir; ikinci okuma boş `#` görüp geçerli bağlantıyı "bozuk" saymaz (tarayıcı testinde bulundu, D3-01).
  // Aynı sekmede yeni bağlantı açılırsa (`hashchange`) yeni değer okunur.
  const read = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const take = (): string | null => {
      const found = linkToken(window.location.hash);
      if (window.location.hash !== '') window.history.replaceState(null, '', window.location.pathname);
      return found;
    };
    if (read.current === undefined) read.current = take();
    setToken(read.current);
    const onHash = () => {
      if (window.location.hash === '') return;
      read.current = take();
      setOutcome(null);
      setUser(null);
      setToken(read.current);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!token || busy) return;
    setBusy(true);
    const body: Schemas['OtpLinkInput'] = { token, client: 'web' };
    if (outcome === 'betaRequired' && betaCode.trim()) body.betaInviteCode = betaCode.trim().toUpperCase();
    let result: LinkOutcome;
    try {
      const res = await fetch('/v1/auth/otp/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as Schemas['AuthResult'] & Problem;
      result = linkOutcome(res.status, json.code);
      if (result === 'signedIn') setUser(json.user ?? null);
    } catch {
      result = 'retry';
    }
    setBusy(false);
    setOutcome(result);
    // Kullanılmış ya da geçersiz token bellekte de tutulmaz.
    if (result === 'signedIn' || result === 'invalid') setToken(null);
  }

  if (token === undefined) return <p>Yükleniyor…</p>;

  if (outcome === 'signedIn') {
    return (
      <section>
        <p>
          Giriş yapıldı{user?.email ? ': ' : '.'}
          {user?.email && <strong>{user.email}</strong>}
        </p>
        <p>
          <a href="/">Ana sayfaya dön</a>
        </p>
      </section>
    );
  }

  if (token === null) {
    return (
      <section>
        <p role="alert" className="error">
          {outcome === 'invalid' ? LINK_MESSAGES.invalid : 'Bağlantı eksik ya da bozuk. E-postadaki bağlantıyı yeniden açın ya da giriş sayfasından yeni kod isteyin.'}
        </p>
        <p>
          <a href="/giris">Giriş sayfasına git</a>
        </p>
      </section>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <p>Bu cihazda oturum açmak için düğmeye basın. Bağlantı tek kullanımlıktır; kullanılınca e-postadaki kod da geçersiz olur.</p>
      {outcome === 'betaRequired' && (
        <>
          <label htmlFor="beta">Davet kodu</label>
          <input id="beta" name="beta" autoComplete="off" required value={betaCode} onChange={(e) => setBetaCode(e.target.value)} />
        </>
      )}
      <button type="submit" disabled={busy}>
        Giriş yap
      </button>
      {outcome !== null && (
        <p role="alert" className="error">
          {LINK_MESSAGES[outcome]}
        </p>
      )}
      <p className="note">
        Bu isteği siz yapmadıysanız sayfayı kapatın; hesabınızda değişiklik yapılmaz. <a href="/giris">Kodla giriş</a>
      </p>
    </form>
  );
}
