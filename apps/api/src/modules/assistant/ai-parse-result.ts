// `ai` servisinin ayrıştırma yanıtı ve `AiParseResult` v1 (42 §5). api bu yanıtı ikinci kez doğrular: model çıktısı
// ai'da kanıt kurallarından geçmiş olsa da güvenilmeyen veridir (AI-01, INP-01). Biçime uymayan yanıtın tamamı
// atılır ve istemci forma döner; alan alan "kurtarma" yapılmaz.
import { type AiUsage, readUsage } from './ai-client.js';
const TAGS = new Set([
  'lakeside', 'seaside', 'forest', 'mountain', 'river', 'waterfall', 'longoz',
  'quiet', 'lively', 'romantic', 'family', 'kids', 'stargazing',
  'pet_friendly', 'fireplace', 'hot_tub', 'pool', 'bbq', 'breakfast', 'kitchen', 'parking',
  'tent_pitch', 'caravan', 'electricity', 'shower_wc', 'campfire',
  'hiking', 'cycling', 'watersports', 'atv', 'paragliding', 'horse_riding', 'boat', 'snow',
  'accessible', 'vegetarian',
]);
const ACCOMMODATION = new Set(['bungalow', 'campsite', 'glamping', 'hotel', 'guesthouse', 'tiny_house']);
const AMBIGUITIES = new Set(['budget_basis', 'origin_multiple', 'date_conflict', 'party_split', 'drive_vs_distance']);
const NOT_UNDERSTOOD = new Set(['out_of_scope', 'unsupported_filter', 'special_category_masked', 'unclear', 'non_pilot_destination']);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVIDENCE = 80;
const MAX_TEXT = 200;

export type Ambiguity = 'budget_basis' | 'origin_multiple' | 'date_conflict' | 'party_split' | 'drive_vs_distance';
export type NotUnderstoodReason = 'out_of_scope' | 'unsupported_filter' | 'special_category_masked' | 'unclear' | 'non_pilot_destination';
interface EvInt {
  value: number | null;
  evidence: string | null;
}

export interface AiParseResult {
  timeWindow: {
    kind: 'preset' | 'holiday' | 'dates' | 'unspecified';
    preset: 'this_weekend' | 'next_weekend' | null;
    /** Tatil takvimi referans paketine girene kadar ai bu alanı her zaman boşaltır (E6). */
    holidayId: string | null;
    startDate: string | null;
    endDate: string | null;
    startTime: string | null;
    endTime: string | null;
    evidence: string | null;
  };
  origin: {
    kind: 'district' | 'saved_home' | 'saved_work' | 'current_location' | 'unresolved' | 'unspecified';
    districtId: string | null;
    placeText: string | null;
    evidence: string | null;
  };
  maxDrive: { value: number | null; unit: 'minute' | 'hour' | null; evidence: string | null };
  party: {
    total: EvInt;
    adults: EvInt;
    children: EvInt;
    pets: { present: boolean; count: number | null; size: 'small' | 'medium' | 'large' | null; evidence: string | null };
  };
  budget: { perPersonMaxTl: number | null; totalMaxTl: number | null; mode: 'strict' | 'flexible' | null; evidence: string | null };
  stay: { type: 'day_trip' | 'overnight' | null; nights: number | null; accommodationTypes: string[]; evidence: string | null };
  vibeTags: { tag: string; required: boolean; evidence: string }[];
  regionIds: string[];
  ambiguities: Ambiguity[];
  notUnderstood: { text: string; reason: NotUnderstoodReason }[];
  outOfScope: boolean;
}

