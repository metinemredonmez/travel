'use client';
// Bilgiler: işletme bugünkü değerleri görür, değiştirir ve gönderir. Karar bekleyen öneri varken form kapalıdır (BUS-02).
import type { Schemas } from '@travel/contract';
import { type FormEvent, useMemo, useState } from 'react';
import { api } from '../../../../../lib/api';
import {
  changedFields, type Contact, CONTACT_HINTS, CONTACT_LABELS, FEE_LABELS, type Info, locationText, parseLocation, type Season,
} from '../../../../../lib/business-info';
import { inMap } from '../../../../../lib/map';
import { TAG_GROUPS } from '../../../../../lib/places';
import { moneyInput, parseMoney } from '../../../../../lib/trips';
import { Failure, fieldsOf, useAction } from '../../../../site/async';
import { Choice } from '../../../../site/fields';
import { SiteMap } from '../../../../site/map';
import { ChangeList, Compare, Withdraw } from '../change-list';
import { usePlace } from '../place-frame';

type Tag = Schemas['TagDictionary']['items'][number];
type Pet = NonNullable<Info['petPolicy']>;

export function InfoEditor({ tags }: { tags: Tag[] }) {
  const { place, changes } = usePlace();
  const labels = useMemo(() => Object.fromEntries(tags.map((t) => [t.code, t.label])), [tags]);
  const past = changes.filter((c) => c.kind === 'info' && c.id !== place.openInfo?.id);
  return (
    <>
      {place.openInfo === null ? <InfoForm key={JSON.stringify(place.info)} tags={tags} /> : (
        <section className="st-card" aria-labelledby="bekleyen">
          <h2 id="bekleyen">Önerin inceleniyor</h2>
          <p className="st-muted">Sonuçlanınca haber veririz. Yeni bir değişiklik için sonucu bekle ya da bunu geri çek.</p>
          <Compare change={place.openInfo} tags={labels} open />
          <Withdraw change={place.openInfo} />
        </section>
      )}
      {past.length === 0 ? null : (
        <section className="st-card" aria-labelledby="gecmis"><h2 id="gecmis">Önceki önerilerin</h2><ChangeList items={past} tags={labels} /></section>
      )}
    </>
  );
}

