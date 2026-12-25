// Hava kalitesi, polen ve deniz (WX-03; ARC-05, EXC-01, EXT-01, RES-01). Tahminle aynı sağlayıcı (Open-Meteo), ayrı iki servis.
// Doğrulanmış (https://open-meteo.com/en/docs/air-quality-api ve /en/docs/marine-weather-api, erişim 25.12.2026):
// - `/v1/air-quality`: `forecast_days` 0–7, varsayılan 5; `european_aqi`; `*_pollen` tane/m³, yalnız Avrupa'da ve mevsiminde, 4 gün.
//   Endeks aralıkları: 0–20 iyi, 20–40 orta-iyi, 40–60 orta, 60–80 kötü, 80–100 çok kötü, üstü aşırı kötü.
// - `/v1/marine`: `forecast_days` 0–8; `wave_height` metre, `sea_surface_temperature` °C; `cell_selection` varsayılanı deniz hücresi.
//   Verisi olmayan yerin yanıtı belgede yok: null değer "veri yok" sayılır, uzak hücre reddedilir.
// - Polen için düzey (düşük / yüksek) verilmez: eşik kaynağı doğrulanamadı; yalnız ölçü birimi ve değer gösterilir.
//
// Sıra: Valkey (taze ≤ 3 saat) → sağlayıcıya tek çağrı (1,5 sn, hücre başına tek istek, devre kesici) → ≤ 12 saatlik eski değer → yok.
// Kalıcı tabloya yazılmaz: arama puanına girmez, kaybı yalnız bir sonraki istekte yeniden sorulmasıdır.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type ApiConfig, openMeteoOrigin, type WeatherConfig } from '../../platform/config.js';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { KvCache } from '../../platform/kv-cache.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { daysBetween, localDate } from './days.js';
import { cellCenter, FRESH_MS, STALE_MS, type WeatherCell, WEATHER_TZ } from './forecast.js';
import { REQUEST_TIMEOUT_MS } from './forecasts.js';
import { getOpenMeteoJson, WeatherProviderError } from './open-meteo.js';

export const POLLEN = ['alder', 'birch', 'grass', 'mugwort', 'olive', 'ragweed'] as const;
export type Pollen = (typeof POLLEN)[number];
export type AirCategory = 'good' | 'fair' | 'moderate' | 'poor' | 'very_poor' | 'extremely_poor';

export interface AirDay {
  date: string;
  europeanAqi: number | null;
  category: AirCategory | null;
  pollen: { type: Pollen; maxGrainsPerM3: number }[];
}
export interface SeaDay {
  date: string;
  waveHeightMaxM: number | null;
  waterTempC: number | null;
}
export type SurroundingStatus = 'available' | 'stale' | 'out_of_range' | 'unavailable' | 'not_applicable';
export interface Surrounding<D> {
  status: SurroundingStatus;
  fetchedAt: string | null;
  days: D[];
}

export const CAMS_ATTRIBUTION = 'CAMS European air quality forecasts (ENSEMBLE), Copernicus Atmosphere Monitoring Service';
export const MARINE_ATTRIBUTION = 'Generated using E.U. Copernicus Marine Service Information';

const AIR_DAYS = 5;
const SEA_DAYS = 8;
const MAX_HOURS = 24 * 9;
/** Deniz hücresi tesisten en çok bu kadar uzak olabilir (derece, ~25 km); daha uzaktaki deniz bu tesisin denizi değildir. */
const MAX_SEA_OFFSET = 0.25;
const MAX_AIR_OFFSET = 0.5;

export function airCategory(aqi: number): AirCategory {
  if (aqi <= 20) return 'good';
  if (aqi <= 40) return 'fair';
  if (aqi <= 60) return 'moderate';
  if (aqi <= 80) return 'poor';
  return aqi <= 100 ? 'very_poor' : 'extremely_poor';
}

interface Spec<D> {
  id: 'air_quality' | 'marine';
  service: 'air-quality' | 'marine';
  path: string;
  prefix: string;
  days: number;
  maxOffset: number;
  columns: readonly string[];
  limits: Record<string, readonly [number, number]>;
  summarize(date: string, columns: Record<string, number[]>): D | null;
}

