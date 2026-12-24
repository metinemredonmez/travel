// Tesis taslağı (ADM-01, ADM-02; 0072): tek JSON belgesi. Bu dosya saf: girdi temizliği, yayın eksikleri ve fark.
// Belge biçimi `catalog.place_document` (yayındaki içerik) ile birebir aynıdır; ikisi karşılaştırılır.
//
// Metinler düz metindir (text.ts); tarihler UTC milisaniye ISO metnine, iletişim değerleri tek biçime indirilir (PRS-01).
import type { FieldError } from '../../../platform/problem.js';
import { normalizeEmail } from '../../../platform/email-address.js';
import { normalizePhone } from '../../../platform/phone.js';
import { normalizeText } from '../../../platform/text.js';

export type Category = 'accommodation' | 'activity' | 'food' | 'poi';
export type SourceKind = 'phone' | 'website' | 'onsite' | 'ktb_query' | 'owner_document';
export type ObservationSource = 'phone' | 'website' | 'onsite' | 'partner';
export type SubjectType = 'unit' | 'experience' | 'place';
export type ChannelType = 'whatsapp' | 'phone' | 'website' | 'instagram' | 'email';

export interface FieldSource {
  source: SourceKind;
  observedAt: string;
  note?: string;
}
export interface PetPolicy {
  allowed: boolean | null;
  maxCount: number | null;
  maxWeightKg: number | null;
  feeKurus: number | null;
  feeBasis: 'per_pet_night' | 'per_pet_stay' | 'per_stay' | null;
  notes: string | null;
}
export interface BookingPolicy {
  depositPercent: number | null;
  depositDueDays: number | null;
  freeCancellationDays: number | null;
}
export interface DraftUnit {
  id: string;
  name: string;
  unitType: string;
  capacityAdults: number;
  capacityChildren: number;
  count: number;
  source: FieldSource | null;
  tags: string[];
  version: number;
}
export interface DraftExperience {
  id: string;
  name: string;
  durationMin: number | null;
  minAge: number | null;
  source: FieldSource | null;
  tags: string[];
  version: number;
}
export interface DraftSeason {
  id: string;
  subjectType: SubjectType;
  subjectId: string;
  from: string;
  to: string;
  recurring: boolean;
  state: 'open' | 'closed';
  source: ObservationSource;
  observedAt: string;
  version: number;
}
export interface DraftChannel {
  id: string;
  type: ChannelType;
  value: string;
  verifiedAt: string | null;
  version: number;
}
export interface DraftPhoto {
  mediaId: string;
  alt: string | null;
  credit: string | null;
  sortOrder: number;
}
export interface PlaceDocument {
  name: string;
  slug: string;
  subtype: string;
  districtId: string;
  description: string | null;
  addressText: string | null;
  location: { lat: number; lon: number };
  tags: string[];
  petPolicy: PetPolicy | null;
  capacityTotal: number | null;
  water: { body: 'lake' | 'sea' | 'river'; distanceM: number } | null;
  bookingPolicy: BookingPolicy | null;
  sources: Record<string, FieldSource>;
  units: DraftUnit[];
  experiences: DraftExperience[];
  seasons: DraftSeason[];
  contactChannels: DraftChannel[];
  photos: DraftPhoto[];
}

/** Bir tesisteki alt öğe sınırı (RES-01): belge tek satırdır, liste sınırsız büyüyemez. */
export const MAX_CHILDREN = { units: 60, experiences: 60, seasons: 60, contactChannels: 20, photos: 40 } as const;

/** Kaynağı ve tarihi tutulan alanlar (ADM-01 AC2) → belgedeki anahtar. */
export const SOURCED: Record<string, keyof PlaceDocument> = {
  '/name': 'name',
  '/location': 'location',
  '/district': 'districtId',
  '/description': 'description',
  '/addressText': 'addressText',
  '/tags': 'tags',
  '/petPolicy': 'petPolicy',
  '/capacityTotal': 'capacityTotal',
  '/water': 'water',
  '/bookingPolicy': 'bookingPolicy',
};
const LABELS: Record<string, string> = {
  '/name': 'Ad',
  '/location': 'Konum',
  '/district': 'İlçe',
  '/description': 'Açıklama',
  '/addressText': 'Adres',
  '/tags': 'Etiketler',
  '/petPolicy': 'Evcil hayvan politikası',
  '/capacityTotal': 'Toplam kapasite',
  '/water': 'Suya uzaklık',
  '/bookingPolicy': 'Kapora ve iptal şartı',
};

