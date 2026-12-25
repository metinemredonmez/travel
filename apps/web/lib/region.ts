// Bölge sayfasının kısa bilgileri (U-41): yalnız yayındaki tesislerden sayılır; metin ya da fiyat uydurulmaz.
import { formatDate, formatRange, type PlaceCard, subtypeLabel } from './places.ts';

export interface RegionFacts { lines: { term: string; text: string }[]; summary: string }

const count = (n: number, one: string): string => `${n} ${one}`;

export function regionFacts(name: string, places: readonly PlaceCard[]): RegionFacts {
  const of = (c: PlaceCard['category']) => places.filter((p) => p.category === c);
  const stays = of('accommodation');
  const lines: RegionFacts['lines'] = [];
  if (stays.length > 0) {
    const kinds = [...new Set(stays.map((p) => subtypeLabel(p.subtype)?.toLocaleLowerCase('tr')).filter((x) => x !== undefined && x !== null))];
    lines.push({ term: 'Konaklama', text: `${count(stays.length, 'belgeli tesis')}${kinds.length > 0 ? `: ${kinds.slice(0, 4).join(', ')}` : ''}` });
    const cheapest = stays.filter((p) => p.priceRange).sort((a, b) => (a.priceRange?.minKurus ?? 0) - (b.priceRange?.minKurus ?? 0))[0];
    if (cheapest?.priceRange) lines.push({ term: 'En düşük gecelik fiyat', text: `${formatRange({ ...cheapest.priceRange, maxKurus: cheapest.priceRange.minKurus })}${cheapest.priceObservedAt ? ` (${formatDate(cheapest.priceObservedAt)} tarihinde alındı)` : ''}` });
    const pets = stays.filter((p) => p.tags.includes('pet_friendly')).length;
    if (pets > 0) lines.push({ term: 'Evcil hayvan', text: `${count(pets, 'konaklama tesisi')} kabul ediyor` });
  }
  if (of('activity').length > 0) lines.push({ term: 'Yapılacaklar', text: count(of('activity').length, 'aktivite') });
  if (of('food').length > 0) lines.push({ term: 'Yeme içme', text: count(of('food').length, 'yer') });
  if (of('poi').length > 0) lines.push({ term: 'Görülecek yer', text: count(of('poi').length, 'yer') });
  const parts = [stays.length > 0 ? count(stays.length, 'belgeli konaklama') : null, of('activity').length > 0 ? count(of('activity').length, 'aktivite') : null, of('food').length > 0 ? count(of('food').length, 'yeme içme yeri') : null].filter(Boolean);
  return { lines, summary: parts.length > 0 ? `${name} hafta sonu planı: ${parts.join(', ')}. Fiyatların tarihi ve kaynağı yanında yazar.` : `${name} için hafta sonu planı. Tesisler doğrulandıkça eklenir.` };
}

/** Bölgede gerçekten bulunan özellikler, çoktan aza. */
export function regionTags(places: readonly PlaceCard[], limit = 10): { code: string; n: number }[] {
  const seen = new Map<string, number>();
  for (const p of places) for (const t of p.tags) seen.set(t, (seen.get(t) ?? 0) + 1);
  return [...seen].map(([code, n]) => ({ code, n })).sort((a, b) => b.n - a.n || a.code.localeCompare(b.code)).slice(0, limit);
}
