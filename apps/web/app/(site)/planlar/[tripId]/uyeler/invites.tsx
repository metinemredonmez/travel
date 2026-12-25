'use client';
// Davet bağlantıları (GRP-02): bağlantının tamamı yalnız oluşturulunca bir kez görünür; sonra yalnız kapatılabilir.
import { type FormEvent, useCallback, useState } from 'react';
import { api } from '../../../../../lib/api';
import { formatDate } from '../../../../../lib/places';
import { may } from '../../../../../lib/trips';
import { Confirm, Failure, fieldsOf, Pending, useAction, useLoad } from '../../../../site/async';
import { LinkBox } from '../../../../site/link-box';
import { useTrip } from '../trip-frame';

export function Invites() {
  const { trip, refresh } = useTrip();
  const list = useLoad(useCallback(() => api.invites(trip.id), [trip.id]));
  const { busy, error, run } = useAction();
  const [url, setUrl] = useState<string | null>(null);
  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    const uses = Number(form('uses'));
    const r = await run((key) => api.createInvite(trip.id, { expiresInDays: Number(form('days')), maxUses: uses > 0 ? uses : null }, key));
    if (!r.ok) return;
    setUrl(r.data.url);
    // İlk davet planı taslaktan çıkarır; durum yeniden okunur.
    await Promise.all([list.reload(), trip.status === 'draft' ? refresh() : undefined]);
  };
  const revoke = async (id: string) => {
    if ((await run(() => api.revokeInvite(trip.id, id))).ok) await list.reload();
  };
  const now = Date.now();
  return (
    <section className="st-card" aria-labelledby="davet">
      <h2 id="davet">Davet et</h2>
      {url ? (
        <div className="st-tight">
          <LinkBox url={url} text={`“${trip.title}” planına katıl:`} />
          <p className="st-small st-muted">Bağlantıyı alan herkes katılabilir. Şimdi kopyala; sonra yeniden gösteremeyiz.</p>
        </div>
      ) : null}
      {may(trip, 'createInvite') ? (
        <form className="st-tight" onSubmit={(e) => void create(e)}>
          <div className="st-cols">
            <label className="st-field"><span className="st-label">Ne kadar açık kalsın?</span>
              <select name="days" defaultValue="14"><option value="3">3 gün</option><option value="7">7 gün</option><option value="14">14 gün</option><option value="30">30 gün</option></select>
            </label>
            <label className="st-field"><span className="st-label">Kaç kişi kullanabilsin?</span>
              <input name="uses" type="number" inputMode="numeric" min={1} max={30} placeholder="Sınırsız" />
            </label>
          </div>
          <Failure text={error} />
          <p><button type="submit" className={url ? 'st-btn st-quiet' : 'st-btn'} disabled={busy}>{url ? 'Yeni bağlantı oluştur' : 'Davet bağlantısı oluştur'}</button></p>
        </form>
      ) : <p className="st-small st-muted">Bu plana artık yeni üye alınmıyor.</p>}
      <Pending of={list}>{({ items }) => items.length === 0 ? null : (
        <details className="st-details">
          <summary>Bağlantılar ({items.length})</summary>
          <ul className="st-list st-divided st-small">
            {items.map((i) => {
              const state = i.revokedAt ? 'Kapatıldı' : Date.parse(i.expiresAt) <= now ? 'Süresi doldu' : i.maxUses !== null && i.useCount >= i.maxUses ? 'Doldu' : null;
              return (
                <li key={i.id}>
                  <span>{formatDate(i.createdAt)} · {i.useCount}{i.maxUses === null ? '' : `/${i.maxUses}`} katılım · {state ?? `${formatDate(i.expiresAt)} tarihine kadar açık`}</span>
                  {state === null ? <div><Confirm label="Kapat" name={`${formatDate(i.createdAt)} bağlantısını kapat`} question="Bağlantı kapatılsın mı?" yes="Kapat" busy={busy} onYes={() => void revoke(i.id)} /></div> : null}
                </li>
              );
            })}
          </ul>
        </details>
      )}</Pending>
    </section>
  );
}
