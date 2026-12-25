// api'nin tahmin okuma yolu (40 §11.1–11.2; RAD-06 AC3, ARC-05, EXC-01). Sıra:
// 1. Valkey (taze, ≤ 3 saat) → 2. weather.forecast_cache taze satır → 3. sağlayıcıya tek çağrı (1,5 sn; hücre
// başına aynı anda tek istek; devre kesici kapalıysa) → 4. ≤ 12 saatlik eski satır (`stale`) → 5. yok (nötr).
// Hava kritik olmayan bağımlılıktır: Valkey, veritabanı yazımı ya da sağlayıcı hatası isteği düşürmez.
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ApiConfig, WeatherConfig } from '../../platform/config.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { KvCache } from '../../platform/kv-cache.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import { type CellForecast, cacheKey, decodeCached, encodeCached, FRESH_MS, type Forecast, STALE_MS, type WeatherCell } from './forecast.js';
import { ForecastRepository } from './forecast-repository.js';
import { fetchOpenMeteo, WeatherProviderError } from './open-meteo.js';

/** Arama ve sayfa yolunda sağlayıcı süresi (40 §11.1). */
export const REQUEST_TIMEOUT_MS = 1_500;

@Injectable()
export class WeatherForecasts {
  private readonly logger = new Logger('Weather');

  private readonly config: WeatherConfig;

  private readonly inflight = new Map<string, Promise<Forecast | null>>();

  readonly breaker: CircuitBreaker;

  constructor(
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly cache: KvCache,
    private readonly repository: ForecastRepository,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.weather;
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      // LOG-01: devre açılması alarm sinyalidir; kapanması bilgi.
      if (state === 'open') this.logger.error({ event: 'weather.circuit_open', provider: 'open_meteo' });
      else this.logger.log({ event: `weather.circuit_${state}`, provider: 'open_meteo' });
    });
    integrations.watch('weather', () => this.breaker.state());
  }

  /** Hücrenin kullanılabilir tahmini; hiçbiri yoksa null (çağıran nötr davranır). */
  async forCell(cell: WeatherCell): Promise<CellForecast | null> {
    const key = cacheKey(cell);
    const cached = await this.fromValkey(cell, key);
    if (cached !== null) return { forecast: cached, freshness: 'fresh' };

    const stored = await this.repository.read(cell).catch((err: unknown) => {
      this.logger.error({ event: 'weather.cache_read_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      return null;
    });
    const now = Date.now();
    if (stored !== null && stored.expiresAt.getTime() > now) {
      await this.toValkey(key, stored.forecast);
      return { forecast: stored.forecast, freshness: 'fresh' };
    }

    const fetched = await this.fetchOnce(cell, key);
    if (fetched !== null) return { forecast: fetched, freshness: 'fresh' };

    if (stored !== null && now - stored.forecast.fetchedAt.getTime() <= STALE_MS) {
      return { forecast: stored.forecast, freshness: 'stale' };
    }
    return null;
  }

  private fetchOnce(cell: WeatherCell, key: string): Promise<Forecast | null> {
    if (this.config.provider === 'disabled') return Promise.resolve(null);
    const running = this.inflight.get(key);
    if (running) return running;
    if (!this.breaker.tryAcquire()) return Promise.resolve(null);
    const p = this.fetchAndStore(cell, key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async fetchAndStore(cell: WeatherCell, key: string): Promise<Forecast | null> {
    let forecast: Forecast;
    try {
      forecast = await fetchOpenMeteo(this.config, cell, { timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (err) {
      this.breaker.failure();
      const code = err instanceof WeatherProviderError ? err.code : 'unknown';
      this.integrations.fail('weather', code);
      this.logger.warn({ event: 'weather.fetch_failed', provider: 'open_meteo', code });
      return null;
    }
    this.breaker.success();
    this.integrations.ok('weather');
    await Promise.all([
      this.repository.upsert(forecast).catch((err: unknown) => {
        this.logger.error({ event: 'weather.cache_write_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      }),
      this.toValkey(key, forecast),
    ]);
    return forecast;
  }

  private async fromValkey(cell: WeatherCell, key: string): Promise<Forecast | null> {
    let raw: string | null;
    try {
      raw = await this.cache.get(key);
    } catch {
      return null;
    }
    if (raw === null) return null;
    const f = decodeCached(cell, raw);
    if (f === null || Date.now() - f.fetchedAt.getTime() >= FRESH_MS) return null;
    return f;
  }

  private async toValkey(key: string, f: Forecast): Promise<void> {
    const ttlMs = FRESH_MS - (Date.now() - f.fetchedAt.getTime());
    if (ttlMs < 1_000) return;
    try {
      await this.cache.set(key, encodeCached(f), Math.floor(ttlMs));
    } catch {
      // Önbellek yazılamazsa bir sonraki istek veritabanından okur.
    }
  }
}
