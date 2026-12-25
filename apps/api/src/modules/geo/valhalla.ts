// İç dosya: Valhalla istemcisi, matris ve menzil alanı (GEO-02, RAD-10; 40 §10.2, ADR-009; EXT-01, ARC-05, RES-01).
// Doğrulanmış (https://valhalla.github.io/valhalla/api/matrix/, erişim 11.12.2026): `POST /sources_to_targets`;
// gövdede `sources`, `targets` ({lat, lon}), `costing`; `units` kilometre (varsayılan) ya da mil; yanıtta
// `sources_to_targets[i][j]` = {from_index, to_index, time (sn), distance (units)}. Araç profilinde
// `max_matrix_location_pairs` 2.500 ve `max_matrix_distance` 1.000 km (yapılandırma; infra/local/valhalla.sh).
// Trafik verisi yok, `date_time` gönderilmez: süre trafiksizdir (RAD-05 AC2).
// Gerçek motorla doğrulanmış (3.9.3, OSM-TR 2026-12-12, 13.12.2026): yolsuz çift `time`/`distance` null döner;
// tek bir konum yol ağına bağlanamazsa bütün istek 400 ve `error_code` 170 ("unconnected regions") ile reddedilir.
// Bu yüzden `solveMatrix` kötü konumu bölerek ayırır.
//
// Güvenlik: adres yapılandırmadan (config.ts: ci/local loopback, staging/prod https), yol ve gövde alanları sabit;
// yönlendirme izlenmez; yanıt boyutu ve süresi sınırlı; yanıt güvenilmeyen girdi olarak doğrulanır. Koordinat
// log'a yazılmaz; hatalar yalnız sabit kodla (ve motorun sayısal hata koduyla) bildirilir.
import type { RoutingConfig } from '../../platform/config.js';

export const VALHALLA_COSTING = 'auto';
/** Bir istekteki en çok kaynak × hedef çifti (motorun varsayılan sınırı). */
export const MAX_MATRIX_PAIRS = 2_500;
/** 2.500 çift × ~80 bayt; pay bırakılır. */
const MAX_BYTES = 1024 * 1024;
/** Saklama ve kabul üst sınırları (0011 CHECK'leriyle aynı). */
const MAX_DURATION_S = 172_800;
const MAX_DISTANCE_M = 3_000_000;

export interface LatLon {
  lat: number;
  lon: number;
}

/** Bir kaynak → hedef sonucu. `null`: yol ağında bağlantı yok. */
export interface MatrixCell {
  durationS: number | null;
  distanceM: number | null;
}

export type RoutingErrorCode = 'timeout' | 'network' | 'http_status' | 'rejected' | 'bad_response' | 'too_large';

export class RoutingProviderError extends Error {
  constructor(
    readonly code: RoutingErrorCode,
    /** Motorun sayısal hata kodu (ör. 171: konuma yakın yol yok); yalnız `rejected` için. */
    readonly engineCode: number | null = null,
  ) {
    super(code);
    this.name = 'RoutingProviderError';
  }
}

function coordinate(p: LatLon): LatLon {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) {
    throw new RangeError('Geçersiz koordinat');
  }
  // 6 basamak (~0,1 m): motorun gereksindiğinden fazlası gönderilmez.
  return { lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 };
}

export function matrixBody(sources: LatLon[], targets: LatLon[]): string {
  if (sources.length === 0 || targets.length === 0) throw new RangeError('Boş matris');
  if (sources.length * targets.length > MAX_MATRIX_PAIRS) throw new RangeError('Matris çift sınırı aşıldı');
  return JSON.stringify({
    sources: sources.map(coordinate),
    targets: targets.map(coordinate),
    costing: VALHALLA_COSTING,
    units: 'kilometers',
  });
}

