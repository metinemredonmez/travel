// Weekend Radar formunun saf kuralları (RAD-01…04, RAD-09): form taslağı ↔ RadarQuery, gevşetme yaması, metinler.
// Ağ ya da tarayıcı API'si yok. Sınırlar sunucudakiyle aynı; son sözü sunucu söyler (422).
import type { Schemas } from '@travel/contract';

export type RadarQuery = Schemas['RadarQuery'];
export type RadarQueryDraft = Schemas['RadarQueryDraft'];
export type RadarQueryEcho = Schemas['RadarQueryEcho'];
export type Plan = Schemas['PlanSuggestion'];
export type LongWeekend = Schemas['LongWeekend'];
export type StayType = NonNullable<Schemas['Stay']['accommodationTypes']>[number];
export type TagCode = NonNullable<Schemas['Vibe']['tags']>[number]['tag'];

export type When =
  | { kind: 'this_weekend' | 'next_weekend' }
  | { kind: 'dates'; from: string; to: string }
  /** Sunucunun verdiği hazır pencere (uzun hafta sonu, kayıtlı arama); saatlerine dokunulmaz. */
  | { kind: 'window'; start: string; end: string; label: string };

export type Origin =
  | { kind: 'district'; id: string; label: string }
  | { kind: 'saved'; id: string; label: string }
  | { kind: 'point'; lat: number; lon: number; label: string };

export interface RadarForm {
  when: When;
  origin: Origin | null;
  maxDriveMinutes: number;
  adults: number;
  children: number;
  pets: number;
  petSize: 'small' | 'medium' | 'large';
  /** Kişi başı üst sınır, TL; boş = sınır yok. */
  budget: string;
  strictBudget: boolean;
  stay: 'any' | 'day_trip' | 'overnight';
  nights: number;
  stayTypes: StayType[];
  tags: { tag: TagCode; required: boolean }[];
  regionIds: string[];
}

export const DRIVE = { min: 30, max: 240, step: 15 } as const;
export const MAX_TAGS = 8;
export const MAX_PEOPLE = 20;
export const MAX_CHILDREN = 10;
export const MAX_PETS = 5;
export const MAX_NIGHTS = 3;
export const MAX_BUDGET_TL = 100_000;
export const MAX_DAYS_AHEAD = 60;

export const EMPTY_FORM: RadarForm = {
  when: { kind: 'this_weekend' },
  origin: null,
  maxDriveMinutes: 150,
  adults: 2,
  children: 0,
  pets: 0,
  petSize: 'medium',
  budget: '',
  strictBudget: false,
  stay: 'any',
  nights: 1,
  stayTypes: [],
  tags: [],
  regionIds: [],
};

export const STAY_TYPE_LABELS: Record<StayType, string> = {
  bungalow: 'Bungalov',
  campsite: 'Kamp',
  glamping: 'Glamping',
  hotel: 'Otel',
  guesthouse: 'Pansiyon',
  tiny_house: 'Tiny house',
};
export const PET_SIZE_LABELS = { small: 'Küçük', medium: 'Orta', large: 'Büyük' } as const;

// Türkiye 2016'dan beri yıl boyu UTC+3; yaz saati yok.
const ZONE = '+03:00';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LOCAL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
const SHORT_DAY = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short', weekday: 'short' });
const LONG_DAY = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: 'numeric', month: 'long' });
const CLOCK = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** İstanbul takvim günü ("2026-12-25"). */
export const localDay = (ms: number): string => LOCAL_DAY.format(new Date(ms));
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export type FormError = { field: 'when' | 'origin' | 'party' | 'budget' | 'tags' | 'stay' | 'form'; message: string };

