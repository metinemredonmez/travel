'use client';
// Tesis süzgeci (O-04): boş alan adrese yazılmaz, etiket sayısı seçerken sınırlanır. Betik çalışmazsa düz GET formudur.
import type { Tag } from '@travel/contract';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { CATEGORY_LABELS, type Category, filterHref, MAX_TAGS, type PlacesQuery, SORT_LABELS, TAG_GROUPS } from '../../../lib/places';

export function PlaceFilters({ regions, tags, selected, map }: {
  regions: { id: string; name: string }[];
  tags: { code: string; label: string; group: Tag['group'] }[];
  selected: PlacesQuery['selected'];
  /** Harita açıkken süzünce harita açık kalır. */
  map: boolean;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<string[]>(selected.tags);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fields: [string, string][] = [];
    for (const [name, value] of new FormData(e.currentTarget)) if (typeof value === 'string') fields.push([name, value]);
    router.push(filterHref(fields));
  };
  return (
    <form method="get" action="/tesisler" className="st-card st-flat" onSubmit={submit}>
      {map ? <input type="hidden" name="gorunum" value="harita" /> : null}
      <div className="st-cols">
        <label className="st-field"><span className="st-label">Ad ya da ilçe</span>
          <input type="search" name="q" defaultValue={selected.q} minLength={2} maxLength={60} placeholder="ör. Sapanca" />
        </label>
        <label className="st-field"><span className="st-label">Bölge</span>
          <select name="regionId" defaultValue={selected.regionId}>
            <option value="">Tümü</option>
            {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>
        <label className="st-field"><span className="st-label">Tür</span>
          <select name="category" defaultValue={selected.category}>
            <option value="">Tümü</option>
            {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>
        <label className="st-field"><span className="st-label">Sıralama</span>
          <select name="sort" defaultValue={selected.sort}>
            <option value="">{SORT_LABELS.name}</option>
            <option value="-verifiedAt">{SORT_LABELS['-verifiedAt']}</option>
          </select>
        </label>
      </div>
      <details className="st-details" open={selected.tags.length > 0}>
        <summary>Özellikler ({chosen.length}/{MAX_TAGS})</summary>
        <div className="st-stack">
          {(Object.keys(TAG_GROUPS) as Tag['group'][]).map((g) => (
            <fieldset key={g} className="st-field">
              <legend className="st-label">{TAG_GROUPS[g]}</legend>
              <div className="st-chips">
                {tags.filter((t) => t.group === g).map((t) => (
                  <label key={t.code} className="st-chip">
                    <input type="checkbox" name="tag" value={t.code} checked={chosen.includes(t.code)} disabled={!chosen.includes(t.code) && chosen.length >= MAX_TAGS} onChange={() => setChosen((c) => (c.includes(t.code) ? c.filter((x) => x !== t.code) : [...c, t.code]))} />{t.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </details>
      <div className="st-row">
        <button type="submit" className="st-btn">Listele</button>
        <a className="st-link" href={map ? '/tesisler?gorunum=harita' : '/tesisler'}>Süzgeci temizle</a>
      </div>
    </form>
  );
}
