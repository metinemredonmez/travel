// Plan anlatımının api tarafı (PRD AI-02 AC1–AC4; 42 §6 "Veri sözleşmesi", R1–R4; İL-04, İL-07, İL-08).
// - `buildNarration`: PlanSuggestion'dan beyaz listeyle olgu nesnesi (modele giden, değersiz) ve değerler (api'de
//   kalan). Model ad, sayı, açıklama, koordinat, iletişim ya da kullanıcı verisi görmez.
// - `renderSentence` (R1) yer tutucuları doldurur; `checkRendered` R2 (her sayı kaynak kümede birebir, tolerans 0),
//   R3 (yasak sözcükler, özel ad aralıkları hariç) ve R4 (uzunluk) denetimidir. Biçimlendirici ve çıkarıcı aynı
//   dosyadadır; gidiş-dönüş birim testinden geçer.
// - `template`: AI kapalı, ret, hata ve bütçe durumunda gösterilen şablon metin; aynı biçimlendiricilerle kurulur
//   ve aynı denetimden geçer.
// Sözcük listeleri ai'daki `terms.json` ile eşittir (birim testi denetler).
import { type AiUsage, readUsage } from './ai-client.js';
import type { Schemas } from '@travel/contract';
import { formatDuration } from './parse-mapping.js';

type Plan = Schemas['PlanSuggestion'];

export const FACT_KEYS = [
  'driveMinutes',
  'tempMax',
  'tempMin',
  'rainChance',
  'pricePerPersonRange',
  'totalRange',
  'nights',
  'headcount',
  'license',
] as const;
export type FactKey = (typeof FACT_KEYS)[number];
export type NameKey = 'name' | 'region';
export const WARNING_TEXT = {
  storm: 'fırtına riski var',
  heavy_rain: 'yoğun yağış bekleniyor',
  strong_wind: 'kuvvetli rüzgâr bekleniyor',
  weather_low_confidence: 'hava tahmini kesin değil',
  price_stale: 'fiyat bilgisi güncel olmayabilir',
  drive_time_approximate: 'yol süresi yaklaşık',
  pet_policy_unverified: 'evcil hayvan kuralı doğrulanmadı',
} as const;
export type WarningKey = keyof typeof WARNING_TEXT;
export type WeatherClass = 'sunny' | 'cloudy' | 'rain_risk' | 'storm' | 'unknown';

/** Modele giden olgular (ai `NarrationFacts` ile birebir). */
export interface NarrationFacts {
  category: 'accommodation' | 'activity';
  subtype: string | null;
  dayTrip: boolean;
  tags: string[];
  weather: WeatherClass;
  lowConfidence: boolean;
  activities: string[];
  food: string[];
  facts: FactKey[];
  names: NameKey[];
  warnings: WarningKey[];
}

interface Rendered {
  text: string;
  /** R2 kaynak kümesine giren normal biçimli sayılar (ör. `try:2400`, `min:95`). */
  numbers: string[];
  /** Belge numarası gibi birebir dize; R2 bunu sayı olarak okumaz. */
  literal?: true;
}

export interface Narration {
  facts: NarrationFacts;
  values: Partial<Record<FactKey, Rendered>>;
  names: Partial<Record<NameKey, string>>;
  template: string;
}

export type RejectReason = 'UNKNOWN_FACT_REF' | 'NUMERIC_MISMATCH' | 'FORBIDDEN_TERM' | 'LENGTH';

// --- Sözcük listeleri (ai terms.json sürüm 1) ---------------------------------------------------------------

