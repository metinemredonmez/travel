'use client';
// Fotoğraflar: yayındakiler, gönderilenler ve yükleme. Gömülü bilgiler (konum dâhil) sunucuda silinir (FIL-02).
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { fileProblem, IMAGE_TYPES } from '../../../../../lib/business';
import { type Change, changeState, changeTitle } from '../../../../../lib/business-info';
import { formatMoment } from '../../../../../lib/trips';
import { Failure, fieldsOf, useAction } from '../../../../site/async';
import { Outcome, Withdraw } from '../change-list';
import { usePlace } from '../place-frame';

const MAX_PENDING = 20;

export function BusinessPhotos() {
  const { place, changes } = usePlace();
  // Yayına çıkan fotoğraf üstte zaten görünür.
  const sent = changes.filter((c) => c.kind === 'photo' && !c.live && c.status !== 'withdrawn');
  return (
    <div className="st-stack">
      <AddPhoto full={place.pending.photo >= MAX_PENDING} />
      {sent.length === 0 ? null : (
        <section className="st-card" aria-labelledby="gonderilen">
          <h2 id="gonderilen">Gönderdiklerin</h2>
          <ul className="st-shots">{sent.map((c) => <Sent key={c.id} change={c} />)}</ul>
        </section>
      )}
      <section className="st-card" aria-labelledby="yayinda">
        <h2 id="yayinda">Yayındakiler</h2>
        {place.photos.length === 0 ? <p className="st-muted">Yayında fotoğraf yok.</p> : (
          <ul className="st-shots">
            {place.photos.map((p) => (
              <li key={p.mediaId} className="st-tight">
                <img className="st-photo" src={p.url} alt={p.alt} width={640} height={427} loading="lazy" decoding="async" />
                <span className="st-small">{p.alt}{p.isCover ? <span className="st-muted"> · Kapak</span> : null}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="st-small st-muted">Yayındaki bir fotoğraf kaldırılsın istersen <a href="/iletisim">bize yaz</a>.</p>
      </section>
    </div>
  );
}

function Sent({ change }: { change: Change }) {
  const [broken, setBroken] = useState(false);
  const ready = change.file?.state === 'clean' && !broken;
  return (
    <li className="st-tight">
      {ready ? <img className="st-photo" src={`/v1/business/changes/${change.id}/photo`} alt={changeTitle(change)} width={640} height={427} loading="lazy" decoding="async" onError={() => setBroken(true)} />
        : <span className="st-photo st-nophoto">{change.file?.state === 'pending' || change.file?.state === 'uploading' ? 'Kontrol ediliyor…' : 'Önizleme yok'}</span>}
      <span className="st-small">{changeTitle(change)}</span>
      <span className="st-row"><span className="st-tag">{changeState(change).label}</span><span className="st-small st-muted">{formatMoment(change.createdAt)}</span></span>
      <Outcome change={change} />
      <Withdraw change={change} />
    </li>
  );
}

function AddPhoto({ full }: { full: boolean }) {
  const { place, refresh } = usePlace();
  const { busy, error, setError, run } = useAction(refresh);
  const [round, setRound] = useState(0);
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get('file');
    if (!(file instanceof File) || file.size === 0) return setError('Fotoğrafı seç.');
    const problem = fileProblem(file);
    if (problem !== null) return setError(problem);
    const alt = fieldsOf(e.currentTarget)('alt');
    if ((await run(() => api.addBusinessPhoto(place.placeId, alt, file))).ok) { setRound((n) => n + 1); await refresh(); }
  };
  return (
    <form key={round} className="st-card" onSubmit={(e) => void add(e)} aria-labelledby="ekle">
      <h2 id="ekle">Fotoğraf ekle</h2>
      <p className="st-small st-muted">Yatay, aydınlık ve tesisin bugünkü hâlini gösteren fotoğraflar en iyisi. Tanınabilir kişiler, yazı ve logo olmasın. JPEG, PNG ya da WebP; en çok 10 MB. Fotoğrafın içindeki konum bilgisini sileriz.</p>
      {full ? <p className="st-note">{MAX_PENDING} fotoğrafın incelemede. Yenisi için sonucu bekle ya da birini kaldır.</p> : (
        <>
          <div className="st-fields">
            <label className="st-field"><span className="st-label">Fotoğraf</span><input name="file" type="file" required accept={IMAGE_TYPES.join(',')} disabled={busy} /></label>
            <label className="st-field"><span className="st-label">Fotoğrafta ne var?</span><input name="alt" required minLength={3} maxLength={200} placeholder="ör. Göle bakan teras" disabled={busy} /></label>
          </div>
          {/* [HUKUK-UZMAN] Beyan metni taslaktır (docs/57 §8). */}
          <label className="st-check"><input type="checkbox" required disabled={busy} />Fotoğrafın hakkı bize ait; birezerve’de yayımlanmasını kabul ediyoruz.</label>
          <Failure text={error} />
          {busy ? <p role="status" className="st-small st-muted">Yükleniyor…</p> : null}
          <p><button type="submit" className="st-btn" disabled={busy}>Fotoğrafı gönder</button></p>
        </>
      )}
    </form>
  );
}
