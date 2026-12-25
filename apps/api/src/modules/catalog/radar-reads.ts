// Radar'ın katalog okuma arayüzü (40 §4.2: radar → catalog yalnız yayınlanmış okuma). Yalnız yayın görünümleri;
// taslak, gizli bölge, belgesi geçersiz konaklama ve kullanımdan kalkmış etiket görünmez (AZ-02: veri katmanında
// ikinci bariyer). Kart biçimi tesis listesiyle aynı kuraldan üretilir (place-view `toCard`).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { type Expression, type SqlBool, sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import type { PublishedHoliday } from '../../platform/holidays.js';
import { DATABASE } from '../../platform/tokens.js';
import { PublicPhotos } from '../media/index.js';
import { type NatureAlert, sortNatureAlerts, toNatureAlert } from './nature-alerts.js';
import { PlaceRepository } from './place.repository.js';
import { type PlaceRow, toCard } from './place-view.js';

export interface PublishedRegion {
  id: string;
  name: string;
}

export type RadarCategory = 'accommodation' | 'activity' | 'food' | 'poi';

/** Aday ya da yakın tesis satırı. Konum yalnız eşleştirme ve süre içindir; yanıta kart biçimiyle girer. */
export interface RadarPlace {
  id: string;
  regionId: string;
  districtId: string;
  category: RadarCategory;
  subtype: string;
  name: string;
  lat: number;
  lon: number;
  /** Hava hücresi (0,1°; catalog.v_published_place_cell ile aynı kural). */
  weatherCell: { latE1: number; lonE1: number };
  /** Çıkış noktasına kuş uçuşu (m); bölge sorgusunda null. */
  crowM: number | null;
  pet: {
    allowed: boolean | null;
    maxCount: number | null;
    maxWeightKg: number | null;
    feeKurus: number | null;
    feeBasis: 'per_pet_night' | 'per_pet_stay' | 'per_stay' | null;
    observedAt: Date | null;
  };
  licenseVerifiedAt: Date | null;
}

export interface RadarUnit {
  id: string;
  name: string;
  unitType: string;
  capacityAdults: number;
  capacityChildren: number;
  count: number;
  tags: string[];
}

export interface RadarExperience {
  id: string;
  name: string;
  durationMin: number | null;
}

export interface RadarPrice {
  subjectType: 'unit' | 'experience' | 'place';
  unitId: string | null;
  experienceId: string | null;
  /** 90 günü geçen gözlemde null (görünüm tutarı vermez). */
  amountKurus: number | null;
  basis: 'per_unit_night' | 'per_person' | 'per_person_night' | 'per_group';
  dayType: 'weekday' | 'weekend' | 'holiday' | 'any';
  validFrom: string;
  validTo: string;
  minNights: number | null;
  observedAt: Date;
  source: 'phone' | 'website' | 'onsite' | 'partner';
  ageDays: number;
}

export interface RadarSeason {
  subjectType: 'place' | 'unit' | 'experience';
  unitId: string | null;
  startsOn: string;
  endsOn: string;
  recurring: boolean;
  state: 'open' | 'closed';
  observedAt: Date;
}

export interface RadarPlaceDetails {
  card: Schemas['PlaceCard'];
  /** "Var" olarak doğrulanmış tesis etiketleri. */
  tags: Set<string>;
  /** "Yok" olarak doğrulanmış tesis etiketleri; ikisinde de olmayan etiket bilinmiyor. */
  falseTags: Set<string>;
  units: RadarUnit[];
  experiences: RadarExperience[];
  prices: RadarPrice[];
  seasons: RadarSeason[];
  /** En yeni doğrulanmış iletişim kanalı (Ek A.6: 180 gün). */
  contactVerifiedAt: Date | null;
}

/** Tek sorgudaki en çok satır (RES-01: pilotta aday sayısı onlarca–birkaç yüz; 40 §10). */
export const MAX_RADAR_PLACES = 500;

const PLACE_COLUMNS = [
  'p.id',
  'p.region_id',
  'd.district_id',
  'p.category',
  'p.subtype',
  'p.name',
  'p.description',
  'p.lat',
  'p.lon',
  'p.district_name',
  'p.pet_allowed',
  'p.pet_max_count',
  'p.pet_max_weight_kg',
  'p.pet_fee_kurus',
  'p.pet_fee_basis',
  'p.pet_notes',
  'p.pet_policy_observed_at',
  'p.capacity_total',
  'p.license_type',
  'p.license_number',
  'p.license_verified_at',
] as const;

type PlaceSelect = PlaceRow & { district_id: string; pet_fee_basis: string | null; crow_m: number | null };

function kurus(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Geçersiz kuruş değeri');
  return n;
}

