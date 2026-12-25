// `nature-earthquakes` (yarım saatte bir; WX-02, G-15). Son 3 günün depremlerini alır ve `catalog.record_earthquakes` ile yazar.
// - İdempotent: aynı deprem tek satırdır; sağlayıcı değeri düzeltirse satır güncellenir. Panelden kaldırılan kayıt yeniden açılmaz.
// - Kaynak kapalıysa çağrı yapılmaz. Log'a yalnız sayı ve hata kodu yazılır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { EarthquakeConfig, WorkerConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { DATABASE, WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { EarthquakeSourceError, fetchEarthquakes } from './earthquakes.js';

const TIMEOUT_MS = 15_000;

@Injectable()
export class EarthquakesHandler implements JobHandler<'nature-earthquakes'>, OnModuleInit {
  readonly queue = 'nature-earthquakes' as const;

  private readonly logger = new Logger('Earthquakes');

  private readonly config: EarthquakeConfig;

  constructor(
    @Inject(WORKER_CONFIG) config: WorkerConfig,
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.earthquakes;
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(_data: Record<string, never>, ctx: JobContext): Promise<void> {
    const written = await this.run(ctx.signal);
    if (written > 0) this.logger.log({ event: 'nature.earthquakes', written });
  }

  /** Eklenen ya da değişen satır sayısı. */
  async run(signal?: AbortSignal): Promise<number> {
    if (this.config.provider === 'disabled') return 0;
    let events;
    try {
      events = await fetchEarthquakes(this.config, { timeoutMs: TIMEOUT_MS, signal });
      this.integrations.ok('earthquakes');
    } catch (err) {
      const code = err instanceof EarthquakeSourceError ? err.code : 'other';
      this.integrations.fail('earthquakes', code);
      this.logger.warn({ event: 'nature.earthquakes_failed', code });
      throw err;
    }
    if (events.length === 0) return 0;
    const { rows } = await sql<{ n: number }>`SELECT catalog.record_earthquakes(${JSON.stringify(events)}::jsonb) AS n`.execute(this.db);
    return Number(rows[0]?.n ?? 0);
  }
}
