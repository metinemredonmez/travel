'use client';
// Bekleme listesi pazarlama izni onayı (0056, D4-04; çift onay). Sayfa açılınca token kendiliğinden gönderilmez:
// e-posta istemcilerinin ve güvenlik tarayıcılarının ön izlemesi onay veremez. Kişi "Onaylıyorum"a basınca bir kez
// `POST /v1/waitlist/marketing-confirmation` çağrılır. Token okunur okunmaz adres çubuğundan ve geçmişten silinir.
import { useCopy } from '../../auth-page';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { csrfFromCookie } from '../../../lib/csrf';
import { CONFIRM_MESSAGES, type ConfirmOutcome, confirmOutcome, confirmToken } from '../../../lib/waitlist-confirm';

type Problem = { code?: string };

const english = {
  invalid: 'This link is invalid, expired or already used. Request another from the waitlist form.',
  rateLimited: 'Too many attempts. Please try again later.',
  retry: 'Please try again later.',
};

export function ConfirmForm() {
  const t = useCopy();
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

  if (token === undefined) return <p>{t('Yükleniyor…', 'Loading…')}</p>;

  if (outcome === 'confirmed') {
    return (
      <section>
        <p>{t('Teşekkürler, izniniz kaydedildi. Kampanya ve duyuru e-postaları bu adrese gönderilebilir.', 'Thank you. You have opted in to receive offers and announcements.')}</p>
        <p className="note">{t('İzninizi istediğiniz zaman geri alabilirsiniz: e-postalardaki bağlantıdan ya da hesap açınca ayarlardan.', 'You can unsubscribe anytime using the email link or your account settings.')}</p>
        <p>
          <a href="/">{t('Ana sayfaya dön', 'Back to home')}</a>
        </p>
      </section>
    );
  }

  if (token === null) {
    return (
      <section>
        <p role="alert" className="error">
          {outcome === 'invalid' ? t(CONFIRM_MESSAGES.invalid, english.invalid) : t('Bağlantı eksik ya da bozuk. E-postadaki bağlantıyı yeniden açın.', 'The link is incomplete. Open it again from your email.')}
        </p>
        <p>
          <a href="/">{t('Ana sayfaya dön', 'Back to home')}</a>
        </p>
      </section>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <p>
        {t('Bekleme listesine katılırken kampanya ve duyuru e-postaları almak istediğinizi belirttiniz. Onaylamak için düğmeye basın. Bağlantı tek kullanımlıktır.', 'You requested offers and announcements when joining the waitlist. Confirm with this single-use link.')}
      </p>
      <button type="submit" disabled={busy}>
        {t('Onaylıyorum', 'Confirm')}
      </button>
      {outcome !== null && (
        <p role="alert" className="error">
          {t(CONFIRM_MESSAGES[outcome], english[outcome])}
        </p>
      )}
      <p className="note">{t('Bu isteği siz yapmadıysanız sayfayı kapatın; onaylamadıkça size kampanya e-postası gönderilmez.', 'If you did not request this, close the page. No offers will be sent without confirmation.')}</p>
    </form>
  );
}