/** Yanıtı doğrular; beklenmeyen her şey `bad_response`. Satır i kaynak i'ye, sütun j hedef j'ye karşılık gelir. */
export function parseMatrix(body: unknown, nSources: number, nTargets: number): MatrixCell[][] {
  const bad = (): never => {
    throw new RoutingProviderError('bad_response');
  };
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad();
  const b = body as Record<string, unknown>;
  if (b.units !== undefined && b.units !== 'kilometers') return bad();
  const rows = b.sources_to_targets;
  if (!Array.isArray(rows) || rows.length !== nSources) return bad();
  return rows.map((row: unknown, i) => {
    if (!Array.isArray(row) || row.length !== nTargets) return bad();
    return row.map((cell: unknown, j): MatrixCell => {
      if (typeof cell !== 'object' || cell === null) return bad();
      const c = cell as Record<string, unknown>;
      if (c.from_index !== i || c.to_index !== j) return bad();
      const time = c.time ?? null;
      const distance = c.distance ?? null;
      if (time === null || distance === null) {
        // Bağlantısız çift: iki alan birlikte boş olmalı.
        if (time !== null || distance !== null) return bad();
        return { durationS: null, distanceM: null };
      }
      if (typeof time !== 'number' || typeof distance !== 'number') return bad();
      const durationS = Math.round(time);
      const distanceM = Math.round(distance * 1000);
      if (!Number.isFinite(durationS) || durationS < 0 || durationS > MAX_DURATION_S) return bad();
      if (!Number.isFinite(distanceM) || distanceM < 0 || distanceM > MAX_DISTANCE_M) return bad();
      return { durationS, distanceM };
    });
  });
}

async function readLimited(res: Response, signal: AbortSignal): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new RoutingProviderError('too_large');
  }
  if (res.body === null) throw new RoutingProviderError('bad_response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new RoutingProviderError('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await res.body.cancel().catch(() => undefined);
      throw new RoutingProviderError('too_large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Motorun 4xx gövdesindeki sayısal hata kodu (ör. `{"error_code": 171, ...}`); yoksa null. */
function engineErrorCode(text: string): number | null {
  try {
    const v = (JSON.parse(text) as { error_code?: unknown }).error_code;
    return typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 10_000 ? v : null;
  } catch {
    return null;
  }
}

interface CallOptions {
  /** Bağlantı + gövde okumanın toplam süresi. */
  timeoutMs: number;
  signal?: AbortSignal;
}

/**
 * Motora tek istek. 4xx (`rejected`): istek motorca reddedildi (ör. yola yakın olmayan konum); motor sağlıklıdır,
 * devre kesiciye hata sayılmaz. Diğer hatalar sağlık sorunudur.
 */
async function callEngine(config: RoutingConfig, path: '/sources_to_targets' | '/isochrone', body: string, opts: CallOptions): Promise<unknown> {
  const signals = [AbortSignal.timeout(opts.timeoutMs)];
  if (opts.signal) signals.push(opts.signal);
  const signal = AbortSignal.any(signals);
  let res: Response;
  try {
    res = await fetch(new URL(path, config.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body,
      redirect: 'error',
      signal,
    });
  } catch (err) {
    throw new RoutingProviderError(signal.aborted || (err as Error).name === 'TimeoutError' ? 'timeout' : 'network');
  }
  let text: string;
  try {
    if (res.status >= 400 && res.status < 500) {
      const reason = await readLimited(res, signal).catch(() => '');
      throw new RoutingProviderError('rejected', engineErrorCode(reason));
    }
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new RoutingProviderError('http_status');
    }
    if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
      await res.body?.cancel().catch(() => undefined);
      throw new RoutingProviderError('bad_response');
    }
    text = await readLimited(res, signal);
  } catch (err) {
    if (err instanceof RoutingProviderError) throw err;
    throw new RoutingProviderError(signal.aborted ? 'timeout' : 'network');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new RoutingProviderError('bad_response');
  }
}