const round1 = (v: number): number => Math.round(v * 10) / 10;
const maxOf = (v: number[] | undefined): number | null => (v === undefined || v.length === 0 ? null : Math.max(...v));

export const AIR: Spec<AirDay> = {
  id: 'air_quality',
  service: 'air-quality',
  path: '/v1/air-quality',
  prefix: 'wxa:v1',
  days: AIR_DAYS,
  maxOffset: MAX_AIR_OFFSET,
  columns: ['european_aqi', ...POLLEN.map((p) => `${p}_pollen`)],
  limits: { european_aqi: [0, 1_000] },
  summarize(date, c) {
    const aqi = maxOf(c.european_aqi);
    const pollen = POLLEN.flatMap((type) => {
      const max = maxOf(c[`${type}_pollen`]);
      return max === null || round1(max) <= 0 ? [] : [{ type, maxGrainsPerM3: round1(max) }];
    });
    if (aqi === null && pollen.length === 0) return null;
    const europeanAqi = aqi === null ? null : Math.round(aqi);
    return { date, europeanAqi, category: europeanAqi === null ? null : airCategory(europeanAqi), pollen };
  },
};

export const SEA: Spec<SeaDay> = {
  id: 'marine',
  service: 'marine',
  path: '/v1/marine',
  prefix: 'wxs:v1',
  days: SEA_DAYS,
  maxOffset: MAX_SEA_OFFSET,
  columns: ['wave_height', 'sea_surface_temperature'],
  limits: { wave_height: [0, 30], sea_surface_temperature: [-5, 45] },
  summarize(date, c) {
    const wave = maxOf(c.wave_height);
    const temps = c.sea_surface_temperature ?? [];
    if (wave === null && temps.length === 0) return null;
    return {
      date,
      waveHeightMaxM: wave === null ? null : round1(wave),
      waterTempC: temps.length === 0 ? null : round1(temps.reduce((a, b) => a + b, 0) / temps.length),
    };
  },
};

export function surroundingUrl(config: WeatherConfig, spec: Pick<Spec<unknown>, 'service' | 'path' | 'columns' | 'days'>, cell: WeatherCell): URL {
  const url = new URL(spec.path, openMeteoOrigin(config, spec.service));
  const c = cellCenter(cell);
  url.searchParams.set('latitude', c.lat.toFixed(1));
  url.searchParams.set('longitude', c.lon.toFixed(1));
  url.searchParams.set('hourly', spec.columns.join(','));
  url.searchParams.set('forecast_days', String(spec.days));
  url.searchParams.set('timezone', WEATHER_TZ);
  url.searchParams.set('timeformat', 'unixtime');
  if (config.apiKey !== null) url.searchParams.set('apikey', config.apiKey);
  return url;
}

/** Yanıtı doğrular ve güne indirger. Sınır dışı tek değer bütün yanıtı reddeder; null değer "veri yok"tur. */
export function parseSurrounding<D>(spec: Spec<D>, body: unknown, cell: WeatherCell): D[] {
  const bad = (): never => {
    throw new WeatherProviderError('bad_response');
  };
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad();
  const b = body as Record<string, unknown>;
  if (b.error !== undefined || typeof b.latitude !== 'number' || typeof b.longitude !== 'number') return bad();
  const c = cellCenter(cell);
  // Uzaktaki ızgara hatası değil, bu yerin verisi yok demektir (kıyıda sığ koy, iç bölge).
  if (Math.abs(b.latitude - c.lat) > spec.maxOffset || Math.abs(b.longitude - c.lon) > spec.maxOffset) return [];
  const hourly = b.hourly;
  if (typeof hourly !== 'object' || hourly === null) return bad();
  const h = hourly as Record<string, unknown>;
  const time = h.time;
  if (!Array.isArray(time) || time.length === 0 || time.length > MAX_HOURS) return bad();
  const byDate = new Map<string, Record<string, number[]>>();
  const dates = time.map((s: unknown) => (typeof s === 'number' && Number.isInteger(s) && s > 0 && s < 1e11 ? localDate(s * 1_000) : bad()));
  for (const name of spec.columns) {
    const col = h[name];
    if (!Array.isArray(col) || col.length !== time.length) return bad();
    const [lo, hi] = spec.limits[name] ?? [0, 100_000];
    col.forEach((v: unknown, i) => {
      if (v === null) return;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) bad();
      const day = byDate.get(dates[i] as string) ?? {};
      (day[name] ??= []).push(v as number);
      byDate.set(dates[i] as string, day);
    });
  }
  return [...byDate].sort(([a], [z]) => a.localeCompare(z)).flatMap(([date, columns]) => spec.summarize(date, columns) ?? []);
}

