// Plan skoru (PRD §4.3; RAD-06 AC1–AC2, RAD-08 AC1). Saf: aynı girdi ve sıralama sürümü aynı sırayı üretir.
// `skor = 100 × Σ ağırlık · bileşen − cezalar`. Puanlar yüzdelik birimde tam sayıyla toplanır; böylece yanıttaki
// toplam, bileşen puanları toplamı eksi cezalara her zaman tam eşittir (RAD-08 AC1 testi).
// Ücretli etki yoktur (İL-06): girdilerde ticari anlaşma, affiliate ya da komisyon alanı bulunmaz.
import type { Schemas } from '@travel/contract';
import type { Ranking } from '../../platform/ranking.js';

/** Skor kurallarının sürümü (ağırlıklar `ranking_version`'da; bu sürüm kod kurallarını adlandırır). */
export const RADAR_SCORING_VERSION = 'rad-1';
/** Tazelik: SLA'yı aşan her alan için ceza (PRD §4.3, Ek A.6; Varsayım). */
export const FRESHNESS_FIELD_PENALTY = 0.2;

export interface ScoreInput {
  vibe: {
    /** "Tercih" işaretli etiketler. */
    preferred: string[];
    /** Planın (tesis, seçilen üniteler, yakındaki aktiviteler) etiketleri. */
    planTags: ReadonlySet<string>;
    /** Tesis verisinde bilinmeyen "şart" etiketi sayısı (evcil hayvan politikası dahil). */
    unknownRequired: number;
    /** Grup radarı: etiket başına oy (tercih eden üye sayısı; GRP-05 AC3). Yoksa her tercih eşit ağırlıkta. */
    votes?: ReadonlyMap<string, number>;
  };
  weather: {
    /** 0–1; hava yoksa ya da ufuk dışındaysa nötr. */
    component: number;
    /** 1 ya da düşük güven katsayısı. */
    weightFactor: number;
    storm: boolean;
  };
  /** Kişi başı tahmini tutar (aralığın ortası) ve bütçe; biri yoksa nötr. */
  budget: { perPersonMaxKurus: number | null; estimatePerPersonKurus: number | null };
  /** `value` grup radarında üye bazlı değerden hesaplanır (`groupDriveValue`); yoksa süre ve menzilden. */
  drive: { minutes: number; maxMinutes: number; value?: number };
  freshness: { staleFields: number };
}

export interface BaseScore {
  values: { vibe: number; weather: number; budget: number; drive: number; freshness: number };
  /** Yüzdelik puanlar (çeşitlilik hariç). */
  pointsH: { vibe: number; weather: number; budget: number; drive: number; freshness: number };
  penalties: Penalty[];
  weatherWeight: number;
  weatherWeightFactor: number;
  /** Çeşitlilik hariç toplam (yüzdelik); fırtına cezasıyla negatif olabilir (sıralamada 0'a kesilir). */
  baseH: number;
}

