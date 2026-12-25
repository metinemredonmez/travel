'use client';
// Tesislerin haritası (U-06): işarete basınca tesisin kartı açılır. Kart sunucuda çizilir, burada yalnız seçilir.
import { type ReactNode, useMemo, useState } from 'react';
import type { LatLon } from '../../../lib/map';
import { type MapPin, SiteMap } from '../../site/map';

export function PlacesMap({ places, outside }: { places: { id: string; name: string; at: LatLon; body: ReactNode }[]; outside: number }) {
  const pins = useMemo<MapPin[]>(() => places.map((p) => ({ id: p.id, at: p.at, mark: '', label: p.name })), [places]);
  const [picked, setPicked] = useState<string | null>(null);
  const place = places.find((p) => p.id === picked);
  return (
    <section className="st-mapview" aria-label="Harita">
      <div className="st-tight">
        <SiteMap main label="Tesislerin haritası" pins={pins} selected={picked} onSelect={setPicked} />
        {outside > 0 ? <p className="st-small st-muted">{outside} tesis bu haritanın kapsadığı alanın dışında; listede görünür.</p> : null}
      </div>
      <article className="st-card" aria-live="polite">{place ? place.body : <p className="st-muted">Ayrıntısını görmek için haritadan bir yer seç.</p>}</article>
    </section>
  );
}