/** Kaynak × hedef süre matrisi. */
export async function fetchMatrix(config: RoutingConfig, sources: LatLon[], targets: LatLon[], opts: CallOptions): Promise<MatrixCell[][]> {
  return parseMatrix(await callEngine(config, '/sources_to_targets', matrixBody(sources, targets), opts), sources.length, targets.length);
}

// ---- Menzil alanı (RAD-10) ----
// Doğrulanmış (https://valhalla.github.io/valhalla/api/isochrone/api-reference/, erişim 25.12.2026, ve yerel 3.9.3 motoru): `POST /isochrone`,
// `contours: [{time}]` (dakika), `polygons: true` ile yanıt GeoJSON FeatureCollection'dır (tek Polygon). `denoise` küçük
// parçaları ve delikleri eler, `generalize` metre cinsinden sadeleştirir. Ölçüm (Kadıköy, 1.500 m): 60 dk 0,5 sn, 120 dk
// 1,8 sn, 240 dk 3 sn; en çok 2.065 nokta. Üst sınır 240 dk (infra/local/valhalla.sh).

/** GeoJSON MultiPolygon koordinatları: çokgen → halka → [boylam, enlem]. */
export type AreaCoordinates = [number, number][][][];
const GENERALIZE_M = 1_500;
const MAX_POLYGONS = 50;
const MAX_POINTS = 6_000;

export function isochroneBody(at: LatLon, minutes: number): string {
  return JSON.stringify({ locations: [coordinate(at)], costing: VALHALLA_COSTING, contours: [{ time: minutes }], polygons: true, denoise: 0.3, generalize: GENERALIZE_M });
}

/** Yanıtı doğrular ve üç basamağa (≈ 100 m) yuvarlar; beklenmeyen her şey `bad_response`. */
export function parseIsochrone(body: unknown): AreaCoordinates {
  const bad = (): never => {
    throw new RoutingProviderError('bad_response');
  };
  const features = (body as { features?: unknown } | null)?.features;
  if (!Array.isArray(features) || features.length !== 1) return bad();
  const g = (features[0] as { geometry?: { type?: unknown; coordinates?: unknown } } | null)?.geometry;
  const polygons = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
  if (!Array.isArray(polygons) || polygons.length === 0 || polygons.length > MAX_POLYGONS) return bad();
  let points = 0;
  const round = (n: number): number => Math.round(n * 1e3) / 1e3;
  const ring = (raw: unknown): [number, number][] => {
    if (!Array.isArray(raw) || (points += raw.length) > MAX_POINTS) return bad();
    const out: [number, number][] = [];
    for (const p of raw as unknown[]) {
      const [lon, lat] = Array.isArray(p) ? (p as unknown[]) : [];
      if (typeof lon !== 'number' || typeof lat !== 'number' || !(Math.abs(lon) <= 180) || !(Math.abs(lat) <= 90)) return bad();
      const last = out.at(-1), next: [number, number] = [round(lon), round(lat)];
      if (!last || last[0] !== next[0] || last[1] !== next[1]) out.push(next);
    }
    return out;
  };
  // Yuvarlanınca noktaya ya da çizgiye dönen küçük halka alan değildir.
  const area = polygons.map((p: unknown) => (Array.isArray(p) ? p.map(ring).filter((r) => r.length >= 4) : bad())).filter((p) => p.length > 0);
  return area.length > 0 ? area : bad();
}

/** Bir noktadan `minutes` dakikada araçla gidilebilen alan. */
export async function fetchIsochrone(config: RoutingConfig, at: LatLon, minutes: number, opts: CallOptions): Promise<AreaCoordinates> {
  return parseIsochrone(await callEngine(config, '/isochrone', isochroneBody(at, minutes), opts));
}

