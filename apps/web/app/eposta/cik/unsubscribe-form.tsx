'use client';
// Pazarlama e-postasından çıkma (0058; ACC-06 AC3). Sayfa açılınca token kendiliğinden gönderilmez: e-posta
// istemcilerinin ve güvenlik tarayıcılarının ön izlemesi ret yazamaz. Kişi düğmeye basınca bir kez
// `POST /v1/marketing-unsubscribe/<token>` çağrılır (uç kimliksizdir; oturum ve CSRF gerekmez). Token okunur okunmaz
// adres çubuğundan ve geçmişten silinir. Posta istemcisindeki "Abonelikten çık" düğmesi aynı ucu sayfasız çağırır.
import { useCopy } from '../../auth-page';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  UNSUBSCRIBE_MESSAGES,
  type UnsubscribeOutcome,
  unsubscribeOutcome,
  unsubscribeToken,
} from '../../../lib/marketing-unsubscribe';

type Problem = { code?: string };

const english = {
  invalid: 'This link is invalid or expired. Use account settings or iys.org.tr to unsubscribe.',
  rateLimited: 'Too many attempts. Please try again later.',
  retry: 'Please try again later.',
};

export function UnsubscribeForm() {
  const t = useCopy();
  // undefined: henüz okunmadı (sunucu çizimi); null: bağlantı yok ya da bozuk.
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [outcome, setOutcome] = useState<UnsubscribeOutcome | null>(null);
  const [busy, setBusy] = useState(false);

  // `#` bir kez okunur ve hemen silinir; efekt yeniden çalışırsa değer ref'ten gelir (StrictMode, D3-01). Aynı sekmede
  // yeni bağlantı açılırsa (`hashchange`) yeni değer okunur.
  const read = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const take = (): string | null => {
      const found = unsubscribeToken(window.location.hash);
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
    let result: UnsubscribeOutcome;
    try {
      const res = await fetch(`/v1/marketing-unsubscribe/${token}`, { method: 'POST' });
      const json = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as Problem;
      result = unsubscribeOutcome(res.status, json.code);
    } catch {
      result = 'retry';
    }
    setBusy(false);
    setOutcome(result);
    if (result === 'done' || result === 'invalid') setToken(null);
  }

  if (token === undefined) return <p>{t('Yükleniyor…', 'Loading…')}</p>;

  if (outcome === 'done') {
    return (
      <section>
        <p>{t('Ret kaydedildi. Bu adrese artık kampanya ve duyuru e-postası gönderilmez.', 'You have unsubscribed from offers and announcements.')}</p>
        <p className="note">
          {t('Giriş kodu ve plan bildirimleri gibi işlem e-postaları gelmeye devam eder. Fikrinizi değiştirirseniz hesap ayarlarından yeniden izin verebilirsiniz.', 'You will still receive sign-in codes and plan notifications. You can opt back in from your account settings.')}
        </p>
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
          {outcome === 'invalid' ? t(UNSUBSCRIBE_MESSAGES.invalid, english.invalid) : t('Bağlantı eksik ya da bozuk. E-postadaki bağlantıyı yeniden açın.', 'The link is incomplete. Open it again from your email.')}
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
        {t('Kampanya ve duyuru e-postalarını artık almak istemiyorsanız düğmeye basın. Ret ücretsizdir ve hemen uygulanır; bu adrese bağlı hesap ve bekleme listesi kaydının ikisi için de geçerlidir.', 'Unsubscribe from offers and announcements for both your account and waitlist entry. This is free and takes effect immediately.')}
      </p>
      <button type="submit" disabled={busy}>
        {t('E-postalardan çık', 'Unsubscribe')}
      </button>
      {outcome !== null && (
        <p role="alert" className="error">
          {t(UNSUBSCRIBE_MESSAGES[outcome], english[outcome])}
        </p>
      )}
    </form>
  );
}
