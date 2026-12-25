'use client';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { problemText } from '../../../lib/problems';

export function WaitlistForm({ noticeVersion }: { noticeVersion: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ marketing: boolean } | null>(null);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => result.current?.focus(), [done]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (name: string): string => {
      const v = data.get(name);
      return typeof v === 'string' ? v.trim() : '';
    };
    const marketing = data.get('marketing') === 'on';
    setBusy(true);
    setError(null);
    const r = await api.joinWaitlist({
      email: text('email'),
      ...(text('city') ? { city: text('city') } : {}),
      marketingEmailConsent: marketing,
      privacyNoticeVersion: noticeVersion,
    });
    setBusy(false);
    if (r.ok) setDone({ marketing });
    else setError(problemText(r.problem, r.retryAfter));
  }

  if (done) {
    // Yanıt her adres için aynıdır: adresin listede ya da hesabı olup olmadığı söylenmez (ACC-03).
    return (
      <p ref={result} tabIndex={-1} className="st-note">
        İsteğini aldık. {done.marketing ? 'Kampanya e-postası için sana ayrıca bir onay bağlantısı gönderdik; onaylamazsan gönderim olmaz.' : 'Sıra gelince davet kodunu e-postayla göndereceğiz.'}
      </p>
    );
  }
  return (
    <form className="st-card" onSubmit={(e) => void submit(e)}>
      <div className="st-field">
        <label htmlFor="email">E-posta</label>
        <input id="email" name="email" type="email" inputMode="email" autoComplete="email" spellCheck={false} maxLength={254} placeholder="ad@ornek.com" required {...(error ? { 'aria-describedby': 'waitlist-error' } : {})} />
      </div>
      <div className="st-field">
        <label htmlFor="city">Şehir (isteğe bağlı)</label>
        <input id="city" name="city" autoComplete="address-level1" maxLength={60} />
      </div>
      <label className="st-check"><input type="checkbox" name="marketing" /> Kampanya ve yenilik e-postası almak istiyorum</label>
      {error ? <p role="alert" id="waitlist-error" className="st-error">{error}</p> : null}
      <button type="submit" className="st-btn" disabled={busy}>Listeye ekle</button>
      <p className="st-small st-muted">
        {/* [HUKUK-UZMAN] Metin taslaktır (G-60). */}
        Adresine yalnız tek bir davet gönderilir; davetten 12 ay sonra, davet edilmezsen 24 ay sonra silinir. <a href="/aydinlatma">Aydınlatma metni (taslak)</a>
      </p>
    </form>
  );
}