export interface AiParseEnvelope {
  status: 'ok' | 'blocked';
  result: AiParseResult | null;
  inferred: string[];
  /** Kanıtı olmadığı için ai'ın attığı alan sayısı (adları okunmaz). */
  dropped: number;
  sensitiveOmitted: boolean;
  promptVersion: string;
  snapshotVersion: string;
  tagVocabularyVersion: number;
  /** ai'ın kullandığı model; api yapılandırmasındaki `AI_MODEL_ID` ile aynı olmalı (AI-03). */
  model: string;
  /** Gerçek kullanım; yoksa defter rezervasyon tutarını maliyet sayar. */
  usage?: AiUsage;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysExactly = (o: Obj, keys: string[]) => Object.keys(o).length === keys.length && keys.every((k) => k in o);
const isNullableString = (v: unknown, max: number) => v === null || (typeof v === 'string' && v.length <= max);
const isEvidence = (v: unknown) => v === null || (typeof v === 'string' && v.length >= 1 && v.length <= MAX_EVIDENCE);
const isIntOrNull = (v: unknown, lo: number, hi: number) => v === null || (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi);
const oneOf = (v: unknown, set: Set<string> | readonly unknown[]) =>
  set instanceof Set ? typeof v === 'string' && set.has(v) : set.includes(v);

function evInt(v: unknown, hi: number): boolean {
  return isObj(v) && keysExactly(v, ['value', 'evidence']) && isIntOrNull(v.value, 0, hi) && isEvidence(v.evidence);
}

function validResult(r: unknown): r is AiParseResult {
  if (!isObj(r)) return false;
  const keys = ['timeWindow', 'origin', 'maxDrive', 'party', 'budget', 'stay', 'vibeTags', 'regionIds', 'ambiguities', 'notUnderstood', 'outOfScope'];
  if (!keysExactly(r, keys)) return false;
  const tw = r.timeWindow;
  if (
    !isObj(tw) ||
    !keysExactly(tw, ['kind', 'preset', 'holidayId', 'startDate', 'endDate', 'startTime', 'endTime', 'evidence']) ||
    !oneOf(tw.kind, ['preset', 'holiday', 'dates', 'unspecified']) ||
    !oneOf(tw.preset, ['this_weekend', 'next_weekend', null]) ||
    !(tw.startDate === null || (typeof tw.startDate === 'string' && DATE.test(tw.startDate))) ||
    !(tw.endDate === null || (typeof tw.endDate === 'string' && DATE.test(tw.endDate))) ||
    !(tw.startTime === null || (typeof tw.startTime === 'string' && TIME.test(tw.startTime))) ||
    !(tw.endTime === null || (typeof tw.endTime === 'string' && TIME.test(tw.endTime))) ||
    !isNullableString(tw.holidayId, 60) ||
    !isEvidence(tw.evidence)
  ) {
    return false;
  }
  const o = r.origin;
  if (
    !isObj(o) ||
    !keysExactly(o, ['kind', 'districtId', 'placeText', 'evidence']) ||
    !oneOf(o.kind, ['district', 'saved_home', 'saved_work', 'current_location', 'unresolved', 'unspecified']) ||
    !(o.districtId === null || (typeof o.districtId === 'string' && UUID.test(o.districtId))) ||
    !isNullableString(o.placeText, MAX_TEXT) ||
    !isEvidence(o.evidence)
  ) {
    return false;
  }
  const md = r.maxDrive;
  if (
    !isObj(md) ||
    !keysExactly(md, ['value', 'unit', 'evidence']) ||
    !(md.value === null || (typeof md.value === 'number' && Number.isFinite(md.value) && md.value > 0 && md.value <= 10_000)) ||
    !oneOf(md.unit, ['minute', 'hour', null]) ||
    !isEvidence(md.evidence)
  ) {
    return false;
  }
  const p = r.party;
  if (!isObj(p) || !keysExactly(p, ['total', 'adults', 'children', 'pets'])) return false;
  if (!evInt(p.total, 999) || !evInt(p.adults, 999) || !evInt(p.children, 999)) return false;
  const pets = p.pets;
  if (
    !isObj(pets) ||
    !keysExactly(pets, ['present', 'count', 'size', 'evidence']) ||
    typeof pets.present !== 'boolean' ||
    !isIntOrNull(pets.count, 0, 999) ||
    !oneOf(pets.size, ['small', 'medium', 'large', null]) ||
    !isEvidence(pets.evidence)
  ) {
    return false;
  }
  const b = r.budget;
  if (
    !isObj(b) ||
    !keysExactly(b, ['perPersonMaxTl', 'totalMaxTl', 'mode', 'evidence']) ||
    !isIntOrNull(b.perPersonMaxTl, 1, 100_000_000) ||
    !isIntOrNull(b.totalMaxTl, 1, 100_000_000) ||
    !oneOf(b.mode, ['strict', 'flexible', null]) ||
    !isEvidence(b.evidence)
  ) {
    return false;
  }
  const s = r.stay;
  if (
    !isObj(s) ||
    !keysExactly(s, ['type', 'nights', 'accommodationTypes', 'evidence']) ||
    !oneOf(s.type, ['day_trip', 'overnight', null]) ||
    !isIntOrNull(s.nights, 0, 99) ||
    !Array.isArray(s.accommodationTypes) ||
    s.accommodationTypes.length > 6 ||
    !s.accommodationTypes.every((t) => oneOf(t, ACCOMMODATION)) ||
    !isEvidence(s.evidence)
  ) {
    return false;
  }
  if (
    !Array.isArray(r.vibeTags) ||
    r.vibeTags.length > 8 ||
    !r.vibeTags.every(
      (t) => isObj(t) && keysExactly(t, ['tag', 'required', 'evidence']) && oneOf(t.tag, TAGS) && typeof t.required === 'boolean' && isEvidence(t.evidence) && t.evidence !== null,
    )
  ) {
    return false;
  }
  if (!Array.isArray(r.regionIds) || r.regionIds.length > 3 || !r.regionIds.every((id) => typeof id === 'string' && UUID.test(id))) return false;
  if (!Array.isArray(r.ambiguities) || r.ambiguities.length > 5 || !r.ambiguities.every((a) => oneOf(a, AMBIGUITIES))) return false;
  if (
    !Array.isArray(r.notUnderstood) ||
    r.notUnderstood.length > 10 ||
    !r.notUnderstood.every((n) => isObj(n) && keysExactly(n, ['text', 'reason']) && typeof n.text === 'string' && n.text.length <= MAX_TEXT && oneOf(n.reason, NOT_UNDERSTOOD))
  ) {
    return false;
  }
  return typeof r.outOfScope === 'boolean';
}

/** Yanıtın tamamı biçime uyuyorsa okunmuş zarf, değilse null. */
export function readParseEnvelope(body: unknown): AiParseEnvelope | null {
  if (!isObj(body)) return null;
  const { status, result } = body;
  if (status !== 'ok' && status !== 'blocked') return null;
  if (status === 'ok' ? !validResult(result) : result !== null) return null;
  const inferred = body.inferred;
  if (!Array.isArray(inferred) || inferred.length > 10 || !inferred.every((x) => typeof x === 'string' && x.length <= 40)) return null;
  if (typeof body.sensitiveOmitted !== 'boolean') return null;
  if (typeof body.promptVersion !== 'string' || !/^[a-z0-9.-]{1,40}$/.test(body.promptVersion)) return null;
  if (typeof body.snapshotVersion !== 'string' || !/^[0-9a-f]{16}$/.test(body.snapshotVersion)) return null;
  if (!Number.isInteger(body.tagVocabularyVersion)) return null;
  if (typeof body.model !== 'string' || !/^[A-Za-z0-9._-]{1,60}$/.test(body.model)) return null;
  const usage = readUsage(body.usage);
  return {
    status,
    result: status === 'ok' ? (result as AiParseResult) : null,
    inferred: inferred as string[],
    dropped: Array.isArray(body.dropped) ? body.dropped.length : 0,
    sensitiveOmitted: body.sensitiveOmitted,
    promptVersion: body.promptVersion,
    snapshotVersion: body.snapshotVersion,
    tagVocabularyVersion: body.tagVocabularyVersion as number,
    model: body.model,
    ...(usage ? { usage } : {}),
  };
}
