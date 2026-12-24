// A-22 Aday tesisler (ADM-17): saf kurallar. Form metinleri sunucunun beklediği biçime burada çevrilir; karar her zaman
// sunucudadır. lib/candidates.test.ts denetler.
import type { AdminPlace, ImportRule, ImportRuleInput, ImportRulePatch, PlaceCandidate } from './api';
import { EMPTY_PLACE, type PlaceForm } from './catalog.ts';

export const CANDIDATE_TABS = ['adaylar', 'kurallar', 'calismalar'] as const;
export type CandidateTab = (typeof CANDIDATE_TABS)[number];

export type CandidateStatus = PlaceCandidate['status'];
export const CANDIDATE_STATUSES: readonly CandidateStatus[] = ['new', 'duplicate', 'converted', 'rejected'];
export const CANDIDATE_TONE: Record<CandidateStatus, 'info' | 'warn' | 'pos' | 'neutral'> = { new: 'info', duplicate: 'warn', converted: 'pos', rejected: 'neutral' };

export type RunStatus = NonNullable<ImportRule['lastRun']>['status'];
export const RUN_STATUSES: readonly RunStatus[] = ['ok', 'nochange', 'no_source', 'failed'];
export const RUN_TONE: Record<RunStatus, 'pos' | 'neutral' | 'warn' | 'neg'> = { ok: 'pos', nochange: 'neutral', no_source: 'warn', failed: 'neg' };

export const REJECT_REASONS = ['closed', 'wrong_category', 'out_of_scope', 'already_listed', 'not_found', 'other'] as const;
export const EVERY_HOURS: readonly number[] = [6, 24, 72, 168, 720];
export const LIMITS = { codes: 20, words: 10, maxPerRun: 100, radiusKm: 100 } as const;

const CODE = /^[a-z0-9_]{2,60}$/;

/** `Camp Ground` → `camp_ground`; kod biçimine uymuyorsa `null`. */
export function codeValue(raw: string): string | null {
  const code = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return CODE.test(code) ? code : null;
}

/** Kaynağın üst başlıkları: listede asıl türün yanında yer kaplamaz; kural yazarken seçilebilir. */
const GENERAL: ReadonlySet<string> = new Set(['travel_and_transportation', 'accommodation', 'lodging', 'arts_and_entertainment', 'sports_and_recreation', 'food_and_drink']);
export function mainCodes(codes: readonly string[]): readonly string[] {
  const own = codes.filter((c) => !GENERAL.has(c));
  return own.length > 0 ? own : codes.slice(-1);
}

/** Virgül ya da satırla ayrılmış kelimeler. `bad`: en az iki harf ya da rakam içermeyen ilk parça. */
export function wordItems(raw: string): { words: string[]; bad: string | null } {
  const words: string[] = [];
  for (const part of raw.split(/[\n,;]+/).map((x) => x.trim().replace(/\s+/g, ' ')).filter((x) => x !== '')) {
    if (part.length > 40 || (part.match(/[\p{L}\p{N}]/gu) ?? []).length < 2) return { words, bad: part };
    if (!words.some((w) => w.toLocaleLowerCase('tr') === part.toLocaleLowerCase('tr'))) words.push(part);
  }
  return { words, bad: null };
}

/** Tam sayı girişi; aralık dışıysa ya da okunamıyorsa `null`. */
export function wholeNumber(raw: string, min: number, max: number): number | null {
  if (!/^\d{1,4}$/.test(raw.trim())) return null;
  const n = Number(raw);
  return n >= min && n <= max ? n : null;
}

export interface RuleForm {
  name: string;
  source: string;
  regionId: string;
  category: string;
  codes: string[];
  radiusKm: string;
  minConfidence: string;
  requireContact: boolean;
  requiredWords: string;
  bannedWords: string;
  maxPerRun: string;
  everyHours: string;
  active: boolean;
}

/** Yeni kural kapalı doğar: önce elle çalıştırılıp sonucu görülür, sonra zamanlaması açılır. */
export const ruleForm = (x: ImportRule | null, source = ''): RuleForm => ({
  name: x?.name ?? '',
  source: x?.source ?? source,
  regionId: x?.regionId ?? '',
  category: x?.category ?? '',
  codes: [...(x?.codes ?? [])],
  radiusKm: x?.radiusKm == null ? '' : String(x.radiusKm),
  minConfidence: String(Math.round((x?.minConfidence ?? 0.6) * 100)),
  requireContact: x?.requireContact ?? false,
  requiredWords: (x?.requiredWords ?? []).join(', '),
  bannedWords: (x?.bannedWords ?? []).join(', '),
  maxPerRun: String(x?.maxPerRun ?? 20),
  everyHours: String(x?.everyHours ?? 24),
  active: x?.active ?? false,
});

