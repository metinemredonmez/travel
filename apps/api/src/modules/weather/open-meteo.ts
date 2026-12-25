// Open-Meteo Forecast API istemcisi (WX-01; 40 §11.1, ADR-011; EXT-01, ARC-05).
// Doğrulanmış (https://open-meteo.com/en/docs, /en/pricing, erişim 13.12.2026): yol `/v1/forecast`; ticari
// kullanımda `apikey` parametresi ve `customer-` önekli host; saatlik `temperature_2m`, `precipitation`,
// `precipitation_probability`, `weather_code`, `wind_speed_10m`, `wind_gusts_10m` (km/sa varsayılan);
// `forecast_days` en çok 16; `timeformat=unixtime`; hata 400 + `{"error": true, "reason": ...}`. Dönen
// enlem/boylam ızgara hücresinin merkezidir ve istenen noktadan birkaç km uzak olabilir.
// Model: `models` gönderilmez (best match). Belgeye göre best match UKMO'yu (CC BY-SA) yalnız Birleşik
// Krallık ve İrlanda'da kullanır; yağış olasılığı her zaman ensemble modellerden türetilir.
//
// Güvenlik: adres yapılandırmadan (yalnız izinli host'lar; config.ts), yol ve parametreler sabit; yönlendirme
// izlenmez; yanıt boyutu ve süresi sınırlı; yanıt güvenilmeyen girdi olarak doğrulanır. URL anahtar taşıdığı
// için hiçbir yerde log'a yazılmaz; hatalar yalnız sabit kodla bildirilir.
import type { WeatherConfig } from '../../platform/config.js';
import { cellCenter, type Forecast, type WeatherCell, validHours, WEATHER_TZ } from './forecast.js';

export const OPEN_METEO_MODEL = 'best_match';
const HOURLY = [
  'temperature_2m',
  'precipitation',
  'precipitation_probability',
  'weather_code',
  'wind_speed_10m',
  'wind_gusts_10m',
] as const;
export const FORECAST_DAYS = 16;
const MAX_BYTES = 512 * 1024;
/** Dönen ızgara merkezi istenen hücre merkezinden en çok bu kadar uzak olabilir (derece). */
const MAX_GRID_OFFSET = 0.5;

export type ProviderErrorCode = 'timeout' | 'network' | 'http_status' | 'bad_response' | 'too_large';

export class WeatherProviderError extends Error {
  constructor(readonly code: ProviderErrorCode) {
    super(code);
    this.name = 'WeatherProviderError';
  }
}

export function forecastUrl(config: WeatherConfig, cell: WeatherCell): URL {
  const url = new URL('/v1/forecast', config.baseUrl);
  const c = cellCenter(cell);
  url.searchParams.set('latitude', c.lat.toFixed(1));
  url.searchParams.set('longitude', c.lon.toFixed(1));
  url.searchParams.set('hourly', HOURLY.join(','));
  url.searchParams.set('forecast_days', String(FORECAST_DAYS));
  url.searchParams.set('timezone', WEATHER_TZ);
  url.searchParams.set('timeformat', 'unixtime');
  if (config.apiKey !== null) url.searchParams.set('apikey', config.apiKey);
  return url;
}

/** Yanıtı doğrular ve iç biçime çevirir; beklenmeyen her şey `bad_response`. */
export function parseOpenMeteo(body: unknown, cell: WeatherCell, fetchedAt: Date): Forecast {
  const bad = (): never => {
    throw new WeatherProviderError('bad_response');
  };
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad();
  const b = body as Record<string, unknown>;
  if (b.error !== undefined) return bad();
  const c = cellCenter(cell);
  if (typeof b.latitude !== 'number' || typeof b.longitude !== 'number') return bad();
  if (Math.abs(b.latitude - c.lat) > MAX_GRID_OFFSET || Math.abs(b.longitude - c.lon) > MAX_GRID_OFFSET) return bad();
  const hourly = b.hourly;
  if (typeof hourly !== 'object' || hourly === null) return bad();
  const h = hourly as Record<string, unknown>;
  const time = h.time;
  if (!Array.isArray(time) || time.length === 0 || time.length > 400) return bad();
  const columns = HOURLY.map((name) => h[name]);
  for (const col of columns) if (!Array.isArray(col) || col.length !== time.length) return bad();
  const [temp, precip, prob, code, wind, gust] = columns as unknown[][];
  const raw = time.map((s: unknown, i) => ({
    t: typeof s === 'number' && Number.isInteger(s) ? s * 1000 : NaN,
    tempC: temp?.[i],
    precipMm: precip?.[i],
    precipProb: prob?.[i],
    code: code?.[i],
    windKmh: wind?.[i],
    gustKmh: gust?.[i],
  }));
  const hours = validHours(raw);
  if (hours === null) return bad();
  return { cell, provider: 'open_meteo', model: OPEN_METEO_MODEL, fetchedAt, hours };
}

async function readLimited(res: Response, signal: AbortSignal): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > MAX_BYTES) {
    await res.body?.cancel();
    throw new WeatherProviderError('too_large');
  }
  if (res.body === null) throw new WeatherProviderError('bad_response');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    if (signal.aborted) throw new WeatherProviderError('timeout');
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      await res.body.cancel().catch(() => undefined);
      throw new WeatherProviderError('too_large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Open-Meteo'ya tek GET (tahmin, hava kalitesi, deniz). Adresi çağıran sabit parçalardan kurar. `timeoutMs` bağlantı + gövde
 * okumanın toplam süresi. Dönen değer doğrulanmamış JSON'dur.
 */
export async function getOpenMeteoJson(url: URL, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<unknown> {
  const signals = [AbortSignal.timeout(opts.timeoutMs)];
  if (opts.signal) signals.push(opts.signal);
  const signal = AbortSignal.any(signals);
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal,
    });
  } catch (err) {
    throw new WeatherProviderError(signal.aborted || (err as Error).name === 'TimeoutError' ? 'timeout' : 'network');
  }
  let text: string;
  try {
    if (res.status !== 200) {
      await res.body?.cancel().catch(() => undefined);
      throw new WeatherProviderError('http_status');
    }
    if (!(res.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
      await res.body?.cancel().catch(() => undefined);
      throw new WeatherProviderError('bad_response');
    }
    text = await readLimited(res, signal);
  } catch (err) {
    if (err instanceof WeatherProviderError) throw err;
    throw new WeatherProviderError(signal.aborted ? 'timeout' : 'network');
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new WeatherProviderError('bad_response');
  }
}

/** Tek hücre için tahmin. */
export async function fetchOpenMeteo(
  config: WeatherConfig,
  cell: WeatherCell,
  opts: { timeoutMs: number; signal?: AbortSignal; now?: () => Date },
): Promise<Forecast> {
  const body = await getOpenMeteoJson(forecastUrl(config, cell), opts);
  return parseOpenMeteo(body, cell, (opts.now ?? (() => new Date()))());
}
