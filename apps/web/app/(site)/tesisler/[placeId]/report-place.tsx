'use client';
// "Bu bilgi yanlış" bildirimi (PLC-04; O-01). Anonim yazma yok: üye olmayan ziyaretçi önce giriş yapar.
import type { Schemas } from '@travel/contract';
import { type FormEvent, useRef, useState } from 'react';
import { api } from '../../../../lib/api';
import { loginHref } from '../../../../lib/next-path';
import { problemText } from '../../../../lib/problems';
import { useSession } from '../../../site/me';

type Reason = Schemas['ReportInput']['reason'];
const REASONS: Record<Reason, string> = {
  price: 'Fiyat yanlış', closed: 'Tesis kapalı', license: 'Belge bilgisi yanlış', contact: 'İletişim bilgisi yanlış', photo: 'Fotoğraf yanlış', other: 'Başka bir şey',
};

export function ReportPlace({ placeId }: { placeId: string }) {
  const { me } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // Yanıt gelmeden yeniden gönderilirse ikinci bildirim açılmaz (API-02).
  const key = useRef<string | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const description = form.get('description');
    setBusy(true);
    key.current ??= crypto.randomUUID();
    const r = await api.reportPlace(placeId, {
      reason: form.get('reason') as Reason,
      ...(typeof description === 'string' && description.trim() !== '' ? { description: description.trim() } : {}),
    }, key.current);
    setBusy(false);
    if (r.ok || r.status > 0) key.current = null;
    setSent(r.ok);
    setError(r.ok ? null : problemText(r.problem, r.retryAfter));
  };
  return (
    <details className="st-details">
      <summary>Bu bilgi yanlış mı?</summary>
      {sent ? <p role="status" className="st-note">Teşekkürler, bildirimin ekibe ulaştı. Kontrol edip düzelteceğiz.</p> : me.status === 'user' ? (
        <form className="st-stack st-narrow" onSubmit={(e) => void submit(e)}>
          <div className="st-field">
            <label htmlFor="neden">Yanlış olan ne?</label>
            <select id="neden" name="reason" required defaultValue="">
              <option value="" disabled>Seç</option>
              {(Object.keys(REASONS) as Reason[]).map((r) => <option key={r} value={r}>{REASONS[r]}</option>)}
            </select>
          </div>
          <div className="st-field">
            <label htmlFor="aciklama">Doğrusu ne? (isteğe bağlı)</label>
            <textarea id="aciklama" name="description" maxLength={1000} />
          </div>
          {error ? <p role="alert" className="st-error">{error}</p> : null}
          <p><button type="submit" className="st-btn" disabled={busy}>Bildir</button></p>
        </form>
      ) : <p>Bildirmek için <a href={loginHref(`/tesisler/${placeId}`)}>giriş yap</a>. Bildirimini kimseyle paylaşmayız.</p>}
    </details>
  );
}