export function pointerToken(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

// ---- Girdi temizliği ----

const MAX_AGE_MS = 3 * 366 * 86_400_000;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Gözlem anı: saat dilimli ISO 8601, gelecekte değil, üç yıldan eski değil. Saat kayması için 5 dakika pay. */
/** Zaman damgası veritabanına ham gitmez: PostgreSQL `now` ve `infinity` gibi metinleri de tarih sayar. Bozuksa null. */
export function instant(raw: string, pointer: string, errors: FieldError[]): number | null {
  const at = DATE_TIME.test(raw) ? Date.parse(raw) : Number.NaN;
  if (!Number.isNaN(at)) return at;
  errors.push({ pointer, code: 'format', detail: 'Tarih, saat dilimiyle birlikte yazılmalıdır.' });
  return null;
}

export function observedAt(raw: string, pointer: string, errors: FieldError[], now = Date.now()): string {
  const at = instant(raw, pointer, errors);
  if (at === null) return raw;
  if (at > now + 5 * 60_000) errors.push({ pointer, code: 'max', detail: 'Tarih gelecekte olamaz.' });
  else if (at < now - MAX_AGE_MS) errors.push({ pointer, code: 'min', detail: 'Tarih üç yıldan eski olamaz.' });
  return new Date(Math.min(at, now)).toISOString();
}

export function isoDate(raw: string, pointer: string, errors: FieldError[]): string {
  const at = DATE.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (at === null || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== raw || raw < '2020-01-01' || raw > '2100-01-01') {
    errors.push({ pointer, code: 'format', detail: 'Geçerli bir gün olmalıdır (YYYY-AA-GG).' });
  }
  return raw;
}

export function plainText(raw: string | null | undefined, pointer: string, label: string, min: number, max: number, multiline: boolean, errors: FieldError[]): string | null {
  const r = normalizeText(raw, { pointer, label, min, max, multiline });
  if (r.ok) return r.value;
  errors.push(r.error);
  return null;
}

/** Tek satırlık zorunlu metin; hatada boş metin döner (hata listesi doluyken belge kullanılmaz). */
export function requiredText(raw: string, pointer: string, label: string, min: number, max: number, errors: FieldError[]): string {
  return plainText(raw, pointer, label, min, max, false, errors) ?? '';
}

/** `ktb_query` yalnız belge ve işletme kimliği alanlarının kaynağıdır; etiket ve kapasite KTB sorgusunda yoktur. */
export function fieldSource(raw: FieldSource, pointer: string, allowKtb: boolean, errors: FieldError[]): FieldSource {
  if (!allowKtb && raw.source === 'ktb_query') {
    errors.push({ pointer: `${pointer}/source`, code: 'enum', detail: 'KTB sorgusu bu alanın kaynağı olamaz.' });
  }
  const note = plainText(raw.note, `${pointer}/note`, 'Kaynak notu', 0, 280, false, errors);
  return { source: raw.source, observedAt: observedAt(raw.observedAt, `${pointer}/observedAt`, errors), ...(note === null ? {} : { note }) };
}

export function sortedTags(raw: readonly string[] | undefined): string[] {
  return [...new Set(raw ?? [])].sort();
}

export function petPolicy(raw: Partial<PetPolicy> | null | undefined, errors: FieldError[]): PetPolicy | null {
  if (raw === undefined || raw === null) return null;
  const p: PetPolicy = {
    allowed: raw.allowed ?? null,
    maxCount: raw.maxCount ?? null,
    maxWeightKg: raw.maxWeightKg ?? null,
    feeKurus: raw.feeKurus ?? null,
    feeBasis: raw.feeBasis ?? null,
    notes: plainText(raw.notes, '/petPolicy/notes', 'Evcil hayvan notu', 0, 280, false, errors),
  };
  if ((p.feeKurus === null) !== (p.feeBasis === null)) {
    errors.push({ pointer: '/petPolicy/feeBasis', code: 'invariant', detail: 'Ücret ve ücretin birimi birlikte verilmelidir.' });
  }
  if (p.feeKurus !== null && p.feeKurus > 10_000_000) {
    errors.push({ pointer: '/petPolicy/feeKurus', code: 'max', detail: 'Ücret en fazla 100.000 TL olabilir.' });
  }
  if (p.allowed === false && (p.maxCount !== null || p.maxWeightKg !== null || p.feeKurus !== null)) {
    errors.push({ pointer: '/petPolicy/allowed', code: 'invariant', detail: 'Evcil hayvan kabul edilmiyorsa sayı, kilo ve ücret boş olmalıdır.' });
  }
  return Object.values(p).every((v) => v === null) ? null : p;
}

export function bookingPolicy(raw: BookingPolicy | null | undefined): BookingPolicy | null {
  if (raw === undefined || raw === null) return null;
  const p = { depositPercent: raw.depositPercent, depositDueDays: raw.depositDueDays, freeCancellationDays: raw.freeCancellationDays };
  return Object.values(p).every((v) => v === null) ? null : p;
}

const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** İletişim değeri tek biçime (EXT-01, PRS-01): E.164, `https://` adres, Instagram hesap adı, küçük harf e-posta. */
export function channelValue(type: ChannelType, raw: string, pointer: string, errors: FieldError[]): string {
  const bad = (detail: string): string => {
    errors.push({ pointer, code: 'format', detail });
    return raw;
  };
  const value = raw.normalize('NFKC').trim();
  switch (type) {
    case 'phone':
    case 'whatsapp': {
      // Yalnız Türkiye numarası kabul edildiği için yurt içi yazım (0264 …, 264 …) kesin olarak +90'a çevrilir.
      const digits = value.replace(/[\s\-.()]/g, '');
      const e164 = normalizePhone(/^0?[1-9][0-9]{9}$/.test(digits) ? `+90${digits.slice(-10)}` : digits);
      return e164 !== undefined && /^\+90[0-9]{10}$/.test(e164) ? e164 : bad('Telefon +90 ile başlayan 10 haneli numara olmalıdır.');
    }
    case 'email':
      return normalizeEmail(value) ?? bad('Geçerli bir e-posta adresi olmalıdır.');
    case 'instagram': {
      const m = /^(?:https:\/\/(?:www\.)?instagram\.com\/)?@?([^/?#]+)\/?(?:[?#].*)?$/i.exec(value);
      const handle = m?.[1] ?? '';
      return HANDLE.test(handle) ? handle.toLowerCase() : bad('Instagram hesap adı ya da hesabın adresi olmalıdır.');
    }
    case 'website': {
      const detail = 'Yalnız https:// ile başlayan, kullanıcı bilgisi ve port içermeyen adres.';
      if (/[\s\\]/.test(value) || !URL.canParse(value)) return bad(detail);
      const u = new URL(value);
      const declared = /^https:\/\/([^/?#]+)/i.exec(value)?.[1]?.toLowerCase();
      if (u.protocol !== 'https:' || u.username !== '' || u.password !== '' || u.port !== '' || !HOST.test(u.hostname)) return bad(detail);
      // Ayrıştırıcının gördüğü alan adı yazılanla aynı olmalı (ayrıştırıcı farkı); IDN punycode yazılır.
      if (declared !== u.hostname || u.href.length > 300) return bad(detail);
      return u.href;
    }
  }
}

/** Belge no karşılaştırma biçimi: Türkçe büyük harf ASCII'ye, boşluk ve ayraçlar tek tireye. */
export function normalizeLicenseNumber(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[ıİ]/g, 'I')
    .toUpperCase()
    .replace(/[ÇĞÖŞÜ]/g, (c) => ({ Ç: 'C', Ğ: 'G', Ö: 'O', Ş: 'S', Ü: 'U' })[c] ?? c)
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const FOLD: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Adreste kullanılan kısa ad (`place_slug_ck`: 3–140, küçük harf, rakam, tire). */
export function placeSlug(name: string): string {
  const s = name
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[çğıöşüâîû]/g, (c) => FOLD[c] ?? c)
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)
    .replace(/-$/, '');
  return s.length >= 3 ? s : `tesis-${s === '' ? 'kayit' : s}`;
}

/** Arama metni: Türkçe harfleri ve büyük-küçük farkını yok sayar (SQL karşılığı `FOLD_SQL`). */
export function foldSearch(raw: string): string {
  return raw.replace(/[İIı]/g, 'i').toLowerCase().replace(/[çğöşüâîû]/g, (c) => FOLD[c] ?? c);
}

// ---- Alan değişikliği ----

export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function hasValue(doc: PlaceDocument, key: keyof PlaceDocument): boolean {
  const v = doc[key];
  return v !== null && !(Array.isArray(v) && v.length === 0);
}

/**
 * Kaynak kaydını değerlerle uyumlu tutar: boşalan alanın kaynağı silinir; değeri değişen alanın kaynağı aynı istekte
 * yeniden verilmediyse eski kaynak düşer (eski kaynak yeni değeri desteklemez) ve alan yayın eksiği olur (ADM-01 AC2).
 */
export function reconcileSources(before: PlaceDocument | null, after: PlaceDocument, given: Record<string, FieldSource>): Record<string, FieldSource> {
  const out: Record<string, FieldSource> = {};
  for (const [pointer, key] of Object.entries(SOURCED)) {
    if (!hasValue(after, key)) continue;
    const kept = before !== null && same(before[key], after[key]) ? before.sources[pointer] : undefined;
    const next = given[pointer] ?? kept;
    if (next !== undefined) out[pointer] = next;
  }
  return out;
}

/** İstekteki kaynaklar: yalnız bilinen alanlar; etiketin kaynağı KTB sorgusu olamaz. */
export function givenSources(raw: Record<string, FieldSource> | undefined, errors: FieldError[]): Record<string, FieldSource> {
  const out: Record<string, FieldSource> = {};
  for (const [pointer, value] of Object.entries(raw ?? {})) {
    const at = `/sources/${pointerToken(pointer)}`;
    if (!(pointer in SOURCED)) {
      errors.push({ pointer: at, code: 'unknown_field', detail: 'Bu alanın kaynağı tutulmuyor.' });
      continue;
    }
    out[pointer] = fieldSource(value, at, pointer !== '/tags', errors);
  }
  return out;
}

// ---- Yayın eksikleri (ADM-01 AC1, ADM-02, İL-01) ----

export type BlockerCode =
  | 'required'
  | 'source_required'
  | 'unit_required'
  | 'experience_required'
  | 'contact_required'
  | 'contact_unverified'
  | 'license_required'
  | 'license_unverified'
  | 'license_expired'
  | 'license_invalid'
  | 'photo_not_ready'
  | 'photo_alt_required';

export interface PlaceBlocker {
  pointer: string;
  code: BlockerCode;
  stage: 'submit' | 'approve';
}

/** `live`: yayında kullanılabilecek, doğrulanmış ve süresi geçmemiş belge var. */
export type LicenseState = 'missing' | 'unverified' | 'verified' | 'expired' | 'invalid';

export function placeBlockers(
  category: Category,
  doc: PlaceDocument,
  license: { state: LicenseState; live: boolean },
  cleanPhotos: ReadonlySet<string>,
): PlaceBlocker[] {
  const out: PlaceBlocker[] = [];
  const submit = (pointer: string, code: BlockerCode): void => void out.push({ pointer, code, stage: 'submit' });
  if (doc.name === '') submit('/name', 'required');
  for (const [pointer, key] of Object.entries(SOURCED)) {
    if (hasValue(doc, key) && doc.sources[pointer] === undefined) submit(pointer, 'source_required');
  }
  if (category === 'accommodation' && doc.units.length === 0) submit('/units', 'unit_required');
  if (category === 'activity' && doc.experiences.length === 0) submit('/experiences', 'experience_required');
  for (const u of doc.units) if (u.source === null) submit(`/units/${u.id}/source`, 'source_required');
  for (const e of doc.experiences) if (e.source === null) submit(`/experiences/${e.id}/source`, 'source_required');
  // Doğa noktasının (patika, plaj) işletmecisi yoktur: kanal zorunlu değil, girildiyse doğrulanmış olmalı.
  if (doc.contactChannels.length === 0) {
    if (category !== 'poi') submit('/contactChannels', 'contact_required');
  } else if (doc.contactChannels.every((c) => c.verifiedAt === null)) submit('/contactChannels', 'contact_unverified');
  for (const p of doc.photos) {
    if (!cleanPhotos.has(p.mediaId)) submit(`/photos/${p.mediaId}`, 'photo_not_ready');
    else if (p.alt === null) submit(`/photos/${p.mediaId}/alt`, 'photo_alt_required');
  }
  if (category === 'accommodation') {
    if (license.state === 'missing') submit('/license', 'license_required');
    else if (!license.live) {
      const code: BlockerCode = license.state === 'expired' ? 'license_expired' : license.state === 'invalid' ? 'license_invalid' : 'license_unverified';
      out.push({ pointer: '/license/verificationStatus', code, stage: 'approve' });
    }
  }
  return out;
}

const BLOCKER_DETAIL: Record<BlockerCode, string> = {
  required: 'Bu alan zorunludur.',
  source_required: 'Bu alanın kaynağı ve tarihi eksik.',
  unit_required: 'En az bir birim girilmelidir.',
  experience_required: 'En az bir aktivite girilmelidir.',
  contact_required: 'En az bir iletişim kanalı girilmelidir.',
  contact_unverified: 'En az bir iletişim kanalı doğrulanmış olmalıdır.',
  license_required: 'Belge bilgisi girilmelidir.',
  license_unverified: 'Belge doğrulanmış olmalıdır.',
  license_expired: 'Belge doğrulamasının süresi geçti; yeniden doğrulanmalıdır.',
  license_invalid: 'Belge geçersiz bulundu.',
  photo_not_ready: 'Fotoğraf henüz taranmadı ya da reddedildi.',
  photo_alt_required: 'Fotoğrafın açıklaması eksik.',
};

export function blockerErrors(blockers: readonly PlaceBlocker[]): FieldError[] {
  return blockers.slice(0, 50).map((b) => {
    const label = LABELS[b.pointer];
    return { pointer: b.pointer, code: 'invariant', detail: `${label === undefined ? '' : `${label}: `}${BLOCKER_DETAIL[b.code]}` };
  });
}

// ---- Fark (ADM-02 AC4; dört göz ekranı) ----

export interface DiffEntry {
  pointer: string;
  label: string | null;
  before: unknown;
  after: unknown;
}

export interface DiffNames {
  /** İlçe kimliği → "İlçe, İl". */
  districts: ReadonlyMap<string, string>;
}

type Item = Record<string, unknown> & { id: string };

function subjectName(doc: PlaceDocument, type: SubjectType, id: string): string | null {
  if (type === 'unit') return doc.units.find((u) => u.id === id)?.name ?? null;
  if (type === 'experience') return doc.experiences.find((e) => e.id === id)?.name ?? null;
  return null;
}

/** Kimlik ve sürüm farkta görünmez; sezonun konusu adıyla yazılır. */
function lists(doc: PlaceDocument | null): Record<string, { items: Item[]; label: (i: Item) => string }> {
  const strip = (xs: readonly { id: string; version: number }[]): Item[] => xs.map((x) => without({ ...x }, 'version') as Item);
  return {
    units: { items: strip(doc?.units ?? []), label: (i) => String(i.name) },
    experiences: { items: strip(doc?.experiences ?? []), label: (i) => String(i.name) },
    seasons: {
      items: (doc?.seasons ?? []).map((x) => ({
        ...(without({ ...x }, 'version', 'subjectId') as Item),
        subject: doc === null ? null : subjectName(doc, x.subjectType, x.subjectId),
      })),
      label: (i) => `${String(i.from)} – ${String(i.to)}`,
    },
    contactChannels: { items: strip(doc?.contactChannels ?? []), label: (i) => String(i.value) },
    photos: {
      items: (doc?.photos ?? []).map((p) => ({ id: p.mediaId, alt: p.alt, credit: p.credit, sortOrder: p.sortOrder })),
      label: (i) => (typeof i.alt === 'string' ? i.alt : 'Fotoğraf'),
    },
  };
}

function without(o: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
}

/** Alan alan fark; `before` null ise ilk yayın (her dolu alan yeni). */
export function diffDocuments(before: PlaceDocument | null, after: PlaceDocument, names: DiffNames): DiffEntry[] {
  const out: DiffEntry[] = [];
  const scalar = (doc: PlaceDocument | null, key: keyof PlaceDocument): unknown => {
    if (doc === null) return null;
    if (key === 'districtId') return names.districts.get(doc.districtId) ?? null;
    const v = doc[key];
    return Array.isArray(v) && v.length === 0 ? null : v;
  };
  const fields: [string, keyof PlaceDocument][] = [['/slug', 'slug'], ['/subtype', 'subtype'], ...Object.entries(SOURCED)];
  for (const [pointer, key] of fields) {
    if (before !== null && same(before[key], after[key])) continue;
    const b = scalar(before, key);
    const a = scalar(after, key);
    if (b === null && a === null) continue;
    out.push({ pointer, label: null, before: b, after: a });
  }
  for (const pointer of new Set([...Object.keys(before?.sources ?? {}), ...Object.keys(after.sources)])) {
    const b = before?.sources[pointer] ?? null;
    const a = after.sources[pointer] ?? null;
    if (!sameSource(b, a)) out.push({ pointer: `/sources/${pointerToken(pointer)}`, label: null, before: b, after: a });
  }
  const old = lists(before);
  for (const [name, { items, label }] of Object.entries(lists(after))) {
    const prev = new Map((old[name]?.items ?? []).map((i) => [i.id, i]));
    for (const item of items) {
      const was = prev.get(item.id);
      prev.delete(item.id);
      if (was === undefined) {
        out.push({ pointer: `/${name}/${item.id}`, label: label(item), before: null, after: without(item, 'id') });
        continue;
      }
      for (const key of Object.keys(without(item, 'id'))) {
        const equal = key === 'source' && name !== 'seasons' ? sameSource(was[key] as FieldSource | null, item[key] as FieldSource | null) : same(was[key], item[key]);
        if (!equal) out.push({ pointer: `/${name}/${item.id}/${key}`, label: label(item), before: was[key] ?? null, after: item[key] ?? null });
      }
    }
    for (const gone of prev.values()) out.push({ pointer: `/${name}/${gone.id}`, label: label(gone), before: without(gone, 'id'), after: null });
  }
  return out;
}

function sameSource(a: FieldSource | null | undefined, b: FieldSource | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.source === b.source && a.observedAt === b.observedAt && (a.note ?? null) === (b.note ?? null);
}

/**
 * jsonb anahtar sırasını saklamaz: veritabanından okunan belge, karşılaştırma ve özet için sabit anahtar sırasına
 * getirilir. Eksik anahtar varsayılanını alır (0072 öncesi satırlardan üretilen belge).
 */
export function readDocument(raw: unknown): PlaceDocument {
  const d = raw as PlaceDocument;
  const source = (s: FieldSource | null | undefined): FieldSource | null =>
    s === null || s === undefined ? null : { source: s.source, observedAt: s.observedAt, ...(s.note === undefined ? {} : { note: s.note }) };
  const pet = d.petPolicy;
  const booking = d.bookingPolicy;
  return {
    name: d.name,
    slug: d.slug,
    subtype: d.subtype,
    districtId: d.districtId,
    description: d.description ?? null,
    addressText: d.addressText ?? null,
    location: { lat: d.location.lat, lon: d.location.lon },
    tags: sortedTags(d.tags),
    petPolicy: pet
      ? { allowed: pet.allowed, maxCount: pet.maxCount, maxWeightKg: pet.maxWeightKg, feeKurus: pet.feeKurus, feeBasis: pet.feeBasis, notes: pet.notes }
      : null,
    capacityTotal: d.capacityTotal ?? null,
    water: d.water ? { body: d.water.body, distanceM: d.water.distanceM } : null,
    bookingPolicy: booking
      ? { depositPercent: booking.depositPercent, depositDueDays: booking.depositDueDays, freeCancellationDays: booking.freeCancellationDays }
      : null,
    sources: Object.fromEntries(
      Object.keys(SOURCED).flatMap((k) => {
        const s = source(d.sources[k]);
        return s === null ? [] : [[k, s]];
      }),
    ),
    units: d.units.map((u) => ({
      id: u.id,
      name: u.name,
      unitType: u.unitType,
      capacityAdults: u.capacityAdults,
      capacityChildren: u.capacityChildren,
      count: u.count,
      source: source(u.source),
      tags: sortedTags(u.tags),
      version: u.version,
    })),
    experiences: d.experiences.map((e) => ({
      id: e.id,
      name: e.name,
      durationMin: e.durationMin ?? null,
      minAge: e.minAge ?? null,
      source: source(e.source),
      tags: sortedTags(e.tags),
      version: e.version,
    })),
    seasons: d.seasons.map((s) => ({
      id: s.id,
      subjectType: s.subjectType,
      subjectId: s.subjectId,
      from: s.from,
      to: s.to,
      recurring: s.recurring,
      state: s.state,
      source: s.source,
      observedAt: s.observedAt,
      version: s.version,
    })),
    contactChannels: d.contactChannels.map((c) => ({ id: c.id, type: c.type, value: c.value, verifiedAt: c.verifiedAt ?? null, version: c.version })),
    photos: [...d.photos]
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.mediaId < b.mediaId ? -1 : 1))
      .map((p) => ({ mediaId: p.mediaId, alt: p.alt ?? null, credit: p.credit ?? null, sortOrder: p.sortOrder })),
  };
}