export const TERMS = {
  version: 1,
  forbidden: {
    prefixes: ['paket', 'garanti', 'rezerv', 'müsait', 'indirim', 'kampanya', 'fırsat', 'ödeme', 'satın al', 'en ucuz', 'en uygun fiyat', 'en iyi fiyat', 'yer ayırt'],
    phrases: ['her şey dahil', 'boş yer', 'yer var', 'resmî uyarı', 'resmi uyarı'],
  },
  numberWords: {
    roots: ['sıfır', 'iki', 'üç', 'dört', 'beş', 'yedi', 'sekiz', 'dokuz', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan', 'milyon', 'milyar', 'yarım', 'buçuk', 'çeyrek', 'düzine'],
    suffixes: ['', 'i', 'ı', 'u', 'ü', 'si', 'sı', 'su', 'sü', 'nci', 'ncı', 'ncu', 'ncü', 'inci', 'ıncı', 'uncu', 'üncü', 'er', 'ar', 'şer', 'şar', 'li', 'lı', 'lu', 'lü', 'lik', 'lık', 'luk', 'lük', 'de', 'da', 'te', 'ta', 'den', 'dan', 'ten', 'tan', 'e', 'a', 'ye', 'ya', 'ler', 'lar', 'lerce', 'larca', 'le', 'la', 'yle', 'yla'],
    ambiguous: ['on', 'altı', 'yüz', 'bin'],
    ambiguousSuffixes: ['', 'uncu', 'ıncı', 'üncü', 'ncu', 'ncı', 'ncü', 'ar', 'er', 'şar', 'şer', 'de', 'da', 'lerce', 'larca'],
  },
  properNouns: ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar', 'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık', 'Türkiye'],
};

const NUMBER_WORDS = new Set([
  ...TERMS.numberWords.roots.flatMap((r) => TERMS.numberWords.suffixes.map((s) => r + s)),
  ...TERMS.numberWords.ambiguous.flatMap((r) => TERMS.numberWords.ambiguousSuffixes.map((s) => r + s)),
]);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FORBIDDEN = [
  ...TERMS.forbidden.prefixes.map((p) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(p)}`, 'u')),
  ...TERMS.forbidden.phrases.map((p) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(p)}(?![\\p{L}\\p{N}])`, 'u')),
];
const lower = (s: string) => s.toLocaleLowerCase('tr-TR');

// --- Biçimlendiriciler (R1) ve çıkarıcı (R2) ------------------------------------------------------------------

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const tl = (kurus: number) => Math.round(kurus / 100);

function money(range: Schemas['MoneyRange']): Rendered {
  const a = tl(range.minKurus);
  const b = tl(range.maxKurus);
  if (a === b) return { text: `${group(a)} TL`, numbers: [`try:${a}`] };
  return { text: `${group(a)}–${group(b)} TL`, numbers: [`try:${a}`, `try:${b}`] };
}

const duration = (m: number): Rendered => ({ text: formatDuration(m), numbers: [`min:${m}`] });
const temp = (c: number): Rendered => ({ text: `${Math.round(c)} °C`, numbers: [`temp:${Math.round(c)}`] });

const NUM = String.raw`\d{1,3}(?:\.\d{3})+|\d+`;
const NB = String.raw`(?<![\p{L}\p{N}.,])`;
const NA = String.raw`(?![\p{L}\p{N}])`;
const toInt = (s: string) => Number(s.replaceAll('.', ''));

/** Metindeki sayı ifadelerini normal biçime çevirir. Tanınmayan rakam `bare:` olur (hiçbir kaynakla eşleşmez). */
export function extractNumbers(input: string): string[] {
  let text = input;
  const out: string[] = [];
  const take = (re: RegExp, f: (m: RegExpExecArray) => string[]) => {
    text = text.replace(re, (...args: unknown[]) => {
      const groups = args.slice(0, -2) as string[];
      const m = Object.assign(groups, { index: 0, input: '' }) as unknown as RegExpExecArray;
      out.push(...f(m));
      return ' '.repeat(groups[0]!.length);
    });
  };
  take(new RegExp(`${NB}(${NUM})\\s?[–-]\\s?(${NUM})\\s?(?:TL|₺)${NA}`, 'gu'), (m) => [`try:${toInt(m[1]!)}`, `try:${toInt(m[2]!)}`]);
  take(new RegExp(`₺\\s?(${NUM})(?:\\s?[–-]\\s?₺?\\s?(${NUM}))?${NA}`, 'gu'), (m) =>
    m[2] === undefined ? [`try:${toInt(m[1]!)}`] : [`try:${toInt(m[1]!)}`, `try:${toInt(m[2])}`],
  );
  take(new RegExp(`${NB}(\\d+)\\s?bin\\s?(?:TL|₺)${NA}`, 'gu'), (m) => [`try:${Number(m[1]) * 1000}`]);
  take(new RegExp(`${NB}(${NUM})\\s?(?:TL|₺)${NA}`, 'gu'), (m) => [`try:${toInt(m[1]!)}`]);
  take(new RegExp(`${NB}(\\d+)\\s?(?:sa|saat)(?:\\s(\\d+)\\s?(?:dk|dakika))?${NA}`, 'gu'), (m) => [
    `min:${Number(m[1]) * 60 + Number(m[2] ?? 0)}`,
  ]);
  take(new RegExp(`${NB}(\\d+)\\s?(?:dk|dakika)${NA}`, 'gu'), (m) => [`min:${Number(m[1])}`]);
  take(new RegExp(`(?<![\\p{L}\\p{N}.,])(-?\\d+)\\s?(?:°\\s?C|°|derece)`, 'gu'), (m) => [`temp:${Number(m[1])}`]);
  take(/%\s?(\d+)(?![\p{N}])/gu, (m) => [`pct:${Number(m[1])}`]);
  take(new RegExp(`${NB}(\\d+)\\s?gece${NA}`, 'gu'), (m) => [`night:${Number(m[1])}`]);
  take(new RegExp(`${NB}(\\d+)\\s?kişi${NA}`, 'gu'), (m) => [`person:${Number(m[1])}`]);
  for (const m of text.matchAll(/\p{N}+/gu)) out.push(`bare:${m[0]}`);
  return out;
}