export type RuleIssue = 'required' | 'name' | 'codes' | 'codesMany' | 'radius' | 'percent' | 'max' | 'word' | 'wordsMany';

/** Form → istek gövdesi. Hatalı alan varsa `body` boştur ve her alanın ilk sorunu `issues` içindedir. */
export function ruleBody(f: RuleForm): { body: ImportRuleInput | null; issues: Partial<Record<keyof RuleForm, RuleIssue>> } {
  const issues: Partial<Record<keyof RuleForm, RuleIssue>> = {};
  const name = f.name.trim();
  if (name.length < 2) issues.name = 'name';
  for (const key of ['source', 'regionId', 'category'] as const) if (f[key] === '') issues[key] = 'required';
  if (f.codes.length === 0) issues.codes = 'codes';
  else if (f.codes.length > LIMITS.codes) issues.codes = 'codesMany';
  const radiusKm = f.radiusKm.trim() === '' ? null : wholeNumber(f.radiusKm, 1, LIMITS.radiusKm);
  if (f.radiusKm.trim() !== '' && radiusKm === null) issues.radiusKm = 'radius';
  const percent = wholeNumber(f.minConfidence, 0, 100);
  if (percent === null) issues.minConfidence = 'percent';
  const maxPerRun = wholeNumber(f.maxPerRun, 1, LIMITS.maxPerRun);
  if (maxPerRun === null) issues.maxPerRun = 'max';
  const required = wordItems(f.requiredWords);
  const banned = wordItems(f.bannedWords);
  for (const [key, list] of [['requiredWords', required], ['bannedWords', banned]] as const) {
    if (list.bad !== null) issues[key] = 'word';
    else if (list.words.length > LIMITS.words) issues[key] = 'wordsMany';
  }
  if (Object.keys(issues).length > 0 || percent === null || maxPerRun === null) return { body: null, issues };
  return {
    body: {
      name, source: f.source, regionId: f.regionId, radiusKm, category: f.category as ImportRuleInput['category'], codes: f.codes, minConfidence: percent / 100,
      requireContact: f.requireContact, requiredWords: required.words, bannedWords: banned.words, maxPerRun, everyHours: Number(f.everyHours), active: f.active,
    },
    issues,
  };
}

/** Yalnız değişen alanlar; hiçbiri değişmediyse `null`. */
export function rulePatch(before: ImportRule, body: ImportRuleInput): ImportRulePatch | null {
  const old = before as unknown as Record<string, unknown>;
  const changed = Object.entries(body).filter(([k, v]) => JSON.stringify(old[k]) !== JSON.stringify(v));
  return changed.length === 0 ? null : { ...(Object.fromEntries(changed) as Partial<ImportRuleInput>), version: before.version };
}

/** Kaynaktaki site adresi dış veridir: yalnız http(s) bağlantı olur, ötekiler düz metin kalır. */
export function webAddress(raw: string | null): string | null {
  if (raw === null || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  return (u.protocol === 'https:' || u.protocol === 'http:') && u.username === '' && u.password === '' ? u.href : null;
}

/** Adaydan gelen ipuçlarıyla başlayan tesis formu. Kaynak bilgisi bilerek boştur: editör kendi doğruladığını yazar (İL-11). */
export const candidatePlaceForm = (c: PlaceCandidate): PlaceForm => ({ ...EMPTY_PLACE, name: c.name.slice(0, 120), lat: String(c.location.lat), lon: String(c.location.lon), addressText: (c.address ?? '').slice(0, 200) });
export const candidateHead = (c: PlaceCandidate): { regionId: string; category: AdminPlace['category'] } => ({ regionId: c.regionId, category: c.category });
/** Taslağa dönüşebilen aday: karar bekleyen ya da "tekrar" işaretli. */
export const convertible = (c: PlaceCandidate): boolean => c.status === 'new' || c.status === 'duplicate';
