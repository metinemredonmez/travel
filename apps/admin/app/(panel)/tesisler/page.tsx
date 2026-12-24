'use client';
// A-02 Tesisler ve A-03 Tesis ayrıntısı (ADM-01, ADM-02, ADM-03). Ayrıntının kalıcı adresi `#<tesis>/<sekme>/<kayıt>`,
// yeni tesis formu `#yeni`. Süzgeç burada durur: ayrıntıdan dönünce liste aynı kalır.
import { useState } from 'react';
import { PlaceCreate } from '@/components/catalog/place-create';
import { PlaceDetail } from '@/components/catalog/place-detail';
import { NO_FILTERS, PlaceList } from '@/components/catalog/place-list';
import { Loading } from '@/components/catalog/ui';
import { isId } from '@/lib/catalog';
import { useHash } from '@/lib/use-hash';

export default function PlacesPage() {
  const [hash, go, ready] = useHash();
  const [filters, setFilters] = useState(NO_FILTERS);
  if (!ready) return <Loading />;
  if (hash[0] === 'yeni') return <PlaceCreate onDone={(id) => go(id ?? '')} />;
  if (isId(hash[0])) return <PlaceDetail key={hash[0]} id={hash[0]} tab={hash[1]} item={hash[2]} go={go} />;
  return <PlaceList filters={filters} setFilters={setFilters} open={(id) => go(id)} />;
}
