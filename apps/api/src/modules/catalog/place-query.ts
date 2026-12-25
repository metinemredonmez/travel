// İç dosya: /v1/places sorgu parametrelerinin ayrıştırılması (43-openapi listPlaces; INP-01, API-05).
// Değerler kapalı listeden; hatalı her alan ayrı ValidationError olarak döner.
import type { FieldError } from '../../platform/problem.js';
import { searchText } from '../../platform/search-text.js';

/** 43-openapi `Uuid`: UUIDv7, küçük harf. */
export const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const CATEGORIES = ['accommodation', 'activity', 'food', 'poi'] as const;
export const SORTS = ['name', '-verifiedAt'] as const;
const TAG_LIST = /^[a-z_]+(,[a-z_]+){0,7}$/;
const MAX_TAG_PARAM = 200;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export type Category = (typeof CATEGORIES)[number];
export type PlaceSort = (typeof SORTS)[number];

export interface PlaceListQuery {
  /** Tesis ya da ilçe adında geçen metin (G-64); boşlukları sadeleştirilmiş, en az 2 karakter. */
  q: string | null;
  regionId: string | null;
  category: Category | null;
  /** Tekilleştirilmiş ve sıralı: aynı filtre aynı imleç bağına gider. */
  tags: string[];
  sort: PlaceSort;
  cursor: string | null;
  limit: number;
}

function single(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function err(name: string, code: string, detail: string): FieldError {
  return { pointer: `#/query/${name}`, code, detail };
}

export function parseUuidParam(name: string, value: unknown, errors: FieldError[]): string | null {
  const v = single(value);
  if (v === undefined) return null;
  if (!UUID_V7.test(v)) {
    errors.push(err(name, 'format', 'Geçerli bir kimlik olmalıdır.'));
    return null;
  }
  return v;
}

/** `knownTags`: yayımlanmış etiket sözlüğü; sözlükte olmayan kod 422 (kapalı liste). */
export function parsePlaceListQuery(
  query: Record<string, unknown>,
  knownTags: ReadonlySet<string> | null,
): { query: PlaceListQuery; errors: FieldError[] } {
  const errors: FieldError[] = [];
  let q: string | null = null;
  if (query.q !== undefined) {
    const text = searchText(query.q);
    if (text.ok) q = text.value;
    else errors.push(err('q', text.code, text.detail));
  }
  const regionId = parseUuidParam('regionId', query.regionId, errors);

  let category: Category | null = null;
  const rawCategory = single(query.category);
  if (rawCategory !== undefined) {
    if ((CATEGORIES as readonly string[]).includes(rawCategory)) category = rawCategory as Category;
    else errors.push(err('category', 'enum', 'Kategori şunlardan biri olmalıdır: accommodation, activity, food, poi.'));
  }

  let tags: string[] = [];
  const rawTag = single(query.tag);
  if (rawTag !== undefined) {
    if (rawTag.length > MAX_TAG_PARAM) errors.push(err('tag', 'max_length', 'Etiket listesi en fazla 200 karakter olabilir.'));
    else if (!TAG_LIST.test(rawTag)) errors.push(err('tag', 'pattern', 'Etiketler virgülle ayrılmış en fazla 8 koddan oluşur.'));
    else {
      tags = [...new Set(rawTag.split(','))].sort();
      if (knownTags !== null && tags.some((t) => !knownTags.has(t))) {
        errors.push(err('tag', 'enum', 'Etiket sözlükte tanımlı değil.'));
      }
    }
  }

  let sort: PlaceSort = 'name';
  const rawSort = single(query.sort);
  if (rawSort !== undefined) {
    if ((SORTS as readonly string[]).includes(rawSort)) sort = rawSort as PlaceSort;
    else errors.push(err('sort', 'enum', 'Sıralama şunlardan biri olmalıdır: name, -verifiedAt.'));
  }

  let cursor: string | null = null;
  const rawCursor = single(query.cursor);
  if (rawCursor !== undefined) {
    if (rawCursor.length < 1) errors.push(err('cursor', 'min_length', 'İmleç boş olamaz.'));
    else if (rawCursor.length > 512) errors.push(err('cursor', 'max_length', 'İmleç en fazla 512 karakter olabilir.'));
    else cursor = rawCursor;
  }

  let limit = DEFAULT_LIMIT;
  const rawLimit = single(query.limit);
  if (rawLimit !== undefined) {
    if (!/^[0-9]{1,4}$/.test(rawLimit)) errors.push(err('limit', 'type', 'Sayfa boyutu tam sayı olmalıdır.'));
    else {
      limit = Number(rawLimit);
      if (limit < 1) errors.push(err('limit', 'min', 'Sayfa boyutu en az 1 olabilir.'));
      else if (limit > MAX_LIMIT) errors.push(err('limit', 'max', 'Sayfa boyutu en fazla 100 olabilir.'));
    }
  }

  return { query: { q, regionId, category, tags, sort, cursor, limit }, errors };
}

/** İmlecin bağlı olduğu sorgu: filtreler ve sıralama (`limit` hariç; sayfa boyutu değişebilir). */
export function cursorBinding(q: PlaceListQuery): string {
  return JSON.stringify([q.q, q.regionId, q.category, q.tags, q.sort]);
}

export const INVALID_CURSOR: FieldError = err(
  'cursor',
  'invariant',
  'İmleç geçersiz ya da başka bir sorguya ait; ilk sayfadan başlayın.',
);
