'use client';
// Tesislerim ve başvurularım (docs/58 §6). İkisi de yoksa ilk adım gösterilir.
import Link from 'next/link';
import { useCallback } from 'react';
import { api } from '../../../lib/api';
import { type BusinessPlace, type Claim, CLAIM_STATUS, claimName, claimPlace, PLACE_ROLES, PLACE_STATUS } from '../../../lib/business';
import { formatDate } from '../../../lib/places';
import { Pending, useLoad } from '../../site/async';
import { Gate } from './gate';
import { Intro } from './steps';

export function BusinessHome() {
  return <Gate>{() => <Home />}</Gate>;
}

function Home() {
  const all = useLoad(useCallback(async () => {
    const [places, claims] = await Promise.all([api.businessPlaces(), api.claims()]);
    if (!places.ok) return places;
    return claims.ok ? { ...claims, data: { places: places.data.items, claims: claims.data.items } } : claims;
  }, []));
  return (
    <Pending of={all}>{({ places, claims }) => {
      // Onaylanan başvurunun tesisi zaten "Tesislerim"dedir; geri çekilen de yer tutmaz.
      const open = claims.filter((c) => c.status !== 'approved' && c.status !== 'withdrawn');
      return (
        <div className="st-stack">
          {places.length > 0 ? (
            <section className="st-stack" aria-labelledby="tesislerim">
              <h2 id="tesislerim">Tesislerim</h2>
              <ul className="st-grid">{places.map((p) => <PlaceRow key={p.placeId} place={p} />)}</ul>
            </section>
          ) : null}
          {open.length > 0 ? (
            <section className="st-stack" aria-labelledby="basvurularim">
              <h2 id="basvurularim">Başvurularım</h2>
              <ul className="st-grid">{open.map((c) => <ClaimRow key={c.id} claim={c} />)}</ul>
            </section>
          ) : null}
          {places.length === 0 && open.length === 0 ? (
            <Intro><Link className="st-btn" href="/isletme/basvuru">Başvuruya başla</Link></Intro>
          ) : <p><Link className="st-btn st-quiet" href="/isletme/basvuru">Başka bir tesis ekle</Link></p>}
        </div>
      );
    }}</Pending>
  );
}

function PlaceRow({ place }: { place: BusinessPlace }) {
  return (
    <li className="st-card">
      <h3>{place.status === 'published' ? <Link href={`/tesisler/${place.placeId}`}>{place.name}</Link> : place.name}</h3>
      <p className="st-muted st-small">{[place.districtName, place.provinceName].filter(Boolean).join(', ')}</p>
      <p className="st-row"><span className="st-tag">{PLACE_STATUS[place.status]}</span><span className="st-small st-muted">{PLACE_ROLES[place.role]}</span></p>
    </li>
  );
}

function ClaimRow({ claim }: { claim: Claim }) {
  return (
    <li className="st-card">
      <h3><Link href={`/isletme/basvuru/${claim.id}`}>{claimName(claim)}</Link></h3>
      <p className="st-muted st-small">{claimPlace(claim)}</p>
      <p className="st-row"><span className="st-tag">{CLAIM_STATUS[claim.status]}</span><span className="st-small st-muted">{formatDate(claim.submittedAt ?? claim.createdAt)}</span></p>
    </li>
  );
}