export interface Penalty {
  code: 'storm' | 'unknown_required_tag';
  pointsH: number;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
/** Değer × ağırlık × 100, yüzdelik birimde. */
const hundredths = (value: number, weight: number): number => Math.round(value * weight * 10_000);

export function vibeValue(preferred: string[], planTags: ReadonlySet<string>, votes?: ReadonlyMap<string, number>): number {
  if (preferred.length === 0) return 1;
  if (!votes) return preferred.filter((t) => planTags.has(t)).length / preferred.length;
  // Etiket oylarının ağırlıklı toplamı (GRP-05 AC3): karşılanan oy / toplam oy.
  const weight = (t: string) => votes.get(t) ?? 0;
  const total = preferred.reduce((sum, t) => sum + weight(t), 0);
  if (total === 0) return 1;
  return preferred.filter((t) => planTags.has(t)).reduce((sum, t) => sum + weight(t), 0) / total;
}

/** Esnek bütçe oranı: ≤ tam oran → 1, sıfır oranına kadar doğrusal azalır, ötesi 0; bütçe ya da tahmin yoksa nötr. */
export function budgetValue(ranking: Ranking, budget: ScoreInput['budget']): number {
  const p = ranking.params;
  if (budget.perPersonMaxKurus === null || budget.estimatePerPersonKurus === null) return p.budgetNeutral;
  if (budget.perPersonMaxKurus === 0) return budget.estimatePerPersonKurus === 0 ? 1 : 0;
  const ratio = budget.estimatePerPersonKurus / budget.perPersonMaxKurus;
  if (ratio <= p.budgetFullRatio) return 1;
  if (ratio >= p.budgetZeroRatio) return 0;
  return 1 - (ratio - p.budgetFullRatio) / (p.budgetZeroRatio - p.budgetFullRatio);
}

/**
 * Grup değeri (PRD §4.3, GRP-05 AC3): `w · min(yol_i) + (1 − w) · ortalama(yol_i)`, w = `groupDriveMinWeight`.
 * Menzil dışındaki üyenin değeri 0'dır (çoğunluğa uyan aday; AC4).
 */
export function groupDriveValue(ranking: Ranking, values: readonly number[]): number {
  if (values.length === 0) return 0;
  const w = ranking.params.groupDriveMinWeight;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return clamp01(w * Math.min(...values) + (1 - w) * mean);
}

/** Kısa yol tercih edilir: 1 − (süre / menzil)^üs. Yaklaşık sürede gevşek filtre menzili aşabilir; alt sınır 0. */
export function driveValue(ranking: Ranking, minutes: number, maxMinutes: number): number {
  return clamp01(1 - (minutes / maxMinutes) ** ranking.params.driveExponent);
}

export function baseScore(ranking: Ranking, input: ScoreInput): BaseScore {
  const w = ranking.weights;
  const p = ranking.params;
  const values = {
    vibe: round3(vibeValue(input.vibe.preferred, input.vibe.planTags, input.vibe.votes)),
    weather: round3(clamp01(input.weather.component)),
    budget: round3(budgetValue(ranking, input.budget)),
    drive: round3(input.drive.value ?? driveValue(ranking, input.drive.minutes, input.drive.maxMinutes)),
    freshness: round3(clamp01(1 - FRESHNESS_FIELD_PENALTY * input.freshness.staleFields)),
  };
  const weatherWeight = round3(w.weather * input.weather.weightFactor);
  const pointsH = {
    vibe: hundredths(values.vibe, w.vibe),
    weather: hundredths(values.weather, weatherWeight),
    budget: hundredths(values.budget, w.budget),
    drive: hundredths(values.drive, w.drive),
    freshness: hundredths(values.freshness, w.freshness),
  };
  const penalties: BaseScore['penalties'] = [];
  // Bilinmeyen şart etiketi his bileşenini azaltır, alt sınır 0 (PRD §4.3); ceza olarak ayrıca görünür.
  if (input.vibe.unknownRequired > 0) {
    const want = hundredths(p.unknownRequiredTagPenalty * input.vibe.unknownRequired, w.vibe);
    penalties.push({ code: 'unknown_required_tag', pointsH: Math.min(pointsH.vibe, want) });
  }
  if (input.weather.storm) penalties.push({ code: 'storm', pointsH: Math.round(p.stormPenaltyPoints * 100) });
  const sum = Object.values(pointsH).reduce((s, v) => s + v, 0);
  const pen = penalties.reduce((s, v) => s + v.pointsH, 0);
  return { values, pointsH, penalties, weatherWeight, weatherWeightFactor: input.weather.weightFactor, baseH: sum - pen };
}

export interface Rankable {
  placeId: string;
  regionId: string;
  districtId: string;
  subtype: string;
  base: BaseScore;
}

export interface Ranked<T extends Rankable> {
  item: T;
  diversity: number;
  diversityH: number;
  /** Uygulanan cezalar: toplam 0'ın altına inecekse fırtına cezası kalan puan kadar kesilir. */
  penalties: Penalty[];
  totalH: number;
}

function finish<T extends Rankable>(item: T, diversity: number, w: number): Ranked<T> {
  const diversityH = hundredths(diversity, w);
  const raw = item.base.baseH + diversityH;
  const penalties = item.base.penalties.map((p) => ({ ...p }));
  if (raw < 0) {
    const storm = penalties.find((p) => p.code === 'storm');
    if (storm) storm.pointsH -= -raw;
  }
  return { item, diversity, diversityH, penalties, totalH: Math.max(0, raw) };
}

/**
 * Çeşitlilik yeniden sıralaması (PRD §4.3, §4.4). Açgözlü: her sırada, bir önceki plandan farklı bölge ve farklı
 * tesis tipi bonus alır (ikisi de farklı 1, biri 0,5, hiçbiri 0; ilk sıra 1). Aynı ilçeden art arda en çok 2 plan:
 * başka aday varken üçüncüsü seçilmez. Eşitlikte tesis kimliği (deterministik).
 */
export function rerank<T extends Rankable>(ranking: Ranking, items: T[], limit: number): Ranked<T>[] {
  const pool = [...items].sort((a, b) => a.placeId.localeCompare(b.placeId));
  const out: Ranked<T>[] = [];
  const w = ranking.weights.diversity;
  while (out.length < limit && pool.length > 0) {
    const prev = out[out.length - 1]?.item;
    const prev2 = out[out.length - 2]?.item;
    const blocked = (c: T) => prev !== undefined && prev2 !== undefined && c.districtId === prev.districtId && c.districtId === prev2.districtId;
    const eligible = pool.some((c) => !blocked(c)) ? pool.filter((c) => !blocked(c)) : pool;
    let best: Ranked<T> | null = null;
    for (const c of eligible) {
      const diversity = prev === undefined ? 1 : (Number(c.regionId !== prev.regionId) + Number(c.subtype !== prev.subtype)) / 2;
      const cand = finish(c, diversity, w);
      if (best === null || cand.totalH > best.totalH) best = cand;
    }
    if (best === null) break;
    out.push(best);
    pool.splice(pool.indexOf(best.item), 1);
  }
  return out;
}

/** Yanıttaki döküm (43-openapi ScoreBreakdown). */
export function breakdown(ranking: Ranking, r: Ranked<Rankable>): Schemas['ScoreBreakdown'] {
  const b = r.item.base;
  const w = ranking.weights;
  const comp = (value: number, weight: number, pointsH: number): Schemas['ScoreComponent'] => ({ value, weight, points: pointsH / 100 });
  return {
    vibe: comp(b.values.vibe, w.vibe, b.pointsH.vibe),
    weather: comp(b.values.weather, b.weatherWeight, b.pointsH.weather),
    budget: comp(b.values.budget, w.budget, b.pointsH.budget),
    drive: comp(b.values.drive, w.drive, b.pointsH.drive),
    freshness: comp(b.values.freshness, w.freshness, b.pointsH.freshness),
    diversity: comp(round3(r.diversity), w.diversity, r.diversityH),
    penalties: r.penalties.filter((p) => p.pointsH > 0).map((p) => ({ code: p.code, points: p.pointsH / 100 })),
    weatherWeightFactor: b.weatherWeightFactor,
    total: r.totalH / 100,
  };
}
