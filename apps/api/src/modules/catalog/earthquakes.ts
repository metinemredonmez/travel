// EMSC SeismicPortal deprem kaynağı (WX-02; EXT-01, INP-01).
// Doğrulanmış (https://www.seismicportal.eu/fdsn-wsevent.html ve /terms.html, erişim 25.12.2026): FDSN `event` servisi, `format=json`
// GeoJSON döner; olay yoksa 204. CC BY 4.0: kaynak gösterilerek ticari kullanım serbest, veritabanının tamamını kopyalamak izin ister
// (yalnız son 3 günün 4,5 ve üstü depremleri alınır). AFAD verisinin ticari kullanımı izin istediği için kullanılmıyor.
//
// Güvenlik: adres yapılandırmadan (tek host; config.ts), yol ve parametreler sabit; yönlendirme izlenmez; yanıt boyutu ve süresi sınırlı;
// yanıt güvenilmeyen girdidir, yalnız doğrulanan alanlar alınır. Sağlayıcının metni (yer adı) kullanılmaz; başlık burada kurulur.
import type { EarthquakeConfig } from '../../platform/config.js';

/** Alınan en küçük büyüklük ve pencere. Varsayım: 4,5 altı gezi planını etkilemez. */
export const MIN_MAGNITUDE = 4.5;
export const WINDOW_DAYS = 3;
/** Türkiye ve çevresi (enlem, boylam). */
const BOX = { minLat: 35.5, maxLat: 42.5, minLon: 25.5, maxLon: 45 } as const;
const LIMIT = 200;
const MAX_BYTES = 512 * 1024;
const DAY_MS = 86_400_000;

export type EarthquakeErrorCode = 'timeout' | 'network' | 'http_status' | 'bad_response' | 'too_large';

export class EarthquakeSourceError extends Error {
  constructor(readonly code: EarthquakeErrorCode) {
    super(code);
    this.name = 'EarthquakeSourceError';
  }
}

export interface EarthquakeAlert {
  id: string;
  title: string;
  severity: 'info' | 'warning' | 'critical';
  lat: number;
  lon: number;
  magnitude: number;
  radiusKm: number;
  /** Uyarının gösterildiği gün sayısı (olay günü hariç). */
  days: number;
  at: string;
}

/**
 * Büyüklük → önem, etki yarıçapı ve süre. Varsayım (ürün kuralı, hasar tahmini değil): 4,5–5,4 bilgi, 50 km, 3 gün; 5,5–6,4 uyarı, 100 km,
 * 7 gün; 6,5 ve üstü önemli, 200 km, 14 gün. Üyelere bildirim yalnız uyarı ve önemli için gider.
 */
export function impact(magnitude: number): Pick<EarthquakeAlert, 'severity' | 'radiusKm' | 'days'> {
  if (magnitude >= 6.5) return { severity: 'critical', radiusKm: 200, days: 14 };
  if (magnitude >= 5.5) return { severity: 'warning', radiusKm: 100, days: 7 };
  return { severity: 'info', radiusKm: 50, days: 3 };
}

export function earthquakeUrl(config: EarthquakeConfig, now: Date): URL {
  const url = new URL('/fdsnws/event/1/query', config.baseUrl);
  const p = url.searchParams;
  p.set('format', 'json');
  p.set('limit', String(LIMIT));
  p.set('orderby', 'time');
  p.set('minmag', String(MIN_MAGNITUDE));
  p.set('minlat', String(BOX.minLat));
  p.set('maxlat', String(BOX.maxLat));
  p.set('minlon', String(BOX.minLon));
  p.set('maxlon', String(BOX.maxLon));
  p.set('start', new Date(now.getTime() - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 19));
  return url;
}

const within = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Yanıtı doğrular. Gövde biçimi bozuksa `bad_response`; tek bozuk olay atlanır. */
export function parseEarthquakes(body: unknown, now: Date): EarthquakeAlert[] {
  const features = typeof body === 'object' && body !== null ? (body as { features?: unknown }).features : undefined;
  if (!Array.isArray(features) || features.length > LIMIT) throw new EarthquakeSourceError('bad_response');
  const out = new Map<string, EarthquakeAlert>();
  for (const f of features as unknown[]) {
    const p = typeof f === 'object' && f !== null ? (f as { properties?: unknown }).properties : undefined;
    if (typeof p !== 'object' || p === null) continue;
    const { unid, lat, lon, mag, time, evtype } = p as Record<string, unknown>;
    // evtype: `ke` bilinen, `se` şüpheli deprem; patlama ve göçük (`kx`, `sr` …) alınmaz.
    if (typeof unid !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(unid) || (evtype !== 'ke' && evtype !== 'se')) continue;
    if (!within(lat, BOX.minLat, BOX.maxLat) || !within(lon, BOX.minLon, BOX.maxLon) || !within(mag, MIN_MAGNITUDE, 10)) continue;
    const at = typeof time === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(time) ? Date.parse(time) : NaN;
    if (!Number.isFinite(at) || at > now.getTime() + 3_600_000 || at < now.getTime() - (WINDOW_DAYS + 1) * DAY_MS) continue;
    const magnitude = Math.round(mag * 10) / 10;
    out.set(unid, {
      id: unid,
      title: `${magnitude.toFixed(1).replace('.', ',')} büyüklüğünde deprem`,
      ...impact(magnitude),
      lat,
      lon,
      magnitude,
      at: new Date(at).toISOString(),
    });
  }
  return [...out.values()];
}

async function readLimited(res: Response, signal: AbortSignal): Promise<string> {
  if (Number(res.headers.get('content-length') ?? '0') > MAX_BYTES) {
    await res.body?.cancel();
    throw new EarthquakeSourceError('too_large');
  }
  if (res.body === null) throw new EarthquakeSourceError('bad_response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new EarthquakeSourceError('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new EarthquakeSourceError('too_large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Son 3 günün depremleri. `timeoutMs` bağlantı ve gövde okumanın toplam süresi. */
export async function fetchEarthquakes(
  config: EarthquakeConfig,
  opts: { timeoutMs: number; signal?: AbortSignal; now?: Date },
): Promise<EarthquakeAlert[]> {
  const now = opts.now ?? new Date();
  const signal = AbortSignal.any([AbortSignal.timeout(opts.timeoutMs), ...(opts.signal ? [opts.signal] : [])]);
  try {
    const res = await fetch(earthquakeUrl(config, now), { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal });
    if (res.status === 204) return [];
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new EarthquakeSourceError('http_status');
    }
    let body: unknown;
    const text = await readLimited(res, signal);
    try {
      body = JSON.parse(text);
    } catch {
      throw new EarthquakeSourceError('bad_response');
    }
    return parseEarthquakes(body, now);
  } catch (err) {
    if (err instanceof EarthquakeSourceError) throw err;
    throw new EarthquakeSourceError(signal.aborted ? 'timeout' : 'network');
  }
}