function hasNumberWord(text: string): boolean {
  for (const m of lower(text).matchAll(/\p{L}+/gu)) if (NUMBER_WORDS.has(m[0])) return true;
  return false;
}

// --- Olgular -------------------------------------------------------------------------------------------------

const CODE = /^[a-z_]{2,40}$/;
const codes = (xs: (string | null | undefined)[], max: number) =>
  [...new Set(xs.filter((x): x is string => typeof x === 'string' && CODE.test(x)))].slice(0, max);

export function weatherClass(plan: Plan): WeatherClass {
  const w = plan.weather;
  if (!['available', 'stale', 'partial'].includes(w.status) || w.days.length === 0) return 'unknown';
  const warn = new Set(plan.warnings.map((x) => x.code));
  const alerts = new Set(w.days.flatMap((d) => d.alerts));
  if (warn.has('storm') || alerts.has('thunderstorm')) return 'storm';
  if (warn.has('heavy_rain') || alerts.has('heavy_rain') || Math.max(...w.days.map((d) => d.precipProbabilityPct)) >= 50) {
    return 'rain_risk';
  }
  const conditions = w.days.map((d) => d.conditionCode);
  return conditions.every((c) => c !== undefined && c <= 1) ? 'sunny' : 'cloudy';
}

const WEATHER_TEXT: Record<WeatherClass, string> = {
  sunny: 'güneşli',
  cloudy: 'bulutlu',
  rain_risk: 'yağış ihtimali var',
  storm: 'fırtına riski',
  unknown: 'tahmin yok',
};

/** PlanSuggestion → olgular, değerler ve şablon. `tagLabels`: yayındaki etiket adları (yalnız şablon için). */
export function buildNarration(plan: Plan, tagLabels: ReadonlyMap<string, string>): Narration {
  const stay = plan.accommodation;
  const lead = stay?.place ?? plan.activities[0]?.place ?? null;
  const values: Partial<Record<FactKey, Rendered>> = {};
  if (plan.travel.driveMinutes > 0) values.driveMinutes = duration(plan.travel.driveMinutes);
  const wx = weatherClass(plan);
  if (wx !== 'unknown') {
    values.tempMax = temp(Math.max(...plan.weather.days.map((d) => d.tempMaxC)));
    values.tempMin = temp(Math.min(...plan.weather.days.map((d) => d.tempMinC)));
    const rain = Math.max(...plan.weather.days.map((d) => d.precipProbabilityPct));
    values.rainChance = { text: `%${rain}`, numbers: [`pct:${rain}`] };
  }
  if (plan.cost.perPerson) values.pricePerPersonRange = money(plan.cost.perPerson);
  if (plan.cost.total) values.totalRange = money(plan.cost.total);
  if (stay) values.nights = { text: `${stay.nights} gece`, numbers: [`night:${stay.nights}`] };
  values.headcount = { text: `${plan.cost.headcount} kişi`, numbers: [`person:${plan.cost.headcount}`] };
  const licenseNumber = stay?.place.license?.licenseNumber;
  if (licenseNumber) values.license = { text: licenseNumber, numbers: [], literal: true };

  const names: Partial<Record<NameKey, string>> = { region: plan.region.name };
  if (lead) names.name = lead.name;
  const warningCodes = new Set<string>(plan.warnings.map((w) => w.code));
  const warnings = (Object.keys(WARNING_TEXT) as WarningKey[]).filter((k) => warningCodes.has(k));

  const facts: NarrationFacts = {
    category: stay ? 'accommodation' : 'activity',
    subtype: lead?.subtype && CODE.test(lead.subtype) ? lead.subtype : null,
    dayTrip: stay === null,
    tags: codes(lead?.tags ?? [], 12),
    weather: wx,
    lowConfidence: plan.weather.lowConfidence,
    activities: codes(plan.activities.map((a) => a.place.subtype), 3),
    food: codes(plan.food.map((f) => f.place.subtype), 3),
    facts: FACT_KEYS.filter((k) => values[k] !== undefined),
    names: (['name', 'region'] as const).filter((k) => names[k] !== undefined),
    warnings,
  };

  const parts: string[] = [];
  if (names.name) parts.push(names.name);
  parts.push(names.region!);
  if (values.driveMinutes) parts.push(`yol ${values.driveMinutes.text}`);
  parts.push(`hava: ${WEATHER_TEXT[wx]}${values.tempMax ? `, en yüksek ${values.tempMax.text}` : ''}`);
  if (values.pricePerPersonRange) parts.push(`kişi başı tahmini ${values.pricePerPersonRange.text}`);
  const labels = facts.tags.map((t) => tagLabels.get(t)).filter((x): x is string => x !== undefined);
  if (labels.length > 0) parts.push(`öne çıkanlar: ${labels.slice(0, 5).join(', ')}`);
  if (warnings.length > 0) parts.push(`dikkat: ${warnings.map((w) => WARNING_TEXT[w]).join(', ')}`);
  const template = `${parts.join(' · ')}.`.slice(0, 2000);
  return { facts, values, names, template };
}

