'use client';
// Çıkış noktası (RAD-02): ilçe araması, yaklaşık konum ya da kayıtlı nokta. Konum yalnız düğmeye basınca istenir ve
// yaklaşık gönderilir (İL-10).
import type { Schemas } from '@travel/contract';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { problemText } from '../../../lib/problems';
import { type Origin, roughly } from '../../../lib/radar';
import { useSession } from '../../site/me';

/** `plain`: hesap sayfasında yeni kayıt için; kayıtlı yerler ve burada kaydetme gösterilmez. */
export function OriginField({ value, onChange, error, plain = false }: { value: Origin | null; onChange: (o: Origin | null) => void; error: string | null; plain?: boolean }) {
  const id = useId();
  const { me } = useSession();
  const [text, setText] = useState('');
  const [items, setItems] = useState<Schemas['District'][] | null>(null);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<Schemas['SavedOrigin'][]>([]);
  const [naming, setNaming] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (me.status !== 'user' || plain) return setSaved([]);
    void api.savedOrigins().then((r) => { if (r.ok) setSaved(r.data.items); });
  }, [me.status, plain]);

  useEffect(() => {
    const q = text.trim();
    const turn = ++latest.current;
    if (q.length < 2) return setItems(null);
    const timer = setTimeout(() => {
      void api.districts(q).then((r) => {
        if (turn !== latest.current) return;
        setActive(0);
        setItems(r.ok ? r.data.items : null);
        setNote(r.ok ? (r.data.items.length === 0 ? 'Bu ada uyan ilçe yok.' : null) : problemText(r.problem, r.retryAfter));
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [text]);

  const choose = (d: Schemas['District']) => {
    onChange({ kind: 'district', id: d.id, label: d.name });
    setText('');
    setItems(null);
    setNote(null);
  };
  const keys = (e: KeyboardEvent) => {
    if (items === null || items.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const d = items[active];
      if (d) choose(d);
    } else if (e.key === 'Escape') setItems(null);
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

  const open = items !== null && items.length > 0;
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
          <div className="st-combo">
            <input
              id={`${id}-q`}
              role="combobox"
              aria-label="İlçe ara"
              aria-expanded={open}
              aria-controls={open ? `${id}-list` : undefined}
              aria-autocomplete="list"
              aria-activedescendant={open ? `${id}-${active}` : undefined}
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              maxLength={60}
              placeholder="İlçe adı, ör. Kadıköy"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={keys}
            />
            {open ? (
              <ul className="st-options" id={`${id}-list`} role="listbox" aria-label="İlçeler">
                {items.map((d, i) => (
                  <li key={d.id} id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => choose(d)}>{d.name}, {d.province}</li>
                ))}
              </ul>
            ) : null}
          </div>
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