interface Cached<D> {
  v: 1;
  f: number;
  d: D[];
}

class Source<D extends { date: string }> {
  private readonly logger = new Logger('Surroundings');

  private readonly inflight = new Map<string, Promise<Cached<D> | null>>();

  readonly breaker: CircuitBreaker;

  constructor(
    private readonly spec: Spec<D>,
    private readonly config: WeatherConfig,
    private readonly cache: KvCache,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      const line = { event: `${spec.id}.circuit_${state}`, provider: 'open_meteo' };
      if (state === 'open') this.logger.error(line);
      else this.logger.log(line);
    });
    integrations.watch(spec.id, () => this.breaker.state());
  }

  async days(cell: WeatherCell, from: string, to: string): Promise<Surrounding<D>> {
    if (daysBetween(localDate(Date.now()), from) >= this.spec.days) return { status: 'out_of_range', fetchedAt: null, days: [] };
    const key = `${this.spec.prefix}:${cell.latE1}:${cell.lonE1}`;
    const cached = await this.read(key);
    const fresh = cached !== null && Date.now() - cached.f < FRESH_MS;
    const value = fresh ? cached : ((await this.fetchOnce(cell, key)) ?? cached);
    if (value === null) return { status: 'unavailable', fetchedAt: null, days: [] };
    const days = value.d.filter((d) => d.date >= from && d.date <= to);
    const fetchedAt = new Date(value.f).toISOString();
    if (days.length === 0) return { status: value.d.length > 0 ? 'out_of_range' : 'unavailable', fetchedAt, days };
    return { status: Date.now() - value.f < FRESH_MS ? 'available' : 'stale', fetchedAt, days };
  }

  private fetchOnce(cell: WeatherCell, key: string): Promise<Cached<D> | null> {
    if (this.config.provider === 'disabled') return Promise.resolve(null);
    const running = this.inflight.get(key);
    if (running) return running;
    if (!this.breaker.tryAcquire()) return Promise.resolve(null);
    const p = this.fetchAndStore(cell, key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetchAndStore(cell: WeatherCell, key: string): Promise<Cached<D> | null> {
    let value: Cached<D>;
    try {
      const body = await getOpenMeteoJson(surroundingUrl(this.config, this.spec, cell), { timeoutMs: REQUEST_TIMEOUT_MS });
      value = { v: 1, f: Date.now(), d: parseSurrounding(this.spec, body, cell) };
    } catch (err) {
      this.breaker.failure();
      const code = err instanceof WeatherProviderError ? err.code : 'unknown';
      this.integrations.fail(this.spec.id, code);
      this.logger.warn({ event: `${this.spec.id}.fetch_failed`, provider: 'open_meteo', code });
      return null;
    }
    this.breaker.success();
    this.integrations.ok(this.spec.id);
    // Yazılamazsa bir sonraki istek yeniden sorar.
    await this.cache.set(key, JSON.stringify(value), STALE_MS).catch(() => undefined);
    return value;
  }

  private async read(key: string): Promise<Cached<D> | null> {
    try {
      const raw = await this.cache.get(key);
      if (raw === null) return null;
      const v = JSON.parse(raw) as Partial<Cached<D>>;
      return v.v === 1 && typeof v.f === 'number' && Array.isArray(v.d) && Date.now() - v.f <= STALE_MS ? (v as Cached<D>) : null;
    } catch {
      return null;
    }
  }
}

@Injectable()
export class Surroundings {
  readonly air: Source<AirDay>;

  readonly sea: Source<SeaDay>;

  constructor(@Inject(API_CONFIG) config: ApiConfig, cache: KvCache, integrations: IntegrationMonitor) {
    this.air = new Source(AIR, config.weather, cache, integrations);
    this.sea = new Source(SEA, config.weather, cache, integrations);
  }
}
