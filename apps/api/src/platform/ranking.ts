// Sıralama sürümünün okunması (PRD §4.3; 41 radar.ranking_version). Ağırlıklar ve parametreler veritabanındaki
// etkin sürümden gelir; kod yalnız biçimi doğrular. Bozuk ya da hava modülüyle uyuşmayan sürümle arama yapılmaz
// (EXC-01: varsayılan değerle sessizce devam edilmez; çağıran 503 döner).
// Platformda durur: panel aynı metni etkinleştirmeden önce gösterir, ama istemci modülünü yükleyemez (40 §8.7).

/** Tahmin ufku (RAD-06 AC1): bugün (0) dahil 16 gün; 0–7 tam güven, 8–15 düşük güven. */
export const HORIZON_LAST_LEAD = 15;
export const FULL_CONFIDENCE_LAST_LEAD = 7;

export interface Weights {
  vibe: number;
  weather: number;
  budget: number;
  drive: number;
  freshness: number;
  diversity: number;
}

export interface RankingParams {
  weatherLowConfidenceFactor: number;
  weatherNeutral: number;
  stormPenaltyPoints: number;
  unknownRequiredTagPenalty: number;
  budgetFullRatio: number;
  budgetZeroRatio: number;
  budgetNeutral: number;
  driveExponent: number;
  groupDriveMinWeight: number;
  semanticBlendMax: number;
}

export interface Ranking {
  version: number;
  weights: Weights;
  params: RankingParams;
}

export interface RankingRow {
  version: number;
  w_vibe: string;
  w_weather: string;
  w_budget: string;
  w_drive: string;
  w_freshness: string;
  w_diversity: string;
  params: unknown;
}

/** Parametre adı → [alt, üst] sınır (kapalı aralık). */
const PARAM_RANGES: Record<keyof RankingParams, [number, number]> = {
  weatherLowConfidenceFactor: [0, 1],
  weatherNeutral: [0, 1],
  stormPenaltyPoints: [0, 100],
  unknownRequiredTagPenalty: [0, 1],
  budgetFullRatio: [0, 10],
  budgetZeroRatio: [0, 10],
  budgetNeutral: [0, 1],
  driveExponent: [0.1, 10],
  groupDriveMinWeight: [0, 1],
  semanticBlendMax: [0, 1],
};

function weight(v: string): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

/** Geçersizse null. Ufuk parametreleri yukarıdaki sabitlerle aynı olmalı. */
export function parseRanking(row: RankingRow): Ranking | null {
  const w = {
    vibe: weight(row.w_vibe),
    weather: weight(row.w_weather),
    budget: weight(row.w_budget),
    drive: weight(row.w_drive),
    freshness: weight(row.w_freshness),
    diversity: weight(row.w_diversity),
  };
  const values = Object.values(w);
  if (values.some((v) => v === null)) return null;
  const sum = (values as number[]).reduce((s, v) => s + v, 0);
  if (Math.abs(sum - 1) > 1e-9) return null;

  if (typeof row.params !== 'object' || row.params === null || Array.isArray(row.params)) return null;
  const raw = row.params as Record<string, unknown>;
  if (raw.weatherFullConfidenceLastLead !== FULL_CONFIDENCE_LAST_LEAD || raw.weatherHorizonLastLead !== HORIZON_LAST_LEAD) return null;
  const params = {} as RankingParams;
  for (const [key, [lo, hi]] of Object.entries(PARAM_RANGES) as [keyof RankingParams, [number, number]][]) {
    const v = raw[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return null;
    params[key] = v;
  }
  if (params.budgetFullRatio >= params.budgetZeroRatio) return null;
  return { version: row.version, weights: w as Weights, params };
}

/** Türkçe ondalık: 0,5; 12,5; 30. */
function num(v: number): string {
  return String(Math.round(v * 100) / 100).replace('.', ',');
}

function pct(v: number): string {
  return `%${num(v * 100)}`;
}

/**
 * "Nasıl sıralıyoruz?" metni (RAD-08 AC2). Sürümün ağırlık ve parametrelerinden kurulur; böylece sayfa, aramada
 * kullanılan sürümle her zaman aynı kuralı anlatır. Ücretli etki yoktur (İL-06).
 */
export function explainRanking(r: Ranking): string {
  const w = r.weights;
  const p = r.params;
  const unknownTagPoints = p.unknownRequiredTagPenalty * w.vibe * 100;
  return [
    `Planları altı ölçüte göre puanlıyoruz: his uyumu ${pct(w.vibe)}, hava ${pct(w.weather)}, bütçe ${pct(w.budget)}, yol süresi ${pct(w.drive)}, verinin tazeliği ${pct(w.freshness)} ve çeşitlilik ${pct(w.diversity)}.`,
    `His uyumu, seçtiğin "tercih" etiketlerinden planda bulunanların oranıdır; "şart" etiketini karşılamayan tesis listelenmez.`,
    `Hava puanı ilk ${FULL_CONFIDENCE_LAST_LEAD} gün için tam ağırlıkla sayılır; ${FULL_CONFIDENCE_LAST_LEAD + 1}–${HORIZON_LAST_LEAD}. günlerde ağırlık ${num(p.weatherLowConfidenceFactor)} ile çarpılır, daha ileri tarihlerde hava nötr kabul edilir.`,
    `Bütçe puanı, kişi başı tahminin bütçeye oranı en çok ${num(p.budgetFullRatio)} iken tamdır ve oran ${num(p.budgetZeroRatio)} olduğunda sıfıra iner.`,
    `Yol süresi kısaldıkça puan artar. Belge, fiyat, açıklık, evcil hayvan politikası ve iletişim bilgisi eskidikçe tazelik puanı düşer.`,
    `Art arda aynı bölgeden ve aynı türden plan gelmemesi için çeşitlilik puanı verilir.`,
    `Fırtına beklenen planın puanından ${num(p.stormPenaltyPoints)} puan düşülür. Tesis verisinde doğrulanmamış her "şart" etiketi için ${num(unknownTagPoints)} puan düşülür; bu ceza his puanını aşmaz.`,
    'Ücretli sıralama yoktur: hiçbir tesis para karşılığı öne çıkarılmaz.',
  ].join(' ');
}