/**
 * M×N isteği bölünür (40 §10.2): bütün kaynaklar her istekte, hedefler en çok `maxTargets` ve ⌊2.500 / M⌋'lik
 * parçalarda. Motorun matris süresi hedef sayısıyla doğrusal büyür (~10–13 ms/hedef, 13.12.2026 ölçümü) ve
 * istemci vazgeçse de motor hesaplamayı sürdürür; küçük paralel parçalar hem süreyi hem iş birimini sınırlar.
 * M ≤ 2.500 varsayılır (grup en çok 24 kişi; PRD §6).
 */
export function targetChunks<T>(nSources: number, targets: T[], maxTargets = MAX_MATRIX_PAIRS): T[][] {
  if (nSources < 1 || nSources > MAX_MATRIX_PAIRS) throw new RangeError('Geçersiz kaynak sayısı');
  if (!Number.isInteger(maxTargets) || maxTargets < 1) throw new RangeError('Geçersiz parça boyu');
  const size = Math.min(maxTargets, Math.floor(MAX_MATRIX_PAIRS / nSources));
  const out: T[][] = [];
  for (let i = 0; i < targets.length; i += size) out.push(targets.slice(i, i + size));
  return out;
}

/** Tek konumdan kaynaklanan redler (170: bağlantısız bölge, 171: konuma yakın yol yok). Yalnız bunlar bölünür. */
export const ISOLATABLE_ENGINE_CODES: ReadonlySet<number> = new Set([170, 171]);

export type MatrixOutcome =
  | { kind: 'ok'; matrix: MatrixCell[][] }
  | { kind: 'rejected'; engineCode: number | null }
  | { kind: 'failed' };

/** `undefined`: bilinmiyor (motor hatası, kapı dolu, süre ya da çağrı bütçesi bitti); yaklaşık süreye düşer. */
export type SolvedMatrix = (MatrixCell | undefined)[][];

export interface SolveStats {
  calls: number;
  /** Ayrılıp bu sürümde yolsuz sayılan çift. */
  isolated: number;
}

/**
 * Matris; motor bir konum yüzünden bütün isteği reddederse (170/171) ikiye bölerek kötü konumu ayırır: önce
 * hedefler, tek hedef kalınca kaynaklar. Ayrılan 1×1 çift bu veri sürümünde yolsuzdur (null; önbelleğe
 * "unreachable", 7 gün ve sürüme bağlı). Tek kötü hedefte çağrı sayısı ≈ 1 + 2·⌈log₂N⌉; `maxCalls` aşılırsa
 * kalan parça bilinmiyor döner (RES-01). Diğer redler bölünmez (bizim hatamızdır).
 */
export async function solveMatrix<S extends LatLon, T extends LatLon>(
  sources: S[],
  targets: T[],
  call: (sources: S[], targets: T[]) => Promise<MatrixOutcome>,
  maxCalls: number,
  stats: SolveStats = { calls: 0, isolated: 0 },
): Promise<SolvedMatrix> {
  const unknown = (s: S[], t: T[]): SolvedMatrix => s.map(() => t.map(() => undefined));
  const solve = async (s: S[], t: T[]): Promise<SolvedMatrix> => {
    if (stats.calls >= maxCalls) return unknown(s, t);
    stats.calls += 1;
    const r = await call(s, t);
    if (r.kind === 'ok') return r.matrix;
    if (r.kind === 'failed' || r.engineCode === null || !ISOLATABLE_ENGINE_CODES.has(r.engineCode)) return unknown(s, t);
    if (t.length > 1) {
      const mid = Math.ceil(t.length / 2);
      const [a, b] = await Promise.all([solve(s, t.slice(0, mid)), solve(s, t.slice(mid))]);
      return a.map((row, i) => [...row, ...(b[i] ?? [])]);
    }
    if (s.length > 1) {
      const mid = Math.ceil(s.length / 2);
      const [a, b] = await Promise.all([solve(s.slice(0, mid), t), solve(s.slice(mid), t)]);
      return [...a, ...b];
    }
    stats.isolated += 1;
    return [[{ durationS: null, distanceM: null }]];
  };
  return solve(sources, targets);
}