function InfoForm({ tags }: { tags: Tag[] }) {
  const { place, refresh } = usePlace();
  const { info } = place;
  const { busy, error, setError, run } = useAction(refresh);
  const [chosen, setChosen] = useState<string[]>(info.tags);
  const [seasons, setSeasons] = useState<Season[]>(info.seasons);
  const [contacts, setContacts] = useState<Contact[]>(info.contacts);
  const [pets, setPets] = useState<'yes' | 'no' | 'unknown'>(info.petPolicy?.allowed === true ? 'yes' : info.petPolicy?.allowed === false ? 'no' : 'unknown');
  const [spot, setSpot] = useState(locationText(info.location));
  const at = parseLocation(spot);

  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    if (at === null) return setError('Konumu “enlem, boylam” biçiminde yaz; ör. 40.6905, 30.2700.');
    const feeText = form('fee');
    const fee = pets === 'yes' && feeText !== '' ? parseMoney(feeText) : null;
    if (pets === 'yes' && feeText !== '' && fee === null) return setError('Evcil hayvan ücretini tutar olarak yaz; ör. 150.');
    const whole = (name: string): number | null => (form(name) === '' ? null : Number(form(name)));
    const petNote = form('petNotes') || null;
    const petPolicy: Pet | null = pets === 'unknown' && petNote === null ? null : {
      allowed: pets === 'yes' ? true : pets === 'no' ? false : null, notes: petNote,
      maxCount: pets === 'yes' ? whole('maxCount') : null, maxWeightKg: pets === 'yes' ? whole('maxWeightKg') : null,
      feeKurus: fee, feeBasis: fee === null ? null : (form('feeBasis') as Pet['feeBasis']),
    };
    const fields = changedFields(info, {
      name: form('name'), description: form('description').replace(/\r\n/g, '\n') || null, addressText: form('addressText') || null, location: at,
      capacityTotal: whole('capacityTotal'), tags: chosen, petPolicy, seasons, contacts: contacts.map((c) => ({ ...c, value: c.value.trim() })),
    });
    if (Object.keys(fields).length === 0) return setError('Bilgilerde bir değişiklik yok.');
    const note = form('note');
    if ((await run((key) => api.proposeChange(place.placeId, { fields, ...(note === '' ? {} : { note }) }, key))).ok) { await refresh(); window.scrollTo({ top: 0 }); }
  };

  return (
    <form className="st-stack" onSubmit={(e) => void send(e)}>
      <p className="st-note">Değişikliğin hemen yayına girmez: ekibimiz bakar, onaylanınca sayfanda görünür. Fiyat ve boş yer bilgisi burada tutulmaz; ziyaretçi seninle konuşur.</p>
      <section className="st-card" aria-labelledby="temel">
        <h2 id="temel">Temel bilgiler</h2>
        <div className="st-fields">
          <label className="st-field"><span className="st-label">Tesisin adı</span><input name="name" required minLength={2} maxLength={120} defaultValue={info.name} /></label>
          <label className="st-field"><span className="st-label">Toplam kişi kapasitesi</span><input name="capacityTotal" type="number" inputMode="numeric" min={0} max={10000} step={1} defaultValue={info.capacityTotal ?? ''} /></label>
          <label className="st-field st-full"><span className="st-label">Açıklama</span><textarea name="description" rows={5} maxLength={4000} defaultValue={info.description ?? ''} /></label>
        </div>
      </section>
      <section className="st-card" aria-labelledby="yer">
        <h2 id="yer">Yeri</h2>
        <div className="st-fields">
          <label className="st-field"><span className="st-label">Adres</span><input name="addressText" maxLength={200} defaultValue={info.addressText ?? ''} /></label>
          <label className="st-field"><span className="st-label">Konum (enlem, boylam)</span><input value={spot} inputMode="text" autoComplete="off" spellCheck={false} aria-describedby="konum" onChange={(e) => setSpot(e.target.value)} /></label>
          <p className="st-small st-muted st-full" id="konum">Telefonunun harita uygulamasında tesisin girişine uzun bas; çıkan iki sayıyı kopyala.</p>
        </div>
        {at !== null && inMap(at) ? <SiteMap label={`${info.name} haritada`} pins={[{ id: 'tesis', at, mark: '', label: info.name }]} /> : null}
      </section>
      <section className="st-card" aria-labelledby="iletisim">
        <h2 id="iletisim">İletişim</h2>
        <ul className="st-lines">
          {contacts.map((c, i) => (
            <li key={i} className="st-line">
              <label className="st-field"><span className="st-label">Tür</span>
                <select value={c.type} onChange={(e) => setContacts(swap(contacts, i, { ...c, type: e.target.value as Contact['type'] }))}>{(Object.keys(CONTACT_LABELS) as Contact['type'][]).map((t) => <option key={t} value={t}>{CONTACT_LABELS[t]}</option>)}</select>
              </label>
              <label className="st-field"><span className="st-label">Numara, adres ya da hesap</span><input required maxLength={300} value={c.value} placeholder={CONTACT_HINTS[c.type]} autoComplete="off" onChange={(e) => setContacts(swap(contacts, i, { ...c, value: e.target.value }))} /></label>
              <button type="button" className="st-link" aria-label={`${CONTACT_LABELS[c.type]} ${c.value}: sil`} onClick={() => setContacts(contacts.filter((_, n) => n !== i))}>Sil</button>
            </li>
          ))}
        </ul>
        {contacts.length < 10 ? <p><button type="button" className="st-btn st-quiet" onClick={() => setContacts([...contacts, { type: 'phone', value: '' }])}>İletişim ekle</button></p> : null}
      </section>
      <section className="st-card" aria-labelledby="donem">
        <h2 id="donem">Açık olduğu dönemler</h2>
        {seasons.length === 0 ? <p className="st-muted">Dönem yazılmamış.</p> : null}
        <ul className="st-lines">
          {seasons.map((s, i) => (
            <li key={i} className="st-line st-dates">
              <label className="st-field"><span className="st-label">Başlangıç</span><input type="date" required value={s.from} onChange={(e) => setSeasons(swap(seasons, i, { ...s, from: e.target.value }))} /></label>
              <label className="st-field"><span className="st-label">Bitiş</span><input type="date" required value={s.to} onChange={(e) => setSeasons(swap(seasons, i, { ...s, to: e.target.value }))} /></label>
              <label className="st-field"><span className="st-label">Durum</span>
                <select value={s.state} onChange={(e) => setSeasons(swap(seasons, i, { ...s, state: e.target.value as Season['state'] }))}><option value="open">Açık</option><option value="closed">Kapalı</option></select>
              </label>
              <label className="st-check"><input type="checkbox" checked={s.recurring} onChange={(e) => setSeasons(swap(seasons, i, { ...s, recurring: e.target.checked }))} />Her yıl</label>
              <button type="button" className="st-link" aria-label={`${i + 1}. dönem: sil`} onClick={() => setSeasons(seasons.filter((_, n) => n !== i))}>Sil</button>
            </li>
          ))}
        </ul>
        {seasons.length < 12 ? <p><button type="button" className="st-btn st-quiet" onClick={() => setSeasons([...seasons, { from: `${new Date().getFullYear()}-05-01`, to: `${new Date().getFullYear()}-10-31`, recurring: true, state: 'open' }])}>Dönem ekle</button></p> : null}
      </section>
      <section className="st-card" aria-labelledby="ozellik">
        <h2 id="ozellik">Özellikler</h2>
        <div className="st-stack">
          {(Object.keys(TAG_GROUPS) as Tag['group'][]).map((g) => (
            <fieldset key={g} className="st-field">
              <legend className="st-label">{TAG_GROUPS[g]}</legend>
              <div className="st-chips">
                {tags.filter((t) => t.group === g).map((t) => (
                  <label key={t.code} className="st-chip"><input type="checkbox" checked={chosen.includes(t.code)} onChange={() => setChosen((c) => (c.includes(t.code) ? c.filter((x) => x !== t.code) : [...c, t.code]))} />{t.label}</label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </section>
      <section className="st-card" aria-labelledby="hayvan">
        <h2 id="hayvan">Evcil hayvan</h2>
        <Choice name="pets" value={pets} onChange={setPets} options={[['yes', 'Kabul ediyoruz'], ['no', 'Kabul etmiyoruz'], ['unknown', 'Belirtmek istemiyorum']]} />
        <div className="st-fields">
          {pets === 'yes' ? (
            <>
              <label className="st-field"><span className="st-label">En çok kaç hayvan</span><input name="maxCount" type="number" inputMode="numeric" min={0} max={10} step={1} defaultValue={info.petPolicy?.maxCount ?? ''} /></label>
              <label className="st-field"><span className="st-label">En çok kaç kilo</span><input name="maxWeightKg" type="number" inputMode="numeric" min={1} max={100} step={1} defaultValue={info.petPolicy?.maxWeightKg ?? ''} /></label>
              <label className="st-field"><span className="st-label">Ek ücret (TL, varsa)</span><input name="fee" inputMode="decimal" maxLength={10} defaultValue={info.petPolicy?.feeKurus == null ? '' : moneyInput(info.petPolicy.feeKurus)} /></label>
              <label className="st-field"><span className="st-label">Ücretin birimi</span>
                <select name="feeBasis" defaultValue={info.petPolicy?.feeBasis ?? 'per_pet_night'}>{(Object.keys(FEE_LABELS) as (keyof typeof FEE_LABELS)[]).map((b) => <option key={b} value={b}>{FEE_LABELS[b]}</option>)}</select>
              </label>
            </>
          ) : null}
          <label className="st-field st-full"><span className="st-label">Not (isteğe bağlı)</span><input name="petNotes" maxLength={280} defaultValue={info.petPolicy?.notes ?? ''} /></label>
        </div>
      </section>
      <section className="st-card" aria-labelledby="gonder">
        <h2 id="gonder">Gönder</h2>
        <label className="st-field"><span className="st-label">Ekibimize not (isteğe bağlı)</span><textarea name="note" rows={2} maxLength={500} /></label>
        <Failure text={error} />
        <p><button type="submit" className="st-btn" disabled={busy}>Değişiklikleri gönder</button></p>
      </section>
    </form>
  );
}

const swap = <T,>(list: readonly T[], at: number, value: T): T[] => list.map((x, i) => (i === at ? value : x));
