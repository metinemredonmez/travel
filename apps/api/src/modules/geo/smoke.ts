// OSM güncelleme hattının duman testi (GEO-03; 40 §10.3 adım 3). Sabit 20 çift (5 çıkış × 4 pilot hedef) iki motorda
// ölçülür: etkin sürüm ve aday. Trafiksiz sürede %15'ten fazla sapma, kaybolan bağlantı ya da makul aralık dışı süre
// insan onayı ister. İlk kurulumda (etkin sürüm yok) yalnız aday ölçülür: her çift bağlı ve makul aralıkta olmalı.
// Noktalar ilçe ve kasaba merkezleridir (tesis değil); amaç doğruluk iddiası değil, sürümler arası gerilemedir.
// Rapor kişisel veri ve koordinat taşımaz: kod, süre ve sapma.
import type { LatLon, MatrixCell } from './valhalla.js';

export interface SmokePoint extends LatLon {
  code: string;
}

export const SMOKE_ORIGINS: readonly SmokePoint[] = [
  { code: 'kadikoy', lat: 40.9903, lon: 29.0271 },
  { code: 'besiktas', lat: 41.0422, lon: 29.0067 },
  { code: 'bakirkoy', lat: 40.9819, lon: 28.8772 },
  { code: 'izmit', lat: 40.7654, lon: 29.9408 },
  { code: 'bursa', lat: 40.1885, lon: 29.061 },
];

export const SMOKE_TARGETS: readonly SmokePoint[] = [
  { code: 'sapanca', lat: 40.6914, lon: 30.2675 },
  { code: 'masukiye', lat: 40.7108, lon: 30.144 },
  { code: 'igneada', lat: 41.8737, lon: 27.9853 },
  { code: 'sile', lat: 41.1747, lon: 29.6125 },
];

/** 40 §10.3: önceki sürüme göre %15'ten fazla sapma insan onayı ister. */
export const SMOKE_MAX_DEVIATION = 0.15;
/** İlk kurulumda makul aralık: 5 dakika ile 8 saat. */
export const SMOKE_MIN_S = 300;
export const SMOKE_MAX_S = 8 * 3600;

export type SmokeFlag = 'ok' | 'deviation' | 'lost' | 'unreachable' | 'out_of_range';

export interface SmokePair {
  origin: string;
  target: string;
  currentS: number | null;
  candidateS: number | null;
  /** |aday − etkin| / etkin; etkin sürüm yoksa ya da süre yoksa null. */
  deviation: number | null;
  flag: SmokeFlag;
}

export interface SmokeComparison {
  pairs: SmokePair[];
  maxDeviation: number | null;
  failures: number;
}

const seconds = (c: MatrixCell | undefined): number | null => (c?.durationS === null || c?.durationS === undefined ? null : c.durationS);

/**
 * `current` null ise ilk kurulum. Satır i `SMOKE_ORIGINS[i]`, sütun j `SMOKE_TARGETS[j]`.
 * Etkin sürümde bağlantısız çift adayda da bağlantısızsa hata sayılmaz (değişiklik yok); adayda bağlanmışsa da
 * aralık denetiminden geçer.
 */
export function compareSmoke(current: MatrixCell[][] | null, candidate: MatrixCell[][], threshold = SMOKE_MAX_DEVIATION): SmokeComparison {
  const pairs: SmokePair[] = [];
  let maxDeviation: number | null = null;
  SMOKE_ORIGINS.forEach((o, i) => {
    SMOKE_TARGETS.forEach((t, j) => {
      const cand = seconds(candidate[i]?.[j]);
      const cur = current === null ? null : seconds(current[i]?.[j]);
      let deviation: number | null = null;
      let flag: SmokeFlag = 'ok';
      if (cand === null) {
        if (current === null) flag = 'unreachable';
        else if (cur !== null) flag = 'lost';
      } else if (cur !== null && cur > 0) {
        deviation = Math.round((Math.abs(cand - cur) / cur) * 10_000) / 10_000;
        maxDeviation = maxDeviation === null ? deviation : Math.max(maxDeviation, deviation);
        if (deviation > threshold) flag = 'deviation';
      } else if (cand < SMOKE_MIN_S || cand > SMOKE_MAX_S) {
        flag = 'out_of_range';
      }
      pairs.push({ origin: o.code, target: t.code, currentS: cur, candidateS: cand, deviation, flag });
    });
  });
  return { pairs, maxDeviation, failures: pairs.filter((p) => p.flag !== 'ok').length };
}

export interface SmokeReport extends SmokeComparison {
  format: 1;
  createdAt: string;
  candidateVersion: string;
  candidateEngine: string;
  currentEngine: string | null;
  threshold: number;
  passed: boolean;
  /** Eşik aşıldığında insan onayının gerekçesi; yoksa null. */
  acceptedReason: string | null;
}

const DATASET_VERSION = /^osm-tr-\d{4}-\d{2}-\d{2}\/valhalla-(\d{1,3}\.\d{1,3}\.\d{1,3})$/;
const SMOKE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/**
 * Etkinleştirmeden önce raporun bu sürüm için geçerli olduğu doğrulanır (routing-dataset --smoke).
 * Rapor dosyası güvenilmeyen girdi gibi okunur; alanlar tek tek denetlenir.
 */
export function checkSmokeReport(raw: unknown, version: string, now = Date.now()): { ok: true; report: SmokeReport } | { ok: false; reason: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, reason: 'rapor JSON nesnesi değil' };
  const r = raw as Partial<SmokeReport>;
  if (r.format !== 1) return { ok: false, reason: 'rapor biçimi tanınmadı' };
  if (r.candidateVersion !== version) return { ok: false, reason: `rapor başka sürüm için (${String(r.candidateVersion)})` };
  const engine = DATASET_VERSION.exec(version)?.[1];
  if (!engine || r.candidateEngine !== engine) return { ok: false, reason: 'rapordaki motor sürümü veri sürümüyle uyuşmuyor' };
  const at = typeof r.createdAt === 'string' ? Date.parse(r.createdAt) : Number.NaN;
  if (!Number.isFinite(at) || at > now + 60_000 || now - at > SMOKE_MAX_AGE_MS) return { ok: false, reason: 'rapor 7 günden eski ya da tarihi geçersiz' };
  if (!Array.isArray(r.pairs) || r.pairs.length !== SMOKE_ORIGINS.length * SMOKE_TARGETS.length) {
    return { ok: false, reason: 'rapordaki çift sayısı 20 değil' };
  }
  const failures = r.pairs.filter((p) => p?.flag !== 'ok').length;
  if (failures !== r.failures) return { ok: false, reason: 'rapordaki hata sayısı çiftlerle uyuşmuyor' };
  const accepted = typeof r.acceptedReason === 'string' && r.acceptedReason.trim().length >= 10;
  if (failures > 0 && !accepted) return { ok: false, reason: `duman testi geçmedi (${failures} çift) ve onay gerekçesi yok` };
  return { ok: true, report: r as SmokeReport };
}
