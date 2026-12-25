// İç dosya: yayın görünümü satırlarından istemci şemalarına saf eşleme (PLC-01, PLC-02; 43-openapi).
// Veritabanı ve HTTP bilmez; birim testi bu kuralları doğrudan sınar.
import type { Schemas } from '@travel/contract';
import type { PlaceLinks } from './place-links.js';

type Category = Schemas['PlaceCard']['category'];
type TagCode = Schemas['PlaceCard']['tags'][number];

/** PLC-02 AC2: 45. günden itibaren "güncel olmayabilir"; 90. günde gizli (görünüm tutarı zaten NULL döner). */
export const PRICE_STALE_DAYS = 45;
/** Ek A.6: evcil hayvan politikası 180. gün uyarı; açıklık 90. gün uyarı. */
export const PET_POLICY_STALE_DAYS = 180;
export const OPENING_STALE_DAYS = 90;

const DAY_MS = 86_400_000;

/** PLC-01 AC1: belge türü etiketi. */
export const LICENSE_LABELS: Record<Schemas['LicensePublic']['licenseType'], string> = {
  tourism_operation: 'Turizm İşletmesi Belgesi',
  simple_accommodation: 'Basit Konaklama Belgesi',
  rental_residence_permit: 'Kiralık Konut İzin Belgesi',
  other: 'Diğer konaklama belgesi',
};

/** PLC-01 AC1 sabit ibaresi. */
export const LICENSE_STATEMENT = 'KTB kayıtlarından doğrulandı';

/** PLC-05 AC2 sabit beyanı (43-openapi PlaceDetail.disclaimer). Marka adı seçilene kadar "platform". */
export const DISCLAIMER =
  'Bu plan bir öneridir. Konaklama ve aktiviteler ayrı sağlayıcılarla ayrı sözleşmelerle rezerve edilir; platform rezervasyon ya da ödeme almaz.';

export const WARNING_TEXT = {
  price_stale: 'Fiyat güncel olmayabilir.',
  price_hidden: 'Fiyatı tesisten sor.',
  pet_policy_unverified: 'Köpek politikası doğrulanmadı.',
  opening_unverified: 'Açıklık doğrulanmadı; gitmeden önce tesise sor.',
} as const;

const DAY_TYPE_ORDER: Record<string, number> = { weekday: 0, weekend: 1, holiday: 2, any: 3 };

export interface PlaceRow {
  id: string;
  region_id: string;
  category: string;
  subtype: string;
  name: string;
  description: string | null;
  lat: number;
  lon: number;
  district_name: string;
  pet_allowed: boolean | null;
  pet_max_count: number | null;
  pet_max_weight_kg: number | null;
  pet_fee_kurus: string | null;
  pet_notes: string | null;
  pet_policy_observed_at: Date | null;
  capacity_total: number | null;
  license_type: string | null;
  license_number: string | null;
  license_verified_at: Date | null;
}

export interface PriceRow {
  place_id: string;
  subject_type: string;
  unit_id: string | null;
  experience_id: string | null;
  amount_kurus: string | null;
  basis: string;
  day_type: string;
  valid_from: string;
  valid_to: string;
  observed_at: Date;
  source: string;
  age_days: number;
  display_allowed: boolean;
}

export interface UnitRow {
  id: string;
  name: string;
  unit_type: string;
  capacity_adults: number;
  capacity_children: number;
  count: number;
}

export interface ExperienceRow {
  id: string;
  name: string;
  duration_min: number | null;
  min_age: number | null;
}

export interface SeasonRow {
  subject_type: string;
  starts_on: string;
  ends_on: string;
  recurring_yearly: boolean;
  state: string;
  observed_at: Date;
}

export interface ContactRow {
  id: string;
  type: string;
  value: string;
  is_primary: boolean;
  display_order: number;
  verified_at: Date | null;
}

export interface PhotoRow {
  place_id: string;
  media_id: string;
  width: number;
  height: number;
  alt_text: string;
  credit: string | null;
}

