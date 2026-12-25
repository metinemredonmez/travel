// `AiParseResult` → `RadarQueryDraft` + çipler: deterministik eşleme (PRD AI-01 AC1–AC3; 42 §5 "Deterministik
// eşleme", "Belirsizlik ve eksik alan davranışı", "Çip kuralları"; INP-01).
// - Saf fonksiyon: veritabanı okumaları (ilçe adı, kayıtlı çıkış noktaları, yayımlanmış bölge ve etiketler) çağıran
//   (tatil penceresi dahil) tarafından önceden yapılır; burada yalnız kural var, model çıktısı hiçbir sorguya ya da URL'ye girmez.
// - Model yalnız kanıtlı ara şemayı doldurur; sayı birimi çevirisi, yuvarlama, varsayılan, bölme ve sınır denetimi
//   burada yapılır. Aralık dışı değer sessizce kırpılmaz: alan taslağa girmez, hata çipi döner ve istemci "Ara"yı kapatır.
// - Son denetim Radar'ın kendi kurallarıyla (`normalizeQuery`): formla aynı iş kuralı, ikinci bir kopya yok.
// - Çip etiketleri düz metindir (WEB-01). Kanıt yalnız `source = ai` çipinde ve maskelenmiş metinden birebir parça.
import type { Schemas } from '@travel/contract';
import { normalizeQuery, zonedToUtc } from '../radar/index.js';
import type { AiParseResult, Ambiguity, NotUnderstoodReason } from './ai-parse-result.js';

export type RadarQueryDraft = Schemas['RadarQueryDraft'];
export type ParseChip = Schemas['ParseChip'];
export type Unparsed = Schemas['ParseResult']['unparsed'][number];

export interface ParseLookups {
  now: number;
  /** `origin.districtId` yayımlanmış bir ilçeyse adı; değilse null. */
  districtName: string | null;
  /** `timeWindow.holidayId` takvimde ve aranabilir bir tatilse penceresi; değilse null (RAD-13). */
  holiday: { name: string; start: number; end: number } | null;
  /** Kullanıcının kendi kayıtlı çıkış noktaları (anonimde boş). */
  savedOrigins: readonly { id: string; label: string }[];
  /** Yayımlanmış bölgeler: kimlik → ad. */
  regions: ReadonlyMap<string, string>;
  /** Yayındaki his etiketleri: kod → görünen ad. */
  tagLabels: ReadonlyMap<string, string>;
}

export interface MappedParse {
  query: RadarQueryDraft;
  chips: ParseChip[];
  unparsed: Unparsed[];
}

export const DEFAULT_DRIVE_MINUTES = 120;
export const DEFAULT_ADULTS = 2;
const MAX_CHIPS = 20;
const MAX_UNPARSED = 10;
const MAX_TAGS = 8;
const MAX_REGIONS = 5;
const MAX_PETS = 5;
const MAX_ADULTS = 20;
const MAX_CHILDREN = 10;
const MAX_PARTY = 20;
const MAX_BUDGET_KURUS = 10_000_000;
const HOME_LABELS = new Set(['ev', 'evim', 'ev adresi', 'ev adresim']);
const WORK_LABELS = new Set(['iş', 'işim', 'iş yeri', 'işyeri', 'iş yerim', 'işyerim', 'ofis', 'ofisim']);
const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const PET_SIZE = { small: 'küçük boy', medium: 'orta boy', large: 'büyük boy' } as const;
const ACCOMMODATION: Record<string, string> = {
  bungalow: 'bungalov',
  campsite: 'kamp alanı',
  glamping: 'glamping',
  hotel: 'otel',
  guesthouse: 'pansiyon',
  tiny_house: 'tiny house',
};
const UNPARSED_REASON: Record<NotUnderstoodReason, Unparsed['reason']> = {
  out_of_scope: 'out_of_scope',
  unsupported_filter: 'unsupported_filter',
  special_category_masked: 'sensitive_omitted',
  unclear: 'not_filterable',
  non_pilot_destination: 'non_pilot_destination',
};
const TL = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });

const fold = (s: string) => s.toLocaleLowerCase('tr-TR').trim().replace(/\s+/g, ' ');