@Injectable()
export class CatalogRadarReads {
  /** Kart üretimi için satırın kendisi tutulur (yalnız bu süreç içinde). */
  private readonly rows = new WeakMap<RadarPlace, PlaceSelect>();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly places: PlaceRepository,
    private readonly publicPhotos: PublicPhotos,
  ) {}

  /** Etkin tatillerin tümü (yılda ~10 satır), başlangıca göre. */
  async holidays(): Promise<PublishedHoliday[]> {
    const rows = await this.db
      .selectFrom('catalog.v_holiday')
      .select(['id', 'name_tr', 'starts_on', 'ends_on', 'eve_half_day'])
      .orderBy('starts_on')
      .orderBy('id')
      .execute();
    return rows.map((r) => ({ id: r.id, nameTr: r.name_tr, startsOn: r.starts_on, endsOn: r.ends_on, eveHalfDay: r.eve_half_day }));
  }

  /** Verilen kimliklerden yayımlanmış (etkin) bölgeler; girdi sırası korunmaz, ada göre sıralı. */
  async publishedRegions(ids: readonly string[]): Promise<PublishedRegion[]> {
    if (ids.length === 0) return [];
    return this.db
      .selectFrom('catalog.v_published_region')
      .select(['id', 'name'])
      .where('id', 'in', [...ids])
      .orderBy('name')
      .orderBy('id')
      .execute();
  }

  /** Bütün yayımlanmış bölgeler ve merkezleri (kapsama mesajı; PRD §4.7). */
  allRegions(): Promise<(PublishedRegion & { lat: number; lon: number })[]> {
    return this.db.selectFrom('catalog.v_published_region').select(['id', 'name', 'lat', 'lon']).orderBy('name').orderBy('id').execute();
  }

  /** Verilen tesislerden hâlâ yayında olanlar (kayıtlı planın "artık listelenmiyor" uyarısı). */
  async publishedPlaceIds(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await this.db.selectFrom('catalog.v_published_place').select('id').where('id', 'in', [...ids]).execute();
    return new Set(rows.map((r) => r.id));
  }

  /** Verilen deneyimlerden hâlâ yayında olanlar → tesisleri (GRP-10 program öğesi bağlantısı). */
  async publishedExperiencePlaces(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.selectFrom('catalog.v_published_experience').select(['id', 'place_id']).where('id', 'in', [...ids]).execute();
    return new Map(rows.map((r) => [r.id, r.place_id]));
  }

  /** Yayındaki his etiketi sözlüğünün kodları (PRD Ek A.5). */
  async publishedTagCodes(): Promise<Set<string>> {
    const rows = await this.db.selectFrom('catalog.v_published_tag').select('code').execute();
    return new Set(rows.map((r) => r.code));
  }

  /**
   * Yayındaki tesisleri ilgilendiren, süresi geçmemiş doğa uyarıları (WX-02), önem sırasıyla. Aralık verilirse yalnız o günlerle
   * çakışanlar. Uyarısı olmayan tesis haritada yoktur.
   */
  async natureAlerts(placeIds: readonly string[], range?: { from: string; to: string }): Promise<Map<string, NatureAlert[]>> {
    const out = new Map<string, NatureAlert[]>();
    if (placeIds.length === 0) return out;
    let q = this.db.selectFrom('catalog.v_place_nature_alert').selectAll().where('place_id', 'in', [...placeIds]);
    if (range) q = q.where('starts_on', '<=', range.to).where('ends_on', '>=', range.from);
    for (const r of await q.execute()) out.set(r.place_id, [...(out.get(r.place_id) ?? []), toNatureAlert(r)]);
    for (const [id, list] of out) out.set(id, sortNatureAlerts(list));
    return out;
  }

  /** Etiket kodu → görünen ad (plan nedenleri). */
  async tagLabels(): Promise<Map<string, string>> {
    const rows = await this.db.selectFrom('catalog.v_published_tag').select(['code', 'label_tr']).execute();
    return new Map(rows.map((r) => [r.code, r.label_tr]));
  }

  /**
   * Kaba coğrafi filtre (PRD §4.2 madde 2): çıkış hücresi merkezine kuş uçuşu ≤ `radiusM`. Yakından uzağa, eşitlikte
   * kimliğe göre (deterministik). Bölge verilirse yalnız o bölgeler.
   */
  async placesWithin(o: {
    lat: number;
    lon: number;
    radiusM: number;
    categories: RadarCategory[];
    regionIds: readonly string[];
    limit: number;
  }): Promise<RadarPlace[]> {
    if (o.categories.length === 0) return [];
    const origin = sql`ext.ST_SetSRID(ext.ST_MakePoint(${o.lon}::float8, ${o.lat}::float8), 4326)::ext.geography`;
    const point = sql`ext.ST_SetSRID(ext.ST_MakePoint(p.lon, p.lat), 4326)::ext.geography`;
    let q = this.db
      .selectFrom('catalog.v_published_place as p')
      .innerJoin('catalog.v_published_place_district as d', 'd.place_id', 'p.id')
      .select([...PLACE_COLUMNS, sql<number>`ext.ST_Distance(${point}, ${origin})`.as('crow_m')])
      .where('p.category', 'in', o.categories)
      .where(sql<SqlBool>`ext.ST_DWithin(${point}, ${origin}, ${o.radiusM}::float8)` as Expression<SqlBool>);
    if (o.regionIds.length > 0) q = q.where('p.region_id', 'in', [...o.regionIds]);
    const rows = await q.orderBy(sql`crow_m`).orderBy('p.id').limit(Math.min(o.limit, MAX_RADAR_PLACES)).execute();
    return rows.map((r) => this.toPlace(r as PlaceSelect));
  }

  /** Yayındaki tek tesis (oylama seçeneği; GRP-07 AC1). Yayında değilse ya da kategori uymuyorsa null. */
  async placeById(id: string, categories: RadarCategory[]): Promise<RadarPlace | null> {
    if (categories.length === 0) return null;
    const row = await this.db
      .selectFrom('catalog.v_published_place as p')
      .innerJoin('catalog.v_published_place_district as d', 'd.place_id', 'p.id')
      .select([...PLACE_COLUMNS, sql<number | null>`NULL::float8`.as('crow_m')])
      .where('p.id', '=', id)
      .where('p.category', 'in', categories)
      .executeTakeFirst();
    return row ? this.toPlace(row) : null;
  }

  /** Bölgelerdeki yayındaki tesisler (yakındaki aktivite ve yeme-içme; PRD §4.4). */
  async placesInRegions(regionIds: readonly string[], categories: RadarCategory[]): Promise<RadarPlace[]> {
    if (regionIds.length === 0 || categories.length === 0) return [];
    const rows = await this.db
      .selectFrom('catalog.v_published_place as p')
      .innerJoin('catalog.v_published_place_district as d', 'd.place_id', 'p.id')
      .select([...PLACE_COLUMNS, sql<number | null>`NULL::float8`.as('crow_m')])
      .where('p.region_id', 'in', [...regionIds])
      .where('p.category', 'in', categories)
      .orderBy('p.id')
      .limit(MAX_RADAR_PLACES)
      .execute();
    return rows.map((r) => this.toPlace(r as PlaceSelect));
  }

  /**
   * Tesislerin etiket, ünite, deneyim, fiyat, sezon ve iletişim bilgisi; kart dahil. Kart üretilemeyen tesis
   * (konaklamada belge alanı eksik; PLC-01 AC1) sonuçta yer almaz.
   */
  async details(places: RadarPlace[]): Promise<Map<string, RadarPlaceDetails>> {
    const out = new Map<string, RadarPlaceDetails>();
    if (places.length === 0) return out;
    const ids = places.map((p) => p.id);
    const [tagRows, falseRows, unitRows, experienceRows, priceRows, seasonRows, contactRows, covers] = await Promise.all([
      this.db
        .selectFrom('catalog.v_published_place_tag')
        .select(['place_id', 'tag_code'])
        .where('place_id', 'in', ids)
        .orderBy('sort_order')
        .execute(),
      this.db.selectFrom('catalog.v_published_place_tag_false').select(['place_id', 'tag_code']).where('place_id', 'in', ids).execute(),
      this.db
        .selectFrom('catalog.v_published_unit')
        .select(['id', 'place_id', 'name', 'unit_type', 'capacity_adults', 'capacity_children', 'count'])
        .where('place_id', 'in', ids)
        .orderBy('id')
        .execute(),
      this.db
        .selectFrom('catalog.v_published_experience')
        .select(['id', 'place_id', 'name', 'duration_min'])
        .where('place_id', 'in', ids)
        .orderBy('name')
        .orderBy('id')
        .execute(),
      this.db
        .selectFrom('catalog.v_current_price')
        .select([
          'place_id',
          'subject_type',
          'unit_id',
          'experience_id',
          'amount_kurus',
          'basis',
          'day_type',
          'valid_from',
          'valid_to',
          'min_nights',
          'observed_at',
          'source',
          'age_days',
          'display_allowed',
        ])
        .where('place_id', 'in', ids)
        .orderBy('id')
        .execute(),
      this.db
        .selectFrom('catalog.v_published_season')
        .select(['place_id', 'subject_type', 'unit_id', 'starts_on', 'ends_on', 'recurring_yearly', 'state', 'observed_at'])
        .where('place_id', 'in', ids)
        .orderBy('starts_on')
        .orderBy('id')
        .execute(),
      this.db
        .selectFrom('catalog.v_published_contact')
        .select(['place_id', sql<Date | null>`max(verified_at)`.as('verified_at')])
        .where('place_id', 'in', ids)
        .groupBy('place_id')
        .execute(),
      this.publicPhotos.enabled ? this.places.photos(ids, true) : [],
    ]);
    const unitIds = unitRows.map((u) => u.id);
    const unitTagRows =
      unitIds.length === 0
        ? []
        : await this.db
            .selectFrom('catalog.v_published_unit_tag')
            .select(['unit_id', 'tag_code'])
            .where('unit_id', 'in', unitIds)
            .orderBy('sort_order')
            .execute();

    const group = <T extends { place_id: string }>(rows: T[]): Map<string, T[]> => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(r.place_id, [...(m.get(r.place_id) ?? []), r]);
      return m;
    };
    const tags = group(tagRows);
    const falseTags = group(falseRows);
    const units = group(unitRows);
    const experiences = group(experienceRows);
    const prices = group(priceRows);
    const seasons = group(seasonRows);
    const coverOf = new Map(covers.map((c) => [c.place_id, c]));
    const contacts = new Map(contactRows.map((c) => [c.place_id, c.verified_at]));
    const unitTags = new Map<string, string[]>();
    for (const t of unitTagRows) unitTags.set(t.unit_id, [...(unitTags.get(t.unit_id) ?? []), t.tag_code]);

    for (const place of places) {
      const row = this.rows.get(place);
      if (!row) throw new Error('radar tesis satırı bu okuyucudan değil');
      const placePrices = prices.get(place.id) ?? [];
      const tagCodes = (tags.get(place.id) ?? []).map((t) => t.tag_code);
      const card = toCard(row, tagCodes, placePrices, coverOf.get(place.id));
      if (card === null) continue;
      out.set(place.id, {
        card,
        tags: new Set(tagCodes),
        falseTags: new Set((falseTags.get(place.id) ?? []).map((t) => t.tag_code)),
        units: (units.get(place.id) ?? []).map((u) => ({
          id: u.id,
          name: u.name,
          unitType: u.unit_type,
          capacityAdults: u.capacity_adults,
          capacityChildren: u.capacity_children,
          count: u.count,
          tags: unitTags.get(u.id) ?? [],
        })),
        experiences: (experiences.get(place.id) ?? []).map((e) => ({ id: e.id, name: e.name, durationMin: e.duration_min })),
        prices: placePrices.map((p) => ({
          subjectType: p.subject_type as RadarPrice['subjectType'],
          unitId: p.unit_id,
          experienceId: p.experience_id,
          amountKurus: p.display_allowed ? kurus(p.amount_kurus) : null,
          basis: p.basis as RadarPrice['basis'],
          dayType: p.day_type as RadarPrice['dayType'],
          validFrom: p.valid_from,
          validTo: p.valid_to,
          minNights: p.min_nights,
          observedAt: p.observed_at,
          source: p.source as RadarPrice['source'],
          ageDays: p.age_days,
        })),
        seasons: (seasons.get(place.id) ?? []).map((s) => ({
          subjectType: s.subject_type as RadarSeason['subjectType'],
          unitId: s.unit_id,
          startsOn: s.starts_on,
          endsOn: s.ends_on,
          recurring: s.recurring_yearly,
          state: s.state as RadarSeason['state'],
          observedAt: s.observed_at,
        })),
        contactVerifiedAt: contacts.get(place.id) ?? null,
      });
    }
    return out;
  }

  private toPlace(r: PlaceSelect): RadarPlace {
    const place: RadarPlace = {
      id: r.id,
      regionId: r.region_id,
      districtId: r.district_id,
      category: r.category as RadarCategory,
      subtype: r.subtype,
      name: r.name,
      lat: r.lat,
      lon: r.lon,
      // PostgreSQL round(numeric) yarımı sıfırdan uzağa yuvarlar; Türkiye'de koordinatlar pozitif, Math.round aynı.
      weatherCell: { latE1: Math.round(r.lat * 10), lonE1: Math.round(r.lon * 10) },
      crowM: r.crow_m === null ? null : Number(r.crow_m),
      pet: {
        allowed: r.pet_allowed,
        maxCount: r.pet_max_count,
        maxWeightKg: r.pet_max_weight_kg,
        feeKurus: kurus(r.pet_fee_kurus),
        feeBasis: r.pet_fee_basis as RadarPlace['pet']['feeBasis'],
        observedAt: r.pet_policy_observed_at,
      },
      licenseVerifiedAt: r.license_verified_at,
    };
    this.rows.set(place, r);
    return place;
  }
}