/** Seçilen günler: ilk gün 09:00 – son gün 19:00. İlk gün bugünse başlangıç bir sonraki saat başıdır. */
function dateWindow(from: string, to: string, now: number): { ok: true; start: string; end: string } | { ok: false; message: string } {
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) return { ok: false, message: 'Gidiş ve dönüş gününü seç.' };
  if (to < from) return { ok: false, message: 'Dönüş günü gidişten önce olamaz.' };
  const today = localDay(now);
  if (from < today) return { ok: false, message: 'Gidiş günü geçmişte olamaz.' };
  if (from > addDays(today, MAX_DAYS_AHEAD)) return { ok: false, message: `En çok ${MAX_DAYS_AHEAD} gün sonrası aranabilir.` };
  if (to > addDays(from, MAX_NIGHTS)) return { ok: false, message: `En çok ${MAX_NIGHTS} gece seçilebilir.` };
  const morning = Date.parse(`${from}T09:00:00${ZONE}`);
  const start = Math.max(morning, Math.ceil((now + 5 * 60_000) / HOUR) * HOUR);
  const end = Date.parse(`${to}T19:00:00${ZONE}`);
  if (end - start < 4 * HOUR) return { ok: false, message: 'Bugün için geç kaldık; dönüş gününü ileri al.' };
  return { ok: true, start: new Date(start).toISOString(), end: new Date(end).toISOString() };
}

/** "3.000" ve "3000" aynı tutardır; kuruş kabul edilmez. */
export function parseLira(text: string): number | null {
  const digits = text.trim().replace(/[.\s₺]/g, '');
  return /^\d{1,7}$/.test(digits) ? Number(digits) : null;
}

export function buildQuery(form: RadarForm, now: number): { ok: true; query: RadarQuery } | { ok: false; error: FormError } {
  const fail = (field: FormError['field'], message: string) => ({ ok: false as const, error: { field, message } });
  if (form.origin === null) return fail('origin', 'Nereden yola çıkacağını seç.');
  let timeWindow: RadarQuery['timeWindow'];
  if (form.when.kind === 'dates') {
    const w = dateWindow(form.when.from, form.when.to, now);
    if (!w.ok) return fail('when', w.message);
    timeWindow = { start: w.start, end: w.end };
  } else if (form.when.kind === 'window') {
    if (Date.parse(form.when.start) <= now) return fail('when', 'Bu tarih geçti; başka bir tarih seç.');
    timeWindow = { start: form.when.start, end: form.when.end };
  } else timeWindow = { preset: form.when.kind };
  if (form.adults + form.children > MAX_PEOPLE) return fail('party', `En çok ${MAX_PEOPLE} kişi için aranabilir.`);
  if (form.tags.length > MAX_TAGS) return fail('tags', `En çok ${MAX_TAGS} istek seçilebilir.`);
  const o = form.origin;
  const query: RadarQuery = {
    timeWindow,
    origin: o.kind === 'district' ? { districtId: o.id } : o.kind === 'saved' ? { savedOriginId: o.id } : { lat: o.lat, lon: o.lon },
    maxDriveMinutes: form.maxDriveMinutes,
    party: { adults: form.adults, children: form.children, ...(form.pets > 0 ? { pets: { count: form.pets, size: form.petSize } } : {}) },
  };
  if (form.budget.trim() !== '') {
    const lira = parseLira(form.budget);
    if (lira === null || lira > MAX_BUDGET_TL) return fail('budget', 'Bütçeyi TL olarak, 100.000 TL’ye kadar tam sayı yaz.');
    query.budget = { perPersonMaxKurus: lira * 100, mode: form.strictBudget ? 'strict' : 'flexible' };
  }
  if (form.stay === 'day_trip') query.stay = { type: 'day_trip' };
  if (form.stay === 'overnight') {
    query.stay = { type: 'overnight', nights: form.nights, ...(form.stayTypes.length > 0 ? { accommodationTypes: form.stayTypes } : {}) };
  }
  if (form.tags.length > 0) query.vibe = { tags: form.tags };
  if (form.regionIds.length > 0) query.regionIds = form.regionIds;
  return { ok: true, query };
}