function chip(
  pointer: string,
  label: string,
  source: 'ai' | 'default',
  evidence: string | null,
  severity: ParseChip['severity'] = 'info',
): ParseChip {
  const ev = source === 'ai' && evidence ? evidence.slice(0, 80) : null;
  return { pointer: pointer.slice(0, 64), label: label.slice(0, 80), source, evidence: ev, severity };
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h} sa ${m} dk`;
  return h > 0 ? `${h} sa` : `${m} dk`;
}

const dayLabel = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''}`;
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' });
/** "9–11 Mar", "31 Ara – 3 Oca". */
function rangeLabel(start: number, end: number): string {
  const [a, b] = [localDay.format(start), localDay.format(end)];
  if (a === b) return dayLabel(a);
  return a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8, 10))}–${dayLabel(b)}` : `${dayLabel(a)} – ${dayLabel(b)}`;
}
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

function timeWindow(r: AiParseResult, amb: Set<Ambiguity>, l: ParseLookups, chips: ParseChip[]): Schemas['TimeWindow'] {
  const tw = r.timeWindow;
  if (amb.has('date_conflict')) {
    chips.push(chip('/timeWindow', 'Bu hafta sonu (tarihler çelişiyordu)', 'default', null, 'warning'));
    return { preset: 'this_weekend' };
  }
  if (tw.kind === 'preset' && tw.preset !== null) {
    chips.push(chip('/timeWindow', tw.preset === 'this_weekend' ? 'Bu hafta sonu' : 'Gelecek hafta sonu', 'ai', tw.evidence));
    return { preset: tw.preset };
  }
  if (tw.kind === 'holiday' && l.holiday !== null) {
    chips.push(chip('/timeWindow', `${l.holiday.name}: ${rangeLabel(l.holiday.start, l.holiday.end)}`, 'ai', tw.evidence));
    return { start: iso(l.holiday.start), end: iso(l.holiday.end) };
  }
  if (tw.kind === 'dates' && tw.startDate !== null && tw.endDate !== null) {
    // Saat verilmediyse PRD §4.1 hazır seçimiyle aynı: 09:00 – 19:00 (Europe/Istanbul).
    const startTime = tw.startTime ?? '09:00';
    const endTime = tw.endTime ?? '19:00';
    const start = zonedToUtc(tw.startDate, Number(startTime.slice(0, 2)), Number(startTime.slice(3, 5)));
    const end = zonedToUtc(tw.endDate, Number(endTime.slice(0, 2)), Number(endTime.slice(3, 5)));
    chips.push(chip('/timeWindow', `${dayLabel(tw.startDate)} ${startTime} – ${dayLabel(tw.endDate)} ${endTime}`, 'ai', tw.evidence));
    return { start: iso(start), end: iso(end) };
  }
  chips.push(chip('/timeWindow', 'Bu hafta sonu', 'default', null));
  return { preset: 'this_weekend' };
}

function origin(r: AiParseResult, amb: Set<Ambiguity>, l: ParseLookups, chips: ParseChip[]): Schemas['OriginInput'] | undefined {
  const o = r.origin;
  switch (o.kind) {
    case 'district':
      if (o.districtId !== null && l.districtName !== null) {
        const multiple = amb.has('origin_multiple');
        const label = multiple ? `${l.districtName} (başka bir ilçe de olabilir)` : l.districtName;
        chips.push(chip('/origin', label, 'ai', o.evidence, multiple ? 'warning' : 'info'));
        return { districtId: o.districtId };
      }
      chips.push(chip('/origin', 'Çıkış noktası bulunamadı; listeden seç', 'ai', o.evidence, 'error'));
      return undefined;
    case 'saved_home':
    case 'saved_work': {
      const labels = o.kind === 'saved_home' ? HOME_LABELS : WORK_LABELS;
      const saved = l.savedOrigins.find((s) => labels.has(fold(s.label)));
      if (saved) {
        chips.push(chip('/origin', saved.label, 'ai', o.evidence));
        return { savedOriginId: saved.id };
      }
      const missing = o.kind === 'saved_home' ? 'Kayıtlı ev adresin yok' : 'Kayıtlı iş adresin yok';
      chips.push(chip('/origin', missing, 'ai', o.evidence, 'error'));
      return undefined;
    }
    case 'current_location':
      // LLM koordinat görmez; istemci çipteki düğmeyle cihaz konumu ister (42 §5).
      chips.push(chip('/origin', 'Bulunduğun konum: konum izni gerekli', 'ai', o.evidence, 'error'));
      return undefined;
    case 'unresolved':
      chips.push(chip('/origin', 'Çıkış noktası bulunamadı; listeden seç', 'ai', o.evidence, 'error'));
      return undefined;
    default: {
      // PRD §4.1: kayıtlı varsayılan çıkış noktası (varsa). Tek kayıt varsa o; yoksa ya da birden çoksa seçim gerekir.
      const only = l.savedOrigins.length === 1 ? l.savedOrigins[0] : undefined;
      if (only) {
        chips.push(chip('/origin', only.label, 'default', null));
        return { savedOriginId: only.id };
      }
      chips.push(chip('/origin', 'Çıkış noktasını seç', 'default', null, 'error'));
      return undefined;
    }
  }
}

function maxDrive(r: AiParseResult, chips: ParseChip[]): number | undefined {
  const md = r.maxDrive;
  if (md.value === null || md.unit === null) {
    chips.push(chip('/maxDriveMinutes', formatDuration(DEFAULT_DRIVE_MINUTES), 'default', null));
    return DEFAULT_DRIVE_MINUTES;
  }
  const minutes = md.unit === 'hour' ? md.value * 60 : md.value;
  if (!(minutes >= 30 && minutes <= 240)) {
    chips.push(chip('/maxDriveMinutes', 'Sürüş süresi 30 dk ile 4 sa arasında olmalı', 'ai', md.evidence, 'error'));
    return undefined;
  }
  const rounded = Math.round(minutes / 15) * 15;
  chips.push(chip('/maxDriveMinutes', `${rounded === minutes ? '' : '~'}${formatDuration(rounded)}`, 'ai', md.evidence));
  return rounded;
}

/** `persons`: kişi sayısı metinden geldiyse toplam; varsayılansa null (toplam bütçe bölünmez). */
function party(
  r: AiParseResult,
  amb: Set<Ambiguity>,
  inferred: ReadonlySet<string>,
  chips: ParseChip[],
): { party: Schemas['Party'] | undefined; persons: number | null } {
  const p = r.party;
  if (amb.has('party_split')) {
    const ev = p.total.evidence ?? p.adults.evidence ?? p.children.evidence;
    chips.push(chip('/party', 'Kişi sayıları çelişiyor; yetişkin ve çocuk sayısını seç', 'ai', ev, 'error'));
    return { party: undefined, persons: null };
  }
  const children = p.children.value ?? 0;
  let adults: number;
  let fromText = true;
  if (p.adults.value !== null) {
    adults = p.adults.value;
    chips.push(chip('/party/adults', `${adults} yetişkin`, 'ai', p.adults.evidence));
  } else if (p.total.value !== null) {
    adults = p.total.value - children;
    const mark = inferred.has('party.total') ? ' (çıkarım)' : '';
    if (adults >= 1) chips.push(chip('/party/adults', `${adults} yetişkin${mark}`, 'ai', p.total.evidence));
  } else {
    adults = DEFAULT_ADULTS;
    fromText = false;
    chips.push(chip('/party/adults', `${DEFAULT_ADULTS} yetişkin`, 'default', null));
  }
  if (adults < 1) {
    chips.push(chip('/party/adults', 'En az 1 yetişkin olmalı', 'ai', p.total.evidence ?? p.children.evidence, 'error'));
    return { party: undefined, persons: null };
  }
  if (adults > MAX_ADULTS || children > MAX_CHILDREN || adults + children > MAX_PARTY) {
    const ev = p.total.evidence ?? p.adults.evidence ?? p.children.evidence;
    chips.push(chip('/party', 'En çok 20 kişi (çocuk en çok 10) aranabilir', 'ai', ev, 'error'));
    return { party: undefined, persons: null };
  }
  const out: Schemas['Party'] = { adults };
  if (p.children.value !== null) {
    out.children = children;
    if (children > 0) chips.push(chip('/party/children', `${children} çocuk`, 'ai', p.children.evidence));
  }
  if (p.pets.present) {
    const count = p.pets.count ?? 1;
    if (count > MAX_PETS) {
      chips.push(chip('/party/pets', 'En çok 5 evcil hayvan seçilebilir', 'ai', p.pets.evidence, 'error'));
    } else if (count > 0) {
      const size = p.pets.size ?? 'medium';
      const sizeLabel = p.pets.size === null ? 'orta boy varsayıldı' : PET_SIZE[size];
      out.pets = { count, size };
      chips.push(chip('/party/pets', `${count} evcil hayvan (${sizeLabel})`, 'ai', p.pets.evidence, p.pets.size === null ? 'warning' : 'info'));
    }
  }
  return { party: out, persons: fromText ? adults + children : null };
}

function budget(r: AiParseResult, amb: Set<Ambiguity>, persons: number | null, chips: ParseChip[]): Schemas['Budget'] | undefined {
  const b = r.budget;
  if (b.perPersonMaxTl === null && b.totalMaxTl === null) return undefined;
  const mode = b.mode ?? 'flexible';
  const modeLabel = b.mode === null ? '(esnek, varsayılan)' : b.mode === 'strict' ? '(sıkı)' : '(esnek)';
  let perPersonTl: number;
  let label: string;
  let severity: ParseChip['severity'] = 'info';
  if (b.perPersonMaxTl !== null) {
    perPersonTl = b.perPersonMaxTl;
    label = `kişi başı ≤ ${TL.format(perPersonTl)} TL ${modeLabel}`;
  } else {
    const total = b.totalMaxTl as number;
    if (persons === null || persons < 1) {
      chips.push(chip('/budget', `toplam ${TL.format(total)} TL: kişi sayısını seç, bütçe eklenmedi`, 'ai', b.evidence, 'warning'));
      return undefined;
    }
    perPersonTl = Math.floor(total / persons);
    label = `toplam ${TL.format(total)} TL → kişi başı ≤ ${TL.format(perPersonTl)} TL`;
    if (amb.has('budget_basis')) severity = 'warning';
  }
  const kurus = perPersonTl * 100;
  if (kurus > MAX_BUDGET_KURUS) {
    chips.push(chip('/budget', 'Kişi başı bütçe en çok 100.000 TL olabilir', 'ai', b.evidence, 'error'));
    return undefined;
  }
  chips.push(chip('/budget', label, 'ai', b.evidence, severity));
  return { perPersonMaxKurus: kurus, mode };
}

function stay(r: AiParseResult, chips: ParseChip[]): Schemas['Stay'] | undefined {
  const s = r.stay;
  const types = [...new Set(s.accommodationTypes)] as NonNullable<Schemas['Stay']['accommodationTypes']>;
  if (s.type === null && types.length === 0) return undefined; // PRD §4.1 varsayılanı: fark etmez
  if (s.type === 'day_trip') {
    chips.push(chip('/stay', 'Günübirlik', 'ai', s.evidence));
    return { type: 'day_trip' };
  }
  // Konaklamalı ya da yalnız konaklama türü söylendi ("bungalov"): gece sayısı yoksa 1 gece varsayılır.
  const nights = s.nights ?? 1;
  if (nights < 1 || nights > 3) {
    chips.push(chip('/stay/nights', 'Gece sayısı 1 ile 3 arasında olmalı', 'ai', s.evidence, 'error'));
    return undefined;
  }
  const typeLabel = types.length > 0 ? ` · ${types.map((t) => ACCOMMODATION[t] ?? t).join(', ')}` : '';
  chips.push(chip('/stay', `${nights} gece${s.nights === null ? ' (varsayıldı)' : ''}${typeLabel}`, 'ai', s.evidence));
  return { type: 'overnight', nights, ...(types.length > 0 ? { accommodationTypes: types } : {}) };
}

function vibe(r: AiParseResult, l: ParseLookups, chips: ParseChip[]): Schemas['Vibe'] | undefined {
  const merged = new Map<string, { required: boolean; evidence: string }>();
  for (const t of r.vibeTags) {
    if (!l.tagLabels.has(t.tag)) continue; // sözlükten kalkmış etiket: atılır
    const prev = merged.get(t.tag);
    if (prev) prev.required ||= t.required;
    else if (merged.size < MAX_TAGS) merged.set(t.tag, { required: t.required, evidence: t.evidence });
  }
  if (merged.size === 0) return undefined;
  const tags = [...merged].map(([tag, v], i) => {
    chips.push(chip(`/vibe/tags/${i}`, `${l.tagLabels.get(tag) ?? tag}${v.required ? ' (şart)' : ''}`, 'ai', v.evidence));
    return { tag: tag as Schemas['VibeTag']['tag'], required: v.required };
  });
  return { tags };
}

function regions(r: AiParseResult, l: ParseLookups, chips: ParseChip[]): string[] | undefined {
  const ids = [...new Set(r.regionIds)].filter((id) => l.regions.has(id)).slice(0, MAX_REGIONS);
  if (ids.length === 0) return undefined;
  chips.push(chip('/regionIds', `Bölge: ${ids.map((id) => l.regions.get(id)).join(', ')}`, 'ai', null));
  return ids;
}

function unparsedItems(r: AiParseResult, amb: Set<Ambiguity>, sensitiveOmitted: boolean): Unparsed[] {
  const out: Unparsed[] = [];
  for (const n of r.notUnderstood) {
    const reason = UNPARSED_REASON[n.reason];
    if (reason === 'sensitive_omitted') continue; // tek öğe, metinsiz (aşağıda)
    out.push({ text: n.text === '' ? null : n.text.slice(0, 200), reason });
  }
  if (amb.has('drive_vs_distance') && !out.some((u) => u.reason === 'unsupported_filter')) {
    // Mesafe süreye çevrilmez: hız varsayımı uydurma olur (42 §5).
    out.push({ text: 'mesafe (km)', reason: 'unsupported_filter' });
  }
  if (sensitiveOmitted || r.notUnderstood.some((n) => n.reason === 'special_category_masked')) {
    out.unshift({ text: null, reason: 'sensitive_omitted' });
  }
  return out.slice(0, MAX_UNPARSED);
}

export function mapParseResult(
  r: AiParseResult,
  inferred: readonly string[],
  sensitiveOmitted: boolean,
  l: ParseLookups,
): MappedParse {
  if (r.outOfScope) {
    // E7: hiçbir alan kullanılmaz; "Bu isteği filtreye çeviremedim".
    const text = r.notUnderstood.find((n) => n.text !== '' && n.reason !== 'special_category_masked')?.text ?? null;
    const unparsed: Unparsed[] = [{ text: text === null ? null : text.slice(0, 200), reason: 'out_of_scope' }];
    if (sensitiveOmitted) unparsed.unshift({ text: null, reason: 'sensitive_omitted' });
    return { query: {}, chips: [], unparsed };
  }
  const amb = new Set(r.ambiguities);
  const chips: ParseChip[] = [];
  const query: RadarQueryDraft = {};
  query.timeWindow = timeWindow(r, amb, l, chips);
  const o = origin(r, amb, l, chips);
  if (o) query.origin = o;
  const drive = maxDrive(r, chips);
  if (drive !== undefined) query.maxDriveMinutes = drive;
  const p = party(r, amb, new Set(inferred), chips);
  if (p.party) query.party = p.party;
  const b = budget(r, amb, p.persons, chips);
  if (b) query.budget = b;
  const s = stay(r, chips);
  if (s) query.stay = s;
  const v = vibe(r, l, chips);
  if (v) query.vibe = v;
  const ids = regions(r, l, chips);
  if (ids) query.regionIds = ids;

  // Son denetim: formla aynı iş kuralları. Eksik zorunlu alan yalnız denetim için varsayılanla doldurulur.
  const check = normalizeQuery(
    {
      timeWindow: query.timeWindow,
      maxDriveMinutes: query.maxDriveMinutes ?? DEFAULT_DRIVE_MINUTES,
      party: query.party ?? { adults: DEFAULT_ADULTS },
      ...(query.budget ? { budget: query.budget } : {}),
      ...(query.stay ? { stay: query.stay } : {}),
      ...(query.vibe ? { vibe: query.vibe } : {}),
      ...(query.regionIds ? { regionIds: query.regionIds } : {}),
    },
    l.now,
  );
  if (!check.ok) {
    for (const e of check.errors) {
      if (chips.some((c) => c.severity === 'error' && c.pointer === e.pointer)) continue;
      chips.push(chip(e.pointer, e.detail, 'ai', null, 'error'));
    }
  }
  return { query, chips: capChips(chips), unparsed: unparsedItems(r, amb, sensitiveOmitted) };
}

/** En çok 20 çip; fazlası sondan atılır ama hata çipi atılmaz ("Ara" kapısı ona bağlı). */
function capChips(chips: ParseChip[]): ParseChip[] {
  const out = [...chips];
  for (let i = out.length - 1; out.length > MAX_CHIPS && i >= 0; i--) {
    if (out[i]?.severity !== 'error') out.splice(i, 1);
  }
  return out.slice(0, MAX_CHIPS);
}