// --- R1–R4 -------------------------------------------------------------------------------------------------

const PLACEHOLDER = /\{\{([FPW]):([A-Za-z_]{1,30})\}\}/g;

export interface RenderedSentence {
  text: string;
  /** Özel ad aralıkları: R2 ve R3 bu aralıkları okumaz (tesis adında "Paket" ya da rakam geçebilir). */
  nameSpans: [number, number][];
  literals: string[];
  references: string[];
}

/** R1: yer tutucuları doldurur. Bilinmeyen kimlik ya da kalan süslü ayraç → null (`UNKNOWN_FACT_REF`). */
export function renderSentence(sentence: string, n: Narration): RenderedSentence | null {
  let text = '';
  let last = 0;
  const nameSpans: [number, number][] = [];
  const literals: string[] = [];
  const references: string[] = [];
  for (const m of sentence.matchAll(PLACEHOLDER)) {
    const [whole, kind, key] = m as unknown as [string, 'F' | 'P' | 'W', string];
    text += sentence.slice(last, m.index);
    last = m.index + whole.length;
    let value: string | undefined;
    if (kind === 'F' && (n.facts.facts as string[]).includes(key)) {
      const v = n.values[key as FactKey]!;
      value = v.text;
      if (v.literal) literals.push(v.text);
      references.push(key);
    } else if (kind === 'P' && (n.facts.names as string[]).includes(key)) {
      value = n.names[key as NameKey];
      if (value !== undefined) nameSpans.push([text.length, text.length + value.length]);
    } else if (kind === 'W' && (n.facts.warnings as string[]).includes(key)) {
      value = WARNING_TEXT[key as WarningKey];
    }
    if (value === undefined) return null;
    text += value;
  }
  text += sentence.slice(last);
  if (/[{}]/.test(blank(text, nameSpans, []))) return null;
  return { text, nameSpans, literals, references };
}

/** Konumlar UTF-16 birimidir (renderSentence ile aynı); aralıklar ve birebir dizeler boşlukla örtülür. */
function blank(text: string, spans: [number, number][], literals: string[]): string {
  let out = text;
  for (const [a, b] of spans) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b);
  for (const lit of literals) out = out.split(lit).join(' '.repeat(lit.length));
  return out;
}

/** Şablon ve cümle için kaynak sayı kümesi. */
export function sourceNumbers(n: Narration): Set<string> {
  return new Set(Object.values(n.values).flatMap((v) => v.numbers));
}