/** Fotoğraf adresi aynı origin'deki yoldur; depo anahtarı istemciye verilmez. */
export function toPhoto(row: PhotoRow): Schemas['MediaPublic'] {
  const path = `/v1/photos/${row.media_id}`;
  return { id: row.media_id, url: `${path}/large`, thumbUrl: `${path}/small`, width: row.width, height: row.height, alt: row.alt_text, credit: row.credit };
}

/** PLC-03 AC1 kanal etiketleri. E-posta kanalı herkese açık sayfada gösterilmez (AC1 listesi; veri en aza indirme). */
export const CONTACT_LABELS: Record<'whatsapp' | 'phone' | 'website' | 'instagram', string> = {
  whatsapp: 'WhatsApp',
  phone: 'Telefon',
  website: 'Web sitesi',
  instagram: 'Instagram',
};

const CONTACT_ORDER: Record<string, number> = { whatsapp: 0, phone: 1, website: 2, instagram: 3 };

/** E.164 → okunur biçim. Türkiye numarası `+90 5xx xxx xx xx`; diğerleri olduğu gibi. */
export function formatPhone(e164: string): string {
  const tr = /^\+90(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(e164);
  return tr ? `+90 ${tr[1]} ${tr[2]} ${tr[3]} ${tr[4]}` : e164;
}

/** Web adresinin gösterimi: şema ve sondaki eğik çizgi olmadan. */
function websiteDisplay(url: string): string {
  return url.replace(/^https:\/\//, '').replace(/\/$/, '');
}

/**
 * PLC-03 AC1. Telefon `tel:` ile açılır (dış tıklama sayılmaz). WhatsApp, web sitesi ve Instagram yalnız
 * kayıtlı bağlantının imzalı `/r/{token}` adresiyle açılır (AC3, EXT-01); bağlantısı yoksa (alan adı izinli
 * değil, kanalla uyuşmuyor) kanal düz metin olarak kalır, ham adres bağlantıya dönüştürülmez.
 */
export function toContacts(rows: ContactRow[], redirects: ReadonlyMap<string, string>): Schemas['ContactPublic'][] {
  return rows
    .filter((r): r is ContactRow & { type: keyof typeof CONTACT_LABELS } => r.type in CONTACT_LABELS)
    .sort(
      (a, b) =>
        a.display_order - b.display_order ||
        Number(b.is_primary) - Number(a.is_primary) ||
        (CONTACT_ORDER[a.type] ?? 9) - (CONTACT_ORDER[b.type] ?? 9) ||
        a.id.localeCompare(b.id),
    )
    .map((r) => {
      const base = { type: r.type, label: CONTACT_LABELS[r.type], verifiedAt: r.verified_at?.toISOString() ?? null };
      switch (r.type) {
        case 'phone':
          return { ...base, displayValue: formatPhone(r.value), redirectUrl: `tel:${r.value}` };
        case 'whatsapp':
          return { ...base, displayValue: formatPhone(r.value), redirectUrl: redirects.get(r.id) ?? null };
        case 'website':
          return { ...base, displayValue: websiteDisplay(r.value), redirectUrl: redirects.get(r.id) ?? null };
        case 'instagram':
          return { ...base, displayValue: `@${r.value}`, redirectUrl: redirects.get(r.id) ?? null };
      }
    });
}

export function freshness(row: Pick<PriceRow, 'age_days' | 'display_allowed'>): Schemas['PricePublic']['freshness'] {
  if (!row.display_allowed) return 'hidden';
  return row.age_days >= PRICE_STALE_DAYS ? 'stale' : 'fresh';
}

/** int8 metni → kuruş. Görünüm NULL döndürdüyse (90+ gün) tutar yoktur. */
function kurus(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Geçersiz kuruş değeri');
  return n;
}

/**
 * PLC-02. `perPersonCapacity` yalnız ünitenin gece fiyatında verilir: kişi başı tutar, ünite fiyatının yetişkin
 * kapasitesine bölünmesiyle türetilir (AC3) ve yukarı yuvarlanır (maliyet olduğundan düşük gösterilmez).
 */
export function toPrice(row: PriceRow, perPersonCapacity: number | null): Schemas['PricePublic'] {
  const state = freshness(row);
  const amount = state === 'hidden' ? null : kurus(row.amount_kurus);
  const derived =
    amount !== null && row.basis === 'per_unit_night' && perPersonCapacity !== null && perPersonCapacity > 0
      ? Math.ceil(amount / perPersonCapacity)
      : null;
  return {
    basis: row.basis as Schemas['PricePublic']['basis'],
    dayType: row.day_type as Schemas['PricePublic']['dayType'],
    amountKurus: amount,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    observedAt: row.observed_at.toISOString(),
    source: row.source as Schemas['PricePublic']['source'],
    freshness: state,
    perPersonDerived: derived,
  };
}

function sortPrices(rows: PriceRow[]): PriceRow[] {
  return [...rows].sort(
    (a, b) =>
      (DAY_TYPE_ORDER[a.day_type] ?? 9) - (DAY_TYPE_ORDER[b.day_type] ?? 9) ||
      b.observed_at.getTime() - a.observed_at.getTime(),
  );
}

/** Belge yalnız konaklamada; görünüm yalnız doğrulanmış ve süresi geçmemiş belgeyi birleştirir (İL-01). */
export function toLicense(place: PlaceRow): Schemas['LicensePublic'] | null {
  if (place.category !== 'accommodation') return null;
  if (place.license_type === null || place.license_number === null || place.license_verified_at === null) return null;
  const type = place.license_type as Schemas['LicensePublic']['licenseType'];
  return {
    licenseType: type,
    licenseTypeLabel: LICENSE_LABELS[type],
    licenseNumber: place.license_number,
    verifiedAt: place.license_verified_at.toISOString(),
    statement: LICENSE_STATEMENT,
  };
}

/** `allowed: null` = bilinmiyor (RAD-04 AC2). Konaklama dışında politika girilmemişse alan null. */
export function toPetPolicy(place: PlaceRow): Schemas['PetPolicy'] | null {
  if (place.category !== 'accommodation' && place.pet_allowed === null) return null;
  return {
    allowed: place.pet_allowed,
    maxCount: place.pet_max_count,
    maxWeightKg: place.pet_max_weight_kg,
    feeKurus: kurus(place.pet_fee_kurus),
    notes: place.pet_notes,
    verifiedAt: place.pet_policy_observed_at?.toISOString() ?? null,
  };
}

/**
 * Kart fiyat aralığı: konaklamada ünite gece fiyatları, aktivitede kişi başı fiyatlar; farklı bazlar tek
 * aralıkta karıştırılmaz. Gizli (90+ gün) gözlem aralığa girmez. Gözlem tarihi aralıktaki en eski gözlemdir:
 * eskimiş bir fiyat yeni bir tarihle örtülmez.
 */
export function cardPrice(
  category: string,
  prices: PriceRow[],
): { range: Schemas['MoneyRange'] | null; observedAt: string | null } {
  const basis = category === 'accommodation' ? 'per_unit_night' : category === 'activity' ? 'per_person' : null;
  const usable = prices.filter((p) => p.basis === basis && p.display_allowed && p.amount_kurus !== null);
  if (basis === null || usable.length === 0) return { range: null, observedAt: null };
  const amounts = usable.map((p) => kurus(p.amount_kurus) as number);
  const oldest = Math.min(...usable.map((p) => p.observed_at.getTime()));
  return {
    range: { minKurus: Math.min(...amounts), maxKurus: Math.max(...amounts), currency: 'TRY' },
    observedAt: new Date(oldest).toISOString(),
  };
}

/** PLC-01 AC1: konaklamada belge alanlarından biri yoksa kart üretilmez (null). */
export function toCard(place: PlaceRow, tags: string[], prices: PriceRow[], cover?: PhotoRow): Schemas['PlaceCard'] | null {
  const license = toLicense(place);
  if (place.category === 'accommodation' && license === null) return null;
  const price = cardPrice(place.category, prices);
  return {
    id: place.id,
    name: place.name,
    category: place.category as Category,
    subtype: place.subtype,
    regionId: place.region_id,
    district: place.district_name,
    location: { lat: place.lat, lon: place.lon },
    tags: tags as TagCode[],
    license,
    petPolicy: toPetPolicy(place),
    priceRange: price.range,
    priceObservedAt: price.observedAt,
    heroMedia: cover === undefined ? null : toPhoto(cover),
  };
}

export interface BookingPolicyRow {
  deposit_percent: number | null;
  deposit_due_days: number | null;
  free_cancellation_days: number | null;
}

export interface DetailParts {
  tags: string[];
  units: { row: UnitRow; tags: string[] }[];
  experiences: { row: ExperienceRow; tags: string[] }[];
  prices: PriceRow[];
  seasons: SeasonRow[];
  contacts: ContactRow[];
  links: PlaceLinks;
  bookingPolicy: BookingPolicyRow | null;
  /** Kapak önde. */
  photos: PhotoRow[];
}

function warning(code: keyof typeof WARNING_TEXT, severity: Schemas['Warning']['severity']): Schemas['Warning'] {
  return { code, severity, message: WARNING_TEXT[code] };
}

/** Ek A.6 tazelik uyarıları. Fiyat yaşı veritabanı saatinden, diğerleri `now`'dan hesaplanır. */
export function placeWarnings(place: PlaceRow, parts: DetailParts, now: Date): Schemas['Warning'][] {
  const out: Schemas['Warning'][] = [];
  const states = parts.prices.map(freshness);
  if (states.includes('stale')) out.push(warning('price_stale', 'warning'));
  if (states.includes('hidden')) out.push(warning('price_hidden', 'warning'));
  if (place.category === 'accommodation') {
    const observed = place.pet_policy_observed_at;
    const unknown = place.pet_allowed === null || observed === null;
    const old = observed !== null && now.getTime() - observed.getTime() >= PET_POLICY_STALE_DAYS * DAY_MS;
    if (unknown || old) out.push(warning('pet_policy_unverified', 'info'));
  }
  if (place.category !== 'poi') {
    const placeSeasons = parts.seasons.filter((s) => s.subject_type === 'place');
    const newest = Math.max(...placeSeasons.map((s) => s.observed_at.getTime()), Number.NEGATIVE_INFINITY);
    if (now.getTime() - newest >= OPENING_STALE_DAYS * DAY_MS) out.push(warning('opening_unverified', 'warning'));
  }
  return out;
}

export function toDetail(place: PlaceRow, parts: DetailParts, now: Date): Schemas['PlaceDetail'] | null {
  const card = toCard(place, parts.tags, parts.prices, parts.photos[0]);
  if (card === null) return null;
  const pricesOf = (pred: (p: PriceRow) => boolean) => sortPrices(parts.prices.filter(pred));
  return {
    ...card,
    description: place.description,
    capacityTotal: place.capacity_total,
    units: parts.units.map(({ row, tags }) => ({
      id: row.id,
      name: row.name,
      unitType: row.unit_type,
      capacityAdults: row.capacity_adults,
      capacityChildren: row.capacity_children,
      count: row.count,
      tags: tags as TagCode[],
      prices: pricesOf((p) => p.unit_id === row.id).map((p) => toPrice(p, row.capacity_adults)),
    })),
    experiences: parts.experiences.map(({ row, tags }) => ({
      id: row.id,
      name: row.name,
      durationMin: row.duration_min,
      minAge: row.min_age,
      tags: tags as TagCode[],
      prices: pricesOf((p) => p.experience_id === row.id).map((p) => toPrice(p, null)),
    })),
    // Yalnız tesis düzeyi açıklık; ünite/deneyim sezonu sözleşmede ayrı alan olarak yok.
    seasons: parts.seasons
      .filter((s) => s.subject_type === 'place')
      .map((s) => ({
        from: s.starts_on,
        to: s.ends_on,
        recurring: s.recurring_yearly,
        state: s.state as Schemas['SeasonPublic']['state'],
        observedAt: s.observed_at.toISOString(),
      })),
    contactChannels: toContacts(parts.contacts, parts.links.channelRedirects),
    outboundLinks: parts.links.links,
    media: parts.photos.map(toPhoto),
    bookingPolicy: parts.bookingPolicy && {
      depositPercent: parts.bookingPolicy.deposit_percent,
      depositDueDays: parts.bookingPolicy.deposit_due_days,
      freeCancellationDays: parts.bookingPolicy.free_cancellation_days,
    },
    warnings: placeWarnings(place, parts, now),
    disclaimer: DISCLAIMER,
  };
}
