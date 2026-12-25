// `weather-prewarm` (3 saatte bir; 40 §11.1, §12.2). Yayındaki tesislerin hava hücreleri için tahmini önceden
// alır; arama ve tesis sayfası sağlayıcıyı beklemez. Sonra 48 saatten eski satırı siler (41 §17 retention.weather).
// - İdempotent: son 2,5 saatte alınmış hücre atlanır; yeniden deneme ya da çift çalışma çift çağrı üretmez.
// - Sınırlı (RES-01): en çok MAX_CELLS hücre, aynı anda 2 çağrı, çağrı başına 5 sn, iş başına 100 sn bütçe; bütçe
//   biterse ya da devre açılırsa kalan hücreler atlanır ve sonraki çalışmada (yeni alınanlar atlanarak) alınır.
// - Açık grup planlarının karar tesisleri (40 §11.1) trips modülü gelince eklenecek.
// - Log'a yalnız sayılar ve hata kodları yazılır (URL sağlayıcı anahtarı taşır).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { WeatherConfig, WorkerConfig } from '../../platform/config.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import type { WeatherCell } from './forecast.js';
import { ForecastRepository } from './forecast-repository.js';
import { fetchOpenMeteo, WeatherProviderError } from './open-meteo.js';

export const MAX_CELLS = 500;
const CONCURRENCY = 2;
const PREWARM_TIMEOUT_MS = 5_000;
/** Yeni çağrı başlatma bütçesi; kuyruk süre sınırı (120 sn) bütçe + son çağrının süresini karşılar. */
export const PREWARM_BUDGET_MS = 100_000;
/** Bu süreden yeni tahmini olan hücre yeniden çağrılmaz (çalışma aralığı 3 saat). */
export const REFRESH_AFTER_MS = 150 * 60 * 1000;

/** Yeniden denenebilir hata: hiçbir hücre alınamadı. */
class PrewarmFailedError extends Error {
  readonly code = 'weather_prewarm_failed';
}

export interface PrewarmResult {
  cells: number;
  fetched: number;
  skipped: number;
  failed: number;
  purged: number;
}

@Injectable()
export class WeatherPrewarmHandler implements JobHandler<'weather-prewarm'>, OnModuleInit {
  readonly queue = 'weather-prewarm' as const;

  private readonly logger = new Logger('WeatherPrewarm');

  private readonly config: WeatherConfig;

  readonly breaker: CircuitBreaker;

  constructor(
    @Inject(WORKER_CONFIG) config: WorkerConfig,
    private readonly repository: ForecastRepository,
    private readonly registry: JobRegistry,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.weather;
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      if (state === 'open') this.logger.error({ event: 'weather.circuit_open', provider: 'open_meteo', process: 'worker' });
    });
    integrations.watch('weather', () => this.breaker.state());
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(_data: Record<string, never>, ctx: JobContext): Promise<void> {
    const r = await this.run(ctx.signal);
    this.logger.log({ event: 'weather.prewarm', ...r });
    // Hiçbir hücre alınamadıysa bir kez daha denenir (1 dk sonra); kısmi başarı yeterli.
    if (r.fetched === 0 && r.failed > 0) throw new PrewarmFailedError('weather_prewarm_failed');
  }

  async run(signal?: AbortSignal, budgetMs = PREWARM_BUDGET_MS): Promise<PrewarmResult> {
    const deadline = Date.now() + budgetMs;
    const result: PrewarmResult = { cells: 0, fetched: 0, skipped: 0, failed: 0, purged: 0 };
    const cells = await this.repository.publishedCells(MAX_CELLS + 1);
    if (cells.length > MAX_CELLS) {
      this.logger.warn({ event: 'weather.prewarm_truncated', limit: MAX_CELLS });
      cells.length = MAX_CELLS;
    }
    result.cells = cells.length;
    if (this.config.provider !== 'disabled') {
      const recent = await this.repository.recentlyFetched(REFRESH_AFTER_MS);
      const todo = cells.filter((c) => !recent.has(`${c.latE1}:${c.lonE1}`));
      result.skipped = cells.length - todo.length;
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < todo.length) {
          const cell = todo[next++] as WeatherCell;
          if (signal?.aborted || Date.now() >= deadline || !this.breaker.tryAcquire()) {
            result.skipped += 1;
            continue;
          }
          await this.warm(cell, result, signal);
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    } else {
      result.skipped = cells.length;
    }
    result.purged = await this.repository.purge();
    return result;
  }

  private async warm(cell: WeatherCell, result: PrewarmResult, signal?: AbortSignal): Promise<void> {
    try {
      const forecast = await fetchOpenMeteo(this.config, cell, { timeoutMs: PREWARM_TIMEOUT_MS, signal });
      this.breaker.success();
      this.integrations.ok('weather');
      await this.repository.upsert(forecast);
      result.fetched += 1;
    } catch (err) {
      if (err instanceof WeatherProviderError) {
        this.breaker.failure();
        this.integrations.fail('weather', err.code);
      }
      result.failed += 1;
      this.logger.warn({
        event: 'weather.prewarm_cell_failed',
        code: err instanceof WeatherProviderError ? err.code : ((err as { code?: string }).code ?? (err as Error).name),
      });
    }
  }
}
