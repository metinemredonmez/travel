'use client';
// Özet: sayfanın durumu, eksikler ve son öneriler.
import Link from 'next/link';
import { LICENSE_STATES, placeTodos } from '../../../../lib/business-info';
import { formatDate } from '../../../../lib/places';
import { ChangeList } from './change-list';
import { usePlace } from './place-frame';

const NOTES = {
  draft: 'Sayfan hazırlanıyor. Bilgilerini ve fotoğraflarını ekle; ekibimiz son denetimi yapınca yayına girer.',
  in_review: 'Sayfan son denetimde. Bitince yayına girer.',
  published: 'Sayfan yayında; ziyaretçiler görüyor.',
  suspended: 'Sayfan şu an yayında değil. Bilgi istersek buradan ve e-postayla haber veririz.',
} as const;

export function Overview() {
  const { place, changes } = usePlace();
  const base = `/isletme/${place.placeId}`;
  const todos = placeTodos(place, Date.now());
  const waiting = place.pending.info + place.pending.photo + place.pending.document;
  const facts: [string, string][] = [
    ['Yayındaki fotoğraf', String(place.photos.length)],
    ['İncelenen öneri', String(waiting)],
    ['İşletme belgesi', place.license === null ? 'Kayıtlı değil' : `${LICENSE_STATES[place.license.state]}${place.license.expiresAt === null ? '' : `, ${formatDate(place.license.expiresAt)} tarihine kadar`}`],
  ];
  return (
    <div className="st-duo">
      <section className="st-card" aria-labelledby="durum">
        <h2 id="durum">Sayfanın durumu</h2>
        <p>{NOTES[place.status]}</p>
        <dl className="st-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {place.status === 'published' ? <p><Link className="st-btn st-quiet" href={`/tesisler/${place.placeId}`}>Sayfanı gör</Link></p> : null}
      </section>
      <section className="st-card" aria-labelledby="eksikler">
        <h2 id="eksikler">Sırada ne var?</h2>
        {todos.length === 0 ? <p className="st-muted">Sayfan tamam. Bir şey değişince buradan güncelle.</p> : (
          <ul className="st-list st-divided">
            {todos.map((t) => (
              <li key={t.href} className="st-row st-between"><span className="st-grow">{t.text}</span><Link className="st-btn st-quiet" href={`${base}${t.href}`}>{t.label}</Link></li>
            ))}
          </ul>
        )}
      </section>
      <section className="st-card st-full" aria-labelledby="son">
        <h2 id="son">Son önerilerin</h2>
        {changes.length === 0 ? <p className="st-muted">Henüz bir öneri göndermedin. Gönderdiğin her değişikliği ekibimiz inceler, sonucu burada görürsün.</p> : <ChangeList items={changes.slice(0, 5)} />}
      </section>
    </div>
  );
}