/** Taslağın alanları formun üstüne yazılır; taslakta olmayan alan olduğu gibi kalır (AI taslağı, kayıtlı arama). */
export function applyDraft(form: RadarForm, draft: RadarQueryDraft | RadarQueryEcho, originLabel: string | null): RadarForm {
  const next: RadarForm = { ...form };
  const w = draft.timeWindow;
  if (w !== undefined) {
    if ('preset' in w && w.preset) next.when = { kind: w.preset };
    else if ('start' in w && w.start && w.end) next.when = { kind: 'window', start: w.start, end: w.end, label: windowLabel(w.start, w.end) };
  }
  const o = draft.origin;
  if (o) {
    const label = originLabel ?? 'Seçilen nokta';
    if ('districtId' in o) next.origin = { kind: 'district', id: o.districtId, label };
    else if ('savedOriginId' in o) next.origin = { kind: 'saved', id: o.savedOriginId, label };
    else next.origin = { kind: 'point', lat: o.lat, lon: o.lon, label: ('districtName' in o && o.districtName) || label };
  }
  if (draft.maxDriveMinutes !== undefined) next.maxDriveMinutes = draft.maxDriveMinutes;
  if (draft.party) {
    next.adults = draft.party.adults;
    next.children = draft.party.children ?? 0;
    next.pets = draft.party.pets?.count ?? 0;
    next.petSize = draft.party.pets?.size ?? 'medium';
  }
  if (draft.budget) {
    next.budget = String(Math.round(draft.budget.perPersonMaxKurus / 100));
    next.strictBudget = draft.budget.mode === 'strict';
  }
  if (draft.stay) {
    next.stay = draft.stay.type;
    next.nights = draft.stay.nights ?? 1;
    next.stayTypes = draft.stay.accommodationTypes ?? [];
  }
  if (draft.vibe?.tags) next.tags = draft.vibe.tags.map((t) => ({ tag: t.tag, required: t.required ?? false }));
  if (draft.regionIds) next.regionIds = [...draft.regionIds];
  return next;
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json | undefined };
const isObject = (v: unknown): v is Record<string, Json | undefined> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON Merge Patch (RFC 7386): `null` alanı kaldırır, nesne birleşir, geri kalan her şey yerine yazılır. */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isObject(patch)) return patch;
  const out: Record<string, unknown> = isObject(target) ? { ...target } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || value === undefined) continue;
    if (value === null) delete out[key];
    else out[key] = mergePatch(out[key], value);
  }
  return out;
}

/** İlçe adından sonra gelen ayrılma eki: "Kadıköy'den", "Bolu'dan", "Sarıyer'den", "Beşiktaş'tan". */
export function fromPlace(name: string): string {
  const letters = name.toLocaleLowerCase('tr-TR').replace(/[^a-zçğıöşü]/g, '');
  const vowel = [...letters].reverse().find((c) => 'aeıioöuü'.includes(c)) ?? 'a';
  const hard = 'fstkçşhp'.includes(letters.at(-1) ?? '');
  return `${name}'${hard ? 't' : 'd'}${'aıou'.includes(vowel) ? 'a' : 'e'}n`;
}

export function windowLabel(start: string, end: string): string {
  const a = SHORT_DAY.format(new Date(start));
  const b = SHORT_DAY.format(new Date(end));
  return a === b ? a : `${a} – ${b}`;
}

export function hours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 ? `${h} sa` : '', m > 0 ? `${m} dk` : ''].filter(Boolean).join(' ') || '0 dk';
}

export function partyLabel(party: Schemas['Party']): string {
  const parts = [party.children ? `${party.adults} yetişkin, ${party.children} çocuk` : `${party.adults} kişi`];
  if (party.pets?.count) parts.push(`${party.pets.count} evcil hayvan`);
  return parts.join(', ');
}

