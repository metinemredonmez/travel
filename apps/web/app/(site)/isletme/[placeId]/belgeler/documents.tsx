'use client';
// Belgeler: kayıtlı işletme belgesinin durumu ve yenisini gönderme. Belgenin dosyası geri gösterilmez (FIL-04).
import { type FormEvent, useState } from 'react';
import { api } from '../../../../../lib/api';
import { DOCUMENT_TYPES, type DocumentType, fileProblem, IMAGE_TYPES } from '../../../../../lib/business';
import { LICENSE_STATES } from '../../../../../lib/business-info';
import { formatDate } from '../../../../../lib/places';
import { Failure, fieldsOf, useAction } from '../../../../site/async';
import { ChangeList } from '../change-list';
import { usePlace } from '../place-frame';

const MAX_PENDING = 6;

export function BusinessDocuments() {
  const { place, changes } = usePlace();
  const { license } = place;
  const sent = changes.filter((c) => c.kind === 'document');
  const facts: [string, string | null][] = license === null ? [] : [
    ['Numara', license.number], ['Durum', LICENSE_STATES[license.state]], ['Doğrulandı', license.verifiedAt === null ? null : formatDate(license.verifiedAt)],
    ['Geçerlilik', license.expiresAt === null ? null : formatDate(license.expiresAt)],
  ];
  return (
    <div className="st-duo">
      <section className="st-card" aria-labelledby="kayitli">
        <h2 id="kayitli">Kayıtlı işletme belgesi</h2>
        {license === null ? <p className="st-muted">Tesisin kayıtlı bir belgesi yok.</p> : <dl className="st-facts">{facts.flatMap(([k, v]) => (v ? [<div key={k}><dt>{k}</dt><dd>{v}</dd></div>] : []))}</dl>}
        <p className="st-small st-muted">Belgen yenilendiyse ya da bilgisi değiştiyse yenisini gönder; ekibimiz resmî kaynaktan doğrular.</p>
      </section>
      {place.role === 'editor' ? <p className="st-note">Belgeyi tesisin sahibi ya da yöneticisi gönderir.</p> : <AddDocument full={place.pending.document >= MAX_PENDING} />}
      {sent.length === 0 ? null : <section className="st-card st-full" aria-labelledby="gonderilen"><h2 id="gonderilen">Gönderdiğin belgeler</h2><ChangeList items={sent} /></section>}
    </div>
  );
}

function AddDocument({ full }: { full: boolean }) {
  const { place, refresh } = usePlace();
  const { busy, error, setError, run } = useAction(refresh);
  const [round, setRound] = useState(0);
  const add = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const file = new FormData(e.currentTarget).get('file');
    if (!(file instanceof File) || file.size === 0) return setError('Belgenin fotoğrafını seç.');
    const problem = fileProblem(file);
    if (problem !== null) return setError(problem);
    const type = fieldsOf(e.currentTarget)('type') as DocumentType;
    if ((await run(() => api.addPlaceDocument(place.placeId, type, file))).ok) { setRound((n) => n + 1); await refresh(); }
  };
  return (
    <form key={round} className="st-card" onSubmit={(e) => void add(e)} aria-labelledby="gonder">
      <h2 id="gonder">Belge gönder</h2>
      {full ? <p className="st-note">{MAX_PENDING} belgen incelemede. Yenisi için sonucu bekle ya da birini kaldır.</p> : (
        <>
          <p className="st-small st-muted">T.C. kimlik numarasını kapat. Belgeyi yalnız doğrulama ekibimiz görür. JPEG, PNG ya da WebP; en çok 10 MB.</p>
          <label className="st-field"><span className="st-label">Belgenin türü</span>
            <select name="type" disabled={busy}>{(Object.keys(DOCUMENT_TYPES) as DocumentType[]).map((t) => <option key={t} value={t}>{DOCUMENT_TYPES[t]}</option>)}</select>
          </label>
          <label className="st-field"><span className="st-label">Belgenin fotoğrafı</span><input name="file" type="file" required accept={IMAGE_TYPES.join(',')} disabled={busy} /></label>
          <Failure text={error} />
          {busy ? <p role="status" className="st-small st-muted">Yükleniyor…</p> : null}
          <p><button type="submit" className="st-btn" disabled={busy}>Belgeyi gönder</button></p>
        </>
      )}
    </form>
  );
}
