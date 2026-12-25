'use client';
// Yeni başvuru: önce tesis (listeden ya da "listede yok"), sonra başvuranın bilgisi. Kaydedilince taslak açılır; belge ve
// gönderme taslağın sayfasındadır.
import type { Schemas } from '@travel/contract';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../../../../lib/api';
import { isPlaceId } from '../../../../lib/places';
import { Failure, fieldsOf, useAction } from '../../../site/async';
import { SearchBox } from '../../../site/search-box';
import { Gate } from '../gate';
import { Steps } from '../steps';
import { ClaimFields, NewPlaceFields, readFields, readNewPlace, useDistrict } from './claim-fields';

type Place = Pick<Schemas['PlaceCard'], 'id' | 'name' | 'district'>;

export function ClaimStart() {
  return <Gate>{() => <Start />}</Gate>;
}

function Start() {
  const router = useRouter();
  const asked = useSearchParams().get('tesis');
  const { busy, error, setError, run } = useAction();
  const [place, setPlace] = useState<Place | null>(null);
  const [isNew, setNew] = useState(false);
  const [district, setDistrict] = useDistrict();
  // Tesis sayfasından gelindiyse tesis seçili başlar.
  useEffect(() => {
    if (asked === null || !isPlaceId(asked)) return;
    void api.place(asked).then((r) => { if (r.ok) setPlace(r.data); });
  }, [asked]);

  const start = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = fieldsOf(e.currentTarget);
    if (isNew && district === null) return setError('İlçeyi seç.');
    const target = isNew ? { proposed: readNewPlace(form, district?.id ?? '') } : { placeId: place?.id ?? '' };
    const r = await run((key) => api.startClaim({ ...target, ...readFields(form) }, key));
    if (r.ok) router.push(`/isletme/basvuru/${r.data.id}`);
  };
  return (
    <div className="st-aside">
      <form className="st-stack" onSubmit={(e) => void start(e)}>
        <section className="st-card" aria-labelledby="hangi">
          <h2 id="hangi">Hangi tesis?</h2>
          {place !== null ? (
            <div className="st-row"><span className="st-chip st-on">{place.name}, {place.district}</span><button type="button" className="st-link" onClick={() => setPlace(null)}>Değiştir</button></div>
          ) : isNew ? (
            <>
              <NewPlaceFields district={district} onDistrict={setDistrict} />
              <p><button type="button" className="st-link" onClick={() => setNew(false)}>Listede ara</button></p>
            </>
          ) : (
            <>
              <SearchBox label="Tesis ara" list="Tesisler" placeholder="Tesisin adı" empty="Bu adla yayında bir tesis yok. Aşağıdan yeni ekleyebilirsin." search={api.places} view={(p) => `${p.name}, ${p.district}`} onChoose={setPlace} />
              <p><button type="button" className="st-link" onClick={() => setNew(true)}>Tesisim listede yok</button></p>
            </>
          )}
        </section>
        {place !== null || isNew ? (
          <section className="st-card" aria-labelledby="sen">
            <h2 id="sen">Seni ve işletmeni tanıyalım</h2>
            <ClaimFields />
            {/* [HUKUK-UZMAN] Aydınlatma metni taslaktır (G-60). */}
            <p className="st-small st-muted">Bu bilgileri yalnız tesisi yönetme yetkini doğrulamak için kullanırız; sitede yayımlanmaz. Ayrıntı: <Link href="/aydinlatma">aydınlatma metni</Link>.</p>
            <Failure text={error} />
            <p><button type="submit" className="st-btn" disabled={busy}>Kaydet ve belgeye geç</button></p>
          </section>
        ) : null}
      </form>
      <div className="st-side"><Steps at={0} /></div>
    </div>
  );
}