/** Aramanın tek satırlık özeti; sonuç sayfasının başlığı ve kayıtlı arama listesi. */
export function describeQuery(q: RadarQueryEcho, tagLabels: Readonly<Record<string, string>>): string[] {
  const out = [windowLabel(q.timeWindow.start, q.timeWindow.end)];
  if (q.origin?.districtName) out.push(fromPlace(q.origin.districtName));
  out.push(`en çok ${hours(q.maxDriveMinutes)} yol`, partyLabel(q.party));
  if (q.stay) out.push(q.stay.type === 'day_trip' ? 'günübirlik' : `${q.stay.nights ?? 1} gece`);
  if (q.budget) out.push(`kişi başı en çok ${LIRA.format(q.budget.perPersonMaxKurus / 100)}`);
  for (const t of q.vibe?.tags ?? []) out.push((tagLabels[t.tag] ?? t.tag).toLocaleLowerCase('tr-TR') + (t.required ? ' (şart)' : ''));
  return out;
}

const LIRA = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY', maximumFractionDigits: 0 });

/** Uzun hafta sonu düğmesi: "Ramazan Bayramı · 6–14 Mart". */
export function longWeekendLabel(w: LongWeekend): string {
  const name = w.holidays[0]?.name ?? 'Uzun hafta sonu';
  const day = (d: string): string => LONG_DAY.format(new Date(`${d}T12:00:00${ZONE}`));
  return `${name} · ${day(w.startsOn)} – ${day(w.endsOn)}`;
}

export const forecastTime = (iso: string): string => `${LONG_DAY.format(new Date(iso))} ${CLOCK.format(new Date(iso))}`;

/** WMO hava kodunun kısa adı; bilinmeyen kodda null. */
export function weatherLabel(code: number | undefined): string | null {
  if (code === undefined) return null;
  if (code === 0) return 'Açık';
  if (code <= 2) return 'Az bulutlu';
  if (code === 3) return 'Bulutlu';
  if (code === 45 || code === 48) return 'Sisli';
  if (code >= 51 && code <= 57) return 'Çisenti';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Yağmurlu';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Karlı';
  if (code >= 95) return 'Fırtınalı';
  return null;
}

export const COMPONENT_LABELS: Record<'vibe' | 'weather' | 'budget' | 'drive' | 'freshness' | 'diversity', string> = {
  vibe: 'İsteklerin',
  weather: 'Hava',
  budget: 'Bütçe',
  drive: 'Yol',
  freshness: 'Bilginin tazeliği',
  diversity: 'Çeşitlilik',
};
export const PENALTY_LABELS: Record<'storm' | 'unknown_required_tag' | 'stale_data', string> = {
  storm: 'Fırtına uyarısı',
  unknown_required_tag: 'Şart koştuğun bilgi doğrulanmamış',
  stale_data: 'Eski bilgi',
};

/** Planın adı: konaklama, yoksa ilk aktivite, o da yoksa bölge. */
export function planTitle(plan: Pick<Plan, 'accommodation' | 'activities' | 'region'>): string {
  return plan.accommodation?.place.name ?? plan.activities[0]?.place.name ?? plan.region.name;
}

/** Ana sayfadaki cümle arama sayfasına bu anahtarla geçer; okununca silinir. */
export const SENTENCE_KEY = 'travel-web.sentence';

const KEY = 'travel-web.search.';

/** Gönderilen sorgu sekme boyunca saklanır: üye olmayan ziyaretçiye sunucu çıkış noktasını geri vermez (API-02). */
export const queryStorageKey = (searchId: string): string => `${KEY}${searchId}`;

export interface SentQuery { query: RadarQuery; originLabel: string }

export function readSent(raw: string | null): SentQuery | null {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<SentQuery> | null;
    return v && isObject(v.query) && typeof v.originLabel === 'string' && isObject((v.query as { origin?: unknown }).origin) ? (v as SentQuery) : null;
  } catch {
    return null;
  }
}

/** Konum yaklaşık gönderilir: iki ondalık basamak (yaklaşık 1 km). Sunucu da hücreye yuvarlar (İL-10). */
export const roughly = (degrees: number): number => Math.round(degrees * 100) / 100;
