// Tesis sayfalarının saf yardımcıları: sorgu beyaz listesi, biçimlendirme ve etiketler (PLC-01, PLC-02).
// Sunucu ve test ortak kullanır; ağ ya da Next API'si içermez.
import type { Schemas } from '@travel/contract';

export type PlaceCard = Schemas['PlaceCard'];
export type PlaceDetail = Schemas['PlaceDetail'];
export type PricePublic = Schemas['PricePublic'];
export type PetPolicy = Schemas['PetPolicy'];
export type Region = Schemas['Region'];
export type Category = PlaceCard['category'];
type SearchParams = Record<string, string | string[] | undefined>;

/** 43-api `Uuid` deseni (UUIDv7). Yol parametresi API'ye gitmeden doğrulanır (INP-01). */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isPlaceId(value: string): boolean {
  return UUID_V7.test(value);
}

export const CATEGORY_LABELS: Record<Category, string> = {
  accommodation: 'Konaklama',
  activity: 'Aktivite',
  food: 'Yeme-içme',
  poi: 'Doğa noktası',
};

const SUBTYPE_LABELS: Record<string, string> = {
  bungalow: 'Bungalov',
  campsite: 'Kamp alanı',
  glamping: 'Glamping',
  hotel: 'Otel',
  guesthouse: 'Pansiyon',
  tiny_house: 'Tiny house',
  rental_residence: 'Kiralık konut',
  atv: 'ATV',
  horse_riding: 'Atlı tur',
  paragliding: 'Yamaç paraşütü',
  boat_tour: 'Tekne turu',
  watersports: 'Su sporları',
  guided_hike: 'Rehberli yürüyüş',
  restaurant: 'Restoran',
  cafe: 'Kafe',
  breakfast_house: 'Kahvaltı evi',
  viewpoint: 'Seyir noktası',
  waterfall: 'Şelale',
  beach: 'Plaj',
  trailhead: 'Patika başlangıcı',
  nature_park: 'Tabiat parkı',
};

const UNIT_TYPE_LABELS: Record<string, string> = {
  bungalow: 'Bungalov',
  tent_pitch: 'Çadır yeri',
  caravan_pitch: 'Karavan yeri',
  glamping_tent: 'Glamping çadırı',
  room: 'Oda',
  tiny_house: 'Tiny house',
  villa: 'Villa',
  other: 'Diğer',
};

export const DAY_TYPE_LABELS: Record<PricePublic['dayType'], string> = {
  weekday: 'Hafta içi',
  weekend: 'Hafta sonu',
  holiday: 'Bayram ve tatil',
  any: 'Her gün',
};

const BASIS_SUFFIX: Record<PricePublic['basis'], string> = {
  per_unit_night: 'gece',
  per_person: 'kişi',
  per_person_night: 'kişi başı gece',
  per_group: 'grup',
};

const SOURCE_LABELS: Record<PricePublic['source'], string> = {
  phone: 'tesisle telefonda',
  website: 'tesisin web sitesinde',
  onsite: 'tesiste yerinde',
  partner: 'partner sitesinde',
};

export const SORT_LABELS = { name: 'Ada göre', '-verifiedAt': 'En yeni doğrulanan' } as const;

/** Kod listede yoksa kodun kendisi gösterilir: yeni alt tür web'i bozmaz. */
export const subtypeLabel = (code: string | null | undefined): string | null => (code ? (SUBTYPE_LABELS[code] ?? code) : null);
export const unitTypeLabel = (code: string): string => UNIT_TYPE_LABELS[code] ?? code;

const MONEY = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
  trailingZeroDisplay: 'stripIfInteger',
});
const DATE = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeZone: 'Europe/Istanbul' });
const DATE_ONLY = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeZone: 'UTC' });

/** Kuruş → "₺3.333" ya da "₺3.333,50". Tutarlar API'de tam sayı kuruştur. */
export function formatKurus(kurus: number): string {
  return MONEY.format(kurus / 100);
}

