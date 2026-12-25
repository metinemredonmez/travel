// İç dosya: katalog okuma sorguları. Yalnız yayın görünümlerinden okur (41 §4.1 katman 2; app_api temel
// tabloları göremez). Yayın kuralı sorgu katmanında ayrıca tekrarlanmaz: görünüm tek doğruluk kaynağıdır,
// veritabanı yetkisi de başka yolu kapatır (AZ-02).
import { Inject, Injectable } from '@nestjs/common';
import { type Expression, type SqlBool, sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { escapeLike } from '../../platform/search-text.js';
import { DATABASE } from '../../platform/tokens.js';
import type { PlaceListQuery } from './place-query.js';
import type { BookingPolicyRow, ContactRow, ExperienceRow, PhotoRow, PlaceRow, PriceRow, SeasonRow, UnitRow } from './place-view.js';

export interface RegionRow {
  id: string;
  slug: string;
  name: string;
  lat: number;
  lon: number;
}

export interface CardRow extends PlaceRow {
  /** `-verifiedAt` sıralamasının anahtarı: doğrulama anı (mikrosaniye, int8 metni); belgesizde -1. */
  sort_verified: string;
}

/** Sayfa anahtarı: `name` için [ad, kimlik], `-verifiedAt` için [mikrosaniye, kimlik]. */
export type Keyset = [string, string];

const PLACE_COLUMNS = [
  'p.id',
  'p.region_id',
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
  'p.pet_notes',
  'p.pet_policy_observed_at',
  'p.capacity_total',
  'p.license_type',
  'p.license_number',
  'p.license_verified_at',
] as const;

// Mikrosaniye hassasiyeti: JS Date milisaniyeye yuvarlar; imleç anahtarı metin olarak taşınır, kayma olmaz.
/** Ad araması Türkçe harf ve büyük/küçük harf ayırmaz; ilçe sözlüğündeki name_search ile aynı kural (0006). */
const folded = (value: Expression<string>) => sql<string>`translate(lower(translate(${value}, 'İIı', 'iii')), 'çğöşüâîû', 'cgosuaiu')`;

const VERIFIED_KEY = sql<string>`coalesce(floor(extract(epoch FROM p.license_verified_at) * 1000000)::bigint, -1)`;

@Injectable()
export class PlaceRepository {
  private readonly db: Db;

  constructor(@Inject(DATABASE) db: Db) {
    this.db = db;
  }

  regions(): Promise<RegionRow[]> {
    return this.db.selectFrom('catalog.v_published_region').select(['id', 'slug', 'name', 'lat', 'lon']).orderBy('name').orderBy('id').execute();
  }

  /** `limit + 1` satır döner; fazlası sonraki sayfanın varlığını gösterir. */
  cards(q: PlaceListQuery, after: Keyset | null, take: number): Promise<CardRow[]> {
    let query = this.db
      .selectFrom('catalog.v_published_place as p')
      .select([...PLACE_COLUMNS, VERIFIED_KEY.as('sort_verified')]);
    if (q.q !== null) {
      const pattern = folded(sql<string>`${escapeLike(q.q)}::text`);
      query = query.where(sql<SqlBool>`${folded(sql<string>`p.name || ' ' || p.district_name`)} LIKE '%' || ${pattern} || '%' ESCAPE '\\'`);
    }
    if (q.regionId !== null) query = query.where('p.region_id', '=', q.regionId);
    if (q.category !== null) query = query.where('p.category', '=', q.category);
    for (const tag of q.tags) {
      query = query.where((eb) =>
        eb.exists(
          eb
            .selectFrom('catalog.v_published_place_tag as t')
            .select('t.place_id')
            .whereRef('t.place_id', '=', 'p.id')
            .where('t.tag_code', '=', tag),
        ),
      );
    }
    if (q.sort === 'name') {
      if (after !== null) query = query.where(sql<SqlBool>`(p.name, p.id) > (${after[0]}, ${after[1]}::uuid)` as Expression<SqlBool>);
      query = query.orderBy('p.name').orderBy('p.id');
    } else {
      if (after !== null) {
        query = query.where(sql<SqlBool>`(${VERIFIED_KEY}, p.id) < (${after[0]}::bigint, ${after[1]}::uuid)` as Expression<SqlBool>);
      }
      query = query.orderBy(VERIFIED_KEY, 'desc').orderBy('p.id', 'desc');
    }
    return query.limit(take).execute();
  }

  findPlace(id: string): Promise<PlaceRow | undefined> {
    return this.db.selectFrom('catalog.v_published_place as p').select(PLACE_COLUMNS).where('p.id', '=', id).executeTakeFirst();
  }

  async bookingPolicy(placeId: string): Promise<BookingPolicyRow | null> {
    const row = await this.db
      .selectFrom('catalog.v_published_booking_policy')
      .select(['deposit_percent', 'deposit_due_days', 'free_cancellation_days'])
      .where('place_id', '=', placeId)
      .executeTakeFirst();
    return row ?? null;
  }

  /** Yayındaki etiketlerin "var / yok" değeri ve gözlem anı (AI-06; 0088). */
  async facts(placeId: string): Promise<Map<string, { value: boolean; observedAt: Date }>> {
    const rows = await this.db
      .selectFrom('catalog.v_published_place_fact')
      .select(['tag_code', 'value', 'observed_at'])
      .where('place_id', '=', placeId)
      .execute();
    return new Map(rows.map((r) => [r.tag_code, { value: r.value, observedAt: r.observed_at }]));
  }

  /** En yakın su ve uzaklığı; kayıtta yoksa null. */
  async water(placeId: string): Promise<{ body: string; distanceM: number | null } | null> {
    const row = await this.db
      .selectFrom('catalog.v_published_place')
      .select(['water_body', 'distance_to_water_m'])
      .where('id', '=', placeId)
      .executeTakeFirst();
    return row === undefined || row.water_body === null ? null : { body: row.water_body, distanceM: row.distance_to_water_m };
  }

  /** Gün, tesis ve konu sayacı; soru metni bu katmana hiç gelmez (LOG-02). */
  async recordQuestion(placeId: string, answered: string[], unanswered: string[]): Promise<void> {
    await sql`SELECT catalog.record_place_question(${placeId}::uuid, ${answered}::text[], ${unanswered}::text[])`.execute(this.db);
  }

  async placeTags(placeIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (placeIds.length === 0) return out;
    const rows = await this.db
      .selectFrom('catalog.v_published_place_tag')
      .select(['place_id', 'tag_code'])
      .where('place_id', 'in', placeIds)
      .orderBy('sort_order')
      .execute();
    for (const r of rows) out.set(r.place_id, [...(out.get(r.place_id) ?? []), r.tag_code]);
    return out;
  }

  async prices(placeIds: string[]): Promise<PriceRow[]> {
    if (placeIds.length === 0) return [];
    return this.db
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
        'observed_at',
        'source',
        'age_days',
        'display_allowed',
      ])
      .where('place_id', 'in', placeIds)
      .execute();
  }

  async units(placeId: string): Promise<{ row: UnitRow; tags: string[] }[]> {
    const units = await this.db
      .selectFrom('catalog.v_published_unit')
      .select(['id', 'name', 'unit_type', 'capacity_adults', 'capacity_children', 'count'])
      .where('place_id', '=', placeId)
      .orderBy('capacity_adults', 'desc')
      .orderBy('name')
      .orderBy('id')
      .execute();
    if (units.length === 0) return [];
    const tags = await this.db
      .selectFrom('catalog.v_published_unit_tag')
      .select(['unit_id', 'tag_code'])
      .where(
        'unit_id',
        'in',
        units.map((u) => u.id),
      )
      .orderBy('sort_order')
      .execute();
    return units.map((row) => ({ row, tags: tags.filter((t) => t.unit_id === row.id).map((t) => t.tag_code) }));
  }

  async experiences(placeId: string): Promise<{ row: ExperienceRow; tags: string[] }[]> {
    const experiences = await this.db
      .selectFrom('catalog.v_published_experience')
      .select(['id', 'name', 'duration_min', 'min_age'])
      .where('place_id', '=', placeId)
      .orderBy('name')
      .orderBy('id')
      .execute();
    if (experiences.length === 0) return [];
    const tags = await this.db
      .selectFrom('catalog.v_published_experience_tag')
      .select(['experience_id', 'tag_code'])
      .where(
        'experience_id',
        'in',
        experiences.map((e) => e.id),
      )
      .orderBy('sort_order')
      .execute();
    return experiences.map((row) => ({
      row,
      tags: tags.filter((t) => t.experience_id === row.id).map((t) => t.tag_code),
    }));
  }

  /** PLC-03: yalnız etkin kanallar ve yayındaki tesis (görünüm). Sıralama place-view'da. */
  contacts(placeId: string): Promise<ContactRow[]> {
    return this.db
      .selectFrom('catalog.v_published_contact')
      .select(['id', 'type', 'value', 'is_primary', 'display_order', 'verified_at'])
      .where('place_id', '=', placeId)
      .execute();
  }

  /** Tesislerin yayındaki fotoğrafları: kapak önde, sonra sıra. `coverOnly`: tesis başına yalnız ilki (kart). */
  async photos(placeIds: string[], coverOnly = false): Promise<PhotoRow[]> {
    if (placeIds.length === 0) return [];
    let query = this.db
      .selectFrom('catalog.v_published_media')
      .select(['place_id', 'media_id', 'width', 'height', 'alt_text', 'credit'])
      .where('place_id', 'in', placeIds);
    if (coverOnly) query = query.distinctOn('place_id');
    return query.orderBy('place_id').orderBy('is_cover', 'desc').orderBy('sort_order').orderBy('media_id').execute();
  }

  /** Yayındaki tek fotoğrafın depo anahtarı; yayında değilse undefined (kaldırılan fotoğraf aynı anda kapanır). */
  photoKey(mediaId: string): Promise<{ final_key: string } | undefined> {
    return this.db.selectFrom('catalog.v_published_media').select('final_key').where('media_id', '=', mediaId).executeTakeFirst();
  }

  seasons(placeId: string): Promise<SeasonRow[]> {
    return this.db
      .selectFrom('catalog.v_published_season')
      .select(['subject_type', 'starts_on', 'ends_on', 'recurring_yearly', 'state', 'observed_at'])
      .where('place_id', '=', placeId)
      .orderBy('starts_on')
      .orderBy('id')
      .execute();
  }
}
