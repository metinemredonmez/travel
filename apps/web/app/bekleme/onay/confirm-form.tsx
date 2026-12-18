'use client';
// Bekleme listesi pazarlama izni onayı (0056, D4-04; çift onay). Sayfa açılınca token kendiliğinden gönderilmez:
// e-posta istemcilerinin ve güvenlik tarayıcılarının ön izlemesi onay veremez. Kişi "Onaylıyorum"a basınca bir kez
// `POST /v1/waitlist/marketing-confirmation` çağrılır. Token okunur okunmaz adres çubuğundan ve geçmişten silinir.
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { csrfFromCookie } from '../../../lib/csrf';
import { CONFIRM_MESSAGES, type ConfirmOutcome, confirmOutcome, confirmToken } from '../../../lib/waitlist-confirm';

type Problem = { code?: string };

export function ConfirmForm() {
  // undefined: henüz okunmadı (sunucu çizimi); null: bağlantı yok ya da bozuk.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [outcome, setOutcome] = useState<ConfirmOutcome | null>(null);
  const [busy, setBusy] = useState(false);

  // `#` bir kez okunur ve hemen silinir; efekt yeniden çalışırsa değer ref'ten gelir (giriş bağlantısı sayfasındaki
  // StrictMode bulgusu, D3-01). Aynı sekmede yeni bağlantı açılırsa (`hashchange`) yeni değer okunur.
  const read = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const take = (): string | null => {
      const found = confirmToken(window.location.hash);
      if (window.location.hash !== '') window.history.replaceState(null, '', window.location.pathname);
      return found;
    };
    if (read.current === undefined) read.current = take();
    setToken(read.current);
    const onHash = () => {
      if (window.location.hash === '') return;
      read.current = take();
      setOutcome(null);
      setToken(read.current);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!token || busy) return;
    setBusy(true);
    let result: ConfirmOutcome;
    try {
      // Oturum açıksa uç CSRF değeri ister (WEB-03); oturum yoksa çerez de yoktur.
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      const csrf = csrfFromCookie(document.cookie);
      if (csrf) headers['x-csrf-token'] = csrf;
      const res = await fetch('/v1/waitlist/marketing-confirmation', { method: 'POST', headers, body: JSON.stringify({ token }) });
      const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Problem;
      result = confirmOutcome(res.status, json.code);
    } catch {
      result = 'retry';
    }
    setBusy(false);
    setOutcome(result);
    // Kullanılmış ya da geçersiz token bellekte de tutulmaz.
    if (result === 'confirmed' || result === 'invalid') setToken(null);
  }

  if (token === undefined) return <p>Yükleniyor…</p>;

  if (outcome === 'confirmed') {
    return (
      <section>
        <p>Teşekkürler, izniniz kaydedildi. Kampanya ve duyuru e-postaları bu adrese gönderilebilir.</p>
        <p className="note">İzninizi istediğiniz zaman geri alabilirsiniz: e-postalardaki bağlantıdan ya da hesap açınca ayarlardan.</p>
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
          {outcome === 'invalid' ? CONFIRM_MESSAGES.invalid : 'Bağlantı eksik ya da bozuk. E-postadaki bağlantıyı yeniden açın.'}
        </p>
        <p>
          <a href="/">Ana sayfaya dön</a>
        </p>
      </section>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <p>
        Bekleme listesine katılırken kampanya ve duyuru e-postaları almak istediğinizi belirttiniz. Onaylamak için düğmeye
        basın. Bağlantı tek kullanımlıktır.
      </p>
      <button type="submit" disabled={busy}>
        Onaylıyorum
      </button>
      {outcome !== null && (
        <p role="alert" className="error">
          {CONFIRM_MESSAGES[outcome]}
        </p>
      )}
      <p className="note">Bu isteği siz yapmadıysanız sayfayı kapatın; onaylamadıkça size kampanya e-postası gönderilmez.</p>
    </form>
  );
}
