'use client';
// Çıkış noktası (RAD-02): ilçe araması, yaklaşık konum ya da kayıtlı nokta. Konum yalnız düğmeye basınca istenir ve
// yaklaşık gönderilir (İL-10).
import type { Schemas } from '@travel/contract';
import { useEffect, useState } from 'react';
import { api } from '../../../lib/api';
import { problemText } from '../../../lib/problems';
import { type Origin, roughly } from '../../../lib/radar';
import { useSession } from '../../site/me';
import { SearchBox } from '../../site/search-box';

/** `plain`: hesap sayfasında yeni kayıt için; kayıtlı yerler ve burada kaydetme gösterilmez. */
export function OriginField({ value, onChange, error, plain = false }: { value: Origin | null; onChange: (o: Origin | null) => void; error: string | null; plain?: boolean }) {
  const { me } = useSession();
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<Schemas['SavedOrigin'][]>([]);
  const [naming, setNaming] = useState<string | null>(null);

  useEffect(() => {
    if (me.status !== 'user' || plain) return setSaved([]);
    void api.savedOrigins().then((r) => { if (r.ok) setSaved(r.data.items); });
  }, [me.status, plain]);

  const choose = (d: Schemas['District']) => {
    onChange({ kind: 'district', id: d.id, label: d.name });
    setNote(null);
  };
  const locate = () => {
    setNote('Konumun bekleniyor…');
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setNote(null);
        onChange({ kind: 'point', lat: roughly(p.coords.latitude), lon: roughly(p.coords.longitude), label: 'Bulunduğun yer' });
      },
      () => setNote('Konum alınamadı. İlçe adını yazarak seçebilirsin.'),
      { maximumAge: 600_000, timeout: 10_000 },
    );
  };
  const save = async (label: string) => {
    if (value === null || value.kind === 'saved' || label.trim() === '') return;
    const r = await api.saveOrigin({ label: label.trim(), origin: value.kind === 'district' ? { districtId: value.id } : { lat: value.lat, lon: value.lon } });
    if (!r.ok) return setNote(problemText(r.problem, r.retryAfter));
    setSaved((s) => [...s, r.data]);
    setNaming(null);
    onChange({ kind: 'saved', id: r.data.id, label: r.data.label });
  };

  return (
    <fieldset className="st-field" id="alan-origin" tabIndex={-1}>
      <legend className="st-label">{plain ? 'Yeni çıkış noktası' : 'Nereden?'}</legend>
      {value ? (
        <div className="st-row">
          <span className="st-chip st-on">{value.label}</span>
          <button type="button" className="st-link" onClick={() => onChange(null)}>Değiştir</button>
          {me.status === 'user' && !plain && value.kind !== 'saved' && naming === null ? (
            <button type="button" className="st-link" onClick={() => setNaming('Ev')}>Kaydet</button>
          ) : null}
        </div>
      ) : (
        <>
          <SearchBox label="İlçe ara" list="İlçeler" placeholder="İlçe adı, ör. Kadıköy" empty="Bu ada uyan ilçe yok." search={api.districts} view={(d) => `${d.name}, ${d.province}`} onChoose={choose} invalid={error !== null} />
          <div className="st-chips">
            {saved.map((o) => (
              <button key={o.id} type="button" className="st-chip" onClick={() => onChange({ kind: 'saved', id: o.id, label: o.label })}>{o.label}</button>
            ))}
            <button type="button" className="st-chip" onClick={locate}>Konumumu kullan</button>
          </div>
        </>
      )}
      {naming !== null && value !== null ? (
        <div className="st-row">
          <input className="st-grow" aria-label="Kayıt adı" maxLength={30} value={naming} onChange={(e) => setNaming(e.target.value)} />
          <button type="button" className="st-btn st-quiet" onClick={() => void save(naming)}>Kaydet</button>
          <button type="button" className="st-link" onClick={() => setNaming(null)}>Vazgeç</button>
        </div>
      ) : null}
      {note ? <p className="st-small st-muted" role="status">{note}</p> : null}
      {error ? <p className="st-error st-small">{error}</p> : null}
    </fieldset>
  );
}