/** Zaman damgası (ISO 8601) → İstanbul saatiyle "1 Aralık 2026". */
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

/** Takvim günü ("2026-08-01") → saat dilimi kaydırmadan "1 Ağustos 2026". */
export function formatDay(day: string): string {
  return DATE_ONLY.format(new Date(`${day}T00:00:00Z`));
}

export function priceSuffix(basis: PricePublic['basis']): string {
  return BASIS_SUFFIX[basis];
}

export function priceSource(source: PricePublic['source']): string {
  return SOURCE_LABELS[source];
}

/** Kartta fiyat aralığının birimi: konaklamada gece, aktivitede kişi (API aralığı bu bazlardan üretir). */
export function rangeSuffix(category: Category): string | null {
  if (category === 'accommodation') return 'gece';
  if (category === 'activity') return 'kişi';
  return null;
}

export function formatRange(range: NonNullable<PlaceCard['priceRange']>): string {
  return range.minKurus === range.maxKurus
    ? formatKurus(range.minKurus)
    : `${formatKurus(range.minKurus)} – ${formatKurus(range.maxKurus)}`;
}

/** Evcil hayvan politikası tek satır; bilinmiyorsa açıkça söylenir (PLC-01 AC2, Ek A.6). */
export function petSummary(policy: PetPolicy | null | undefined): string {
  if (!policy || policy.allowed === null) return 'Evcil hayvan politikası bilinmiyor; tesise sor.';
  if (!policy.allowed) return 'Evcil hayvan kabul edilmiyor.';
  const parts = ['Evcil hayvan kabul ediliyor'];
  if (policy.maxCount != null) parts.push(`en fazla ${policy.maxCount}`);
  if (policy.maxWeightKg != null) parts.push(`en fazla ${policy.maxWeightKg} kg`);
  if (policy.feeKurus != null) parts.push(policy.feeKurus === 0 ? 'ek ücret yok' : `ek ücret ${formatKurus(policy.feeKurus)}`);
  return `${parts.join(', ')}.`;
}

type Season = PlaceDetail['seasons'][number];

function inSeason(s: Season, day: string): boolean {
  if (!s.recurring) return s.from <= day && day <= s.to;
  if (Date.parse(s.to) - Date.parse(s.from) >= 364 * 86_400_000) return true;
  const [md, a, b] = [day, s.from, s.to].map((d) => d.slice(5)) as [string, string, string];
  return a <= b ? a <= md && md <= b : md >= a || md <= b;
}

/** Günlerin hepsinde açık mı; aramadaki açıklık kuralıyla aynı (O-02). Kayıt yetmiyorsa `null`: tahmin edilmez. */
export function openOn(seasons: readonly Season[], days: readonly string[]): boolean | null {
  let known = true;
  for (const day of days) {
    const states = seasons.filter((s) => inSeason(s, day)).map((s) => s.state);
    if (states.includes('closed')) return false;
    if (states.includes('open')) continue;
    // Açık dönemi yazılı tesis, o dönemin dışında kapalı sayılır.
    if (seasons.some((s) => s.state === 'open')) return false;
    known = false;
  }
  return known && days.length > 0 ? true : null;
}

/** Sıradaki (ya da süren) cumartesi ve pazar, İstanbul takvimiyle. */
export function weekendDays(now: number): [string, string] {
  const today = new Date(now + 3 * 3_600_000);
  const sunday = today.getUTCDay() === 0;
  const saturday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + (sunday ? -1 : 6 - today.getUTCDay()));
  return [new Date(saturday).toISOString().slice(0, 10), new Date(saturday + 86_400_000).toISOString().slice(0, 10)];
}

const LIST_PARAMS = ['q', 'regionId', 'category', 'sort', 'cursor'] as const;
export const MAX_TAGS = 8;
/** Haritada bir sayfada istenen yer (43-openapi `limit` üst sınırı). */
export const MAP_LIMIT = 100;