/** R2–R4. Geçerse boş liste. */
export function checkRendered(r: Pick<RenderedSentence, 'text' | 'nameSpans' | 'literals'>, sources: Set<string>, maxLength = 600): RejectReason[] {
  const reasons: RejectReason[] = [];
  const plain = blank(r.text, r.nameSpans, r.literals);
  if (extractNumbers(plain).some((x) => !sources.has(x)) || hasNumberWord(plain)) reasons.push('NUMERIC_MISMATCH');
  const folded = lower(plain);
  if (FORBIDDEN.some((re) => re.test(folded))) reasons.push('FORBIDDEN_TERM');
  if (r.text.length === 0 || r.text.length > maxLength) reasons.push('LENGTH');
  return reasons;
}

/** Şablonun kendi denetimi: ad aralıkları ve belge numarası hariç tutulur. */
export function templateSpans(n: Narration): RenderedSentence {
  const nameSpans: [number, number][] = [];
  for (const name of [n.names.name, n.names.region]) {
    if (name === undefined) continue;
    let from = 0;
    for (;;) {
      const at = n.template.indexOf(name, from);
      if (at < 0) break;
      nameSpans.push([at, at + name.length]);
      from = at + name.length;
    }
  }
  return { text: n.template, nameSpans, literals: [], references: [] };
}

// --- ai yanıt zarfı -----------------------------------------------------------------------------------------

export type NarrateEnvelope = (
  | { status: 'ok'; sentences: string[]; promptVersion: string; model: string }
  | { status: 'rejected'; layer: string; reasons: string[]; sentenceIndex: number | null; promptVersion: string; model: string }
) & { usage?: AiUsage };

const V_REASONS = new Set([
  'LENGTH',
  'FORMAT_VIOLATION',
  'ACTIVE_CONTENT',
  'UNKNOWN_FACT_REF',
  'NUMERIC_IN_TEXT',
  'FORBIDDEN_TERM',
  'UNKNOWN_ENTITY',
  'LANGUAGE',
  'MISSING_REQUIRED_WARNING',
]);
const META = ['promptVersion', 'snapshotVersion', 'model', 'usage'];

/** ai `/internal/v1/narrate` yanıtını bütünüyle doğrular; biçim tutmazsa null (anlatım şablona döner). */
const usageOf = (b: Record<string, unknown>): { usage?: AiUsage } => {
  const usage = readUsage(b.usage);
  return usage ? { usage } : {};
};

export function readNarrateEnvelope(body: unknown): NarrateEnvelope | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const meta =
    typeof b.promptVersion === 'string' &&
    /^[a-z0-9.-]{1,40}$/.test(b.promptVersion) &&
    typeof b.snapshotVersion === 'string' &&
    /^[0-9a-f]{16}$/.test(b.snapshotVersion) &&
    typeof b.model === 'string' &&
    /^[A-Za-z0-9._-]{1,60}$/.test(b.model) &&
    typeof b.usage === 'object' &&
    b.usage !== null;
  if (!meta) return null;
  const keys = Object.keys(b).sort().join(',');
  if (b.status === 'ok') {
    if (keys !== [...META, 'status', 'sentences'].sort().join(',')) return null;
    const s = b.sentences;
    if (!Array.isArray(s) || s.length < 1 || s.length > 3) return null;
    if (!s.every((x) => typeof x === 'string' && x.length >= 1 && x.length <= 300)) return null;
    return { status: 'ok', sentences: s as string[], promptVersion: b.promptVersion as string, model: b.model as string, ...usageOf(b) };
  }
  if (b.status === 'rejected') {
    if (keys !== [...META, 'status', 'rejection'].sort().join(',')) return null;
    const r = b.rejection as Record<string, unknown> | null;
    if (typeof r !== 'object' || r === null || Object.keys(r).sort().join(',') !== 'layer,reasons,sentenceIndex') return null;
    const okLayer = typeof r.layer === 'string' && /^V[1-7]$/.test(r.layer);
    const okReasons = Array.isArray(r.reasons) && r.reasons.length >= 1 && r.reasons.every((x) => typeof x === 'string' && V_REASONS.has(x));
    const okIndex = r.sentenceIndex === null || (Number.isInteger(r.sentenceIndex) && (r.sentenceIndex as number) >= 0 && (r.sentenceIndex as number) < 3);
    if (!okLayer || !okReasons || !okIndex) return null;
    return {
      status: 'rejected',
      layer: r.layer as string,
      reasons: r.reasons as string[],
      sentenceIndex: r.sentenceIndex as number | null,
      promptVersion: b.promptVersion as string,
      model: b.model as string,
      ...usageOf(b),
    };
  }
  return null;
}