export interface PlacesQuery {
  /** API'ye gidecek sorgu (yalnız beyaz listedeki parametreler). */
  api: URLSearchParams;
  /** Seçili filtreler, forma geri doldurmak için. */
  selected: { q: string; regionId: string; category: string; sort: string; tags: string[] };
  /** Yinelenen parametre gibi API'ye hiç gönderilmeyecek bir hata. */
  invalid: boolean;
  /** Harita görünümü (`gorunum=harita`): tek sayfada daha çok yer istenir. */
  map: boolean;
}

/**
 * Sayfa adresindeki parametreleri API sorgusuna çevirir. Bilinmeyen parametreler (ör. paylaşım izleri)
 * düşürülür; boş değer "tümü" demektir. Etiket kutuları `tag=a&tag=b` gelir, API `tag=a,b` bekler.
 * Değerlerin geçerliliğine API karar verir (422); burada yalnız biçim birleştirilir.
 */
export function buildPlacesQuery(params: SearchParams): PlacesQuery {
  const api = new URLSearchParams();
  const selected = { q: '', regionId: '', category: '', sort: '', tags: [] as string[] };
  let invalid = false;
  for (const key of LIST_PARAMS) {
    const value = params[key];
    if (Array.isArray(value)) {
      invalid = true;
      continue;
    }
    if (value === undefined || value.trim() === '') continue;
    api.set(key, value);
    if (key !== 'cursor') selected[key] = value;
  }
  const rawTags = params.tag;
  const tags = (Array.isArray(rawTags) ? rawTags : rawTags ? [rawTags] : [])
    .flatMap((t) => t.split(','))
    .map((t) => t.trim())
    .filter((t) => t !== '');
  selected.tags = [...new Set(tags)].sort();
  if (selected.tags.length > 0) api.set('tag', selected.tags.join(','));
  const map = params.gorunum === 'harita';
  if (map) api.set('limit', String(MAP_LIMIT));
  return { api, selected, invalid, map };
}

/** Sayfa adresi: API sorgusunun süzgeçleri ve görünüm; sayfa boyu adrese yazılmaz. */
function pageHref(query: PlacesQuery, change: (p: URLSearchParams) => void): string {
  const next = new URLSearchParams(query.api);
  next.delete('cursor');
  next.delete('limit');
  if (query.map) next.set('gorunum', 'harita');
  change(next);
  const qs = next.toString();
  return qs === '' ? '/tesisler' : `/tesisler?${qs}`;
}

/** Aynı süzgeçle liste ya da harita. */
export const viewHref = (query: PlacesQuery, map: boolean): string => pageHref(query, (p) => { if (map) p.set('gorunum', 'harita'); else p.delete('gorunum'); });

/** Sonraki sayfanın adresi: aynı filtreler + API'nin verdiği imleç. */
export function nextPageHref(query: PlacesQuery, cursor: string): string {
  return pageHref(query, (p) => p.set('cursor', cursor));
}

export const TAG_GROUPS = {
  nature: 'Doğa', atmosphere: 'Ortam', accommodation: 'Konaklama', camping: 'Kamp', activity: 'Aktivite', access: 'Erişim',
} as const;

/** Süzgeç formundan adres: boş alan adrese yazılmaz, etiketler tek parametrede birleşir (O-04). */
export function filterHref(fields: Iterable<[string, string]>): string {
  const out = new URLSearchParams();
  const tags: string[] = [];
  for (const [name, value] of fields) {
    const v = value.trim();
    if (v === '') continue;
    if (name === 'tag') tags.push(v);
    else out.set(name, v);
  }
  if (tags.length > 0) out.set('tag', tags.slice(0, MAX_TAGS).join(','));
  const qs = out.toString();
  return qs === '' ? '/tesisler' : `/tesisler?${qs}`;
}
