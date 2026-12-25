// `travel-matrix-prewarm` (gece 01:10–06:10 saatte bir; 40 §10.2 "Ön hesap", §12.2). İstanbul ilçe merkez
// hücreleri + son 30 günde kullanılan en yeni 500 hücre × yayındaki konaklamalar için süreleri önceden hesaplar;
// arama motoru beklemez. Sonra süresi geçen ve etkin olmayan sürüme ait satırları ve kullanılmayan hücreleri siler.
// - İdempotent: etkin sürümle en az 2 gün daha geçerli çift atlanır; yeniden deneme çift çağrı üretmez.
// - Sınırlı (RES-01): hücre başına 1×N, 50'lik hedef parçalarıyla (1×50 ~0,45 sn, 13.12.2026 ölçümü); aynı anda
//   2 hücre, istek başına 5 sn, iş başına 100 sn bütçe. Bütçe biterse ya da devre açılırsa kalan hücreler sonraki
//   çalışmaya kalır.
// - Yol ağına bağlanamayan tek tesis bütün isteği düşürür (170/171); parça bölünerek ayrılır, o çift "unreachable"
//   yazılır (hücre başına en çok PREWARM_ISOLATE_MAX_CALLS çağrı). Böylece arama yolu ertesi gün bölme yapmaz.
// - "Tesis hâlâ yayında mı" (40 §12.2): hedef listesi her çalışmada yayın görünümünden okunur.
// - Bölge içi tesis-tesis süreleri (aktivite ≤ 30 dk, yeme-içme ≤ 20 dk) plan bileşimiyle (RAD-B) gelir.
// - Log'a yalnız sayılar ve hata kodları yazılır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import type { RoutingConfig, WorkerConfig } from '../../platform/config.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { WORKER_CONFIG } from '../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { haversineM, MATRIX_MAX_CROW_M } from './approx.js';
import { type Cell, cellFromStored } from './cells.js';
import { type PlacePoint, type StoredTravel, TravelTimeRepository } from './travel-time-repository.js';
import { fetchMatrix, ISOLATABLE_ENGINE_CODES, type MatrixOutcome, RoutingProviderError, type SolveStats, solveMatrix, targetChunks } from './valhalla.js';

export const MAX_RECENT_CELLS = 500;
export const MAX_PREWARM_TARGETS = 2_500;
const CONCURRENCY = 2;
const PREWARM_TIMEOUT_MS = 5_000;
/** İstek başına en çok hedef (motor süresi hedef sayısıyla doğrusal; valhalla.ts `targetChunks`). */
export const PREWARM_CHUNK_TARGETS = 50;
/** Parça başına en çok çağrı (bölme dahil): birkaç kötü tesisi ayırmaya yeter. */
export const PREWARM_ISOLATE_MAX_CALLS = 48;
/** Yeni çağrı başlatma bütçesi; kuyruk süre sınırı (120 sn) bütçe + son çağrı + temizlik payını karşılar. */
export const PREWARM_BUDGET_MS = 100_000;
/** Bu kadar süre daha geçerli olan çift yeniden hesaplanmaz (7 günlük saklama içinde ~5 günde bir yenileme). */
export const REFRESH_BEFORE_MS = 2 * 24 * 3600 * 1000;

/** Yeniden denenebilir hata: hiçbir hücre hesaplanamadı. */
class PrewarmFailedError extends Error {
  readonly code = 'travel_prewarm_failed';
}

export interface TravelPrewarmResult {
  origins: number;
  targets: number;
  /** Motora sorulan çift sayısı. */
  computed: number;
  /** Bütün çiftleri hâlâ geçerli olan hücre. */
  fresh: number;
  skipped: number;
  failed: number;
  purged: number;
  purgedCells: number;
}

@Injectable()
export class TravelMatrixPrewarmHandler implements JobHandler<'travel-matrix-prewarm'>, OnModuleInit {
  readonly queue = 'travel-matrix-prewarm' as const;

  private readonly logger = new Logger('RoutingPrewarm');

  private readonly config: RoutingConfig;

  readonly breaker: CircuitBreaker;

  constructor(
    @Inject(WORKER_CONFIG) config: WorkerConfig,
    private readonly repository: TravelTimeRepository,
    private readonly registry: JobRegistry,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.routing;
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      if (state === 'open') this.logger.error({ event: 'routing.circuit_open', engine: 'valhalla', process: 'worker' });
    });
    integrations.watch('routing', () => this.breaker.state());
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(_data: Record<string, never>, ctx: JobContext): Promise<void> {
    const r = await this.run(ctx.signal);
    this.logger.log({ event: 'routing.prewarm', ...r });
    // Hiçbir hücre hesaplanamadıysa yeniden denenir; kısmi başarı yeterli.
    if (r.computed === 0 && r.failed > 0) throw new PrewarmFailedError('travel_prewarm_failed');
  }

  async run(signal?: AbortSignal, budgetMs = PREWARM_BUDGET_MS): Promise<TravelPrewarmResult> {
    const deadline = Date.now() + budgetMs;
    const result: TravelPrewarmResult = { origins: 0, targets: 0, computed: 0, fresh: 0, skipped: 0, failed: 0, purged: 0, purgedCells: 0 };
    const dataset = await this.repository.activeDataset();
    if (this.config.provider === 'valhalla' && dataset !== null) {
      const origins = await this.repository.precomputeOrigins(MAX_RECENT_CELLS);
      const targets = await this.repository.publishedAccommodations(MAX_PREWARM_TARGETS + 1);
      if (targets.length > MAX_PREWARM_TARGETS) {
        this.logger.warn({ event: 'routing.prewarm_truncated', limit: MAX_PREWARM_TARGETS });
        targets.length = MAX_PREWARM_TARGETS;
      }
      result.origins = origins.length;
      result.targets = targets.length;
      if (targets.length > 0) {
        let next = 0;
        const worker = async (): Promise<void> => {
          while (next < origins.length) {
            const o = origins[next++] as (typeof origins)[number];
            if (signal?.aborted || Date.now() >= deadline || !this.breaker.tryAcquire()) {
              result.skipped += 1;
              continue;
            }
            await this.warm(o.cellStored, o.districtId, targets, dataset.version, result, signal);
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      }
    }
    result.purged = await this.repository.purge(dataset?.version ?? null);
    result.purgedCells = await this.repository.purgeCells();
    return result;
  }

  /** Bir çıkış hücresi. Devre kesici izni alınmış olarak çağrılır; her yolda sonuç bildirilir. */
  private async warm(
    cellStored: string,
    districtId: string | null,
    targets: PlacePoint[],
    dataset: string,
    result: TravelPrewarmResult,
    signal?: AbortSignal,
  ): Promise<void> {
    let cell: Cell;
    let todo: PlacePoint[];
    try {
      cell = cellFromStored(cellStored);
      const within = targets.filter((t) => haversineM(cell, t) <= MATRIX_MAX_CROW_M);
      const valid = await this.repository.read(
        cell.stored,
        within.map((t) => t.placeId),
        dataset,
        REFRESH_BEFORE_MS,
      );
      todo = within.filter((t) => !valid.has(t.placeId));
      if (todo.length > 0) await this.repository.touchCell(cell, districtId, false);
    } catch (err) {
      // Veritabanı hatası motorun sağlığı değildir: yarı açık deneme kapanır, sayılmaz.
      this.breaker.success();
      result.failed += 1;
      this.logger.warn({ event: 'routing.prewarm_cell_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      return;
    }
    if (todo.length === 0) {
      this.breaker.success();
      result.fresh += 1;
      return;
    }
    // Motor hatası çağrı içinde yakalanır (bilinmeyen hücre); veritabanı hatası dıştaki catch'e düşer.
    let engineError: RoutingProviderError | null = null;
    const stats: SolveStats = { calls: 0, isolated: 0 };
    const call = async (s: Cell[], t: PlacePoint[]): Promise<MatrixOutcome> => {
      if (signal?.aborted || engineError) return { kind: 'failed' };
      try {
        const matrix = await fetchMatrix(this.config, s, t, { timeoutMs: PREWARM_TIMEOUT_MS, signal });
        this.integrations.ok('routing');
        return { kind: 'ok', matrix };
      } catch (err) {
        if (err instanceof RoutingProviderError && err.code === 'rejected') {
          this.integrations.ok('routing');
          if (err.engineCode === null || !ISOLATABLE_ENGINE_CODES.has(err.engineCode)) {
            this.logger.error({ event: 'routing.matrix_failed', engine: 'valhalla', process: 'worker', code: err.code, engineCode: err.engineCode });
          }
          return { kind: 'rejected', engineCode: err.engineCode };
        }
        engineError = err instanceof RoutingProviderError ? err : new RoutingProviderError('network');
        this.integrations.fail('routing', engineError.code);
        return { kind: 'failed' };
      }
    };
    try {
      for (const chunk of targetChunks(1, todo, PREWARM_CHUNK_TARGETS)) {
        const [row] = await solveMatrix([cell], chunk, call, PREWARM_ISOLATE_MAX_CALLS, stats);
        const rows: StoredTravel[] = [];
        (row ?? []).forEach((c, j) => {
          if (!c) return;
          rows.push({
            placeId: (chunk[j] as PlacePoint).placeId,
            durationS: c.durationS,
            distanceM: c.distanceM,
            status: c.durationS === null ? 'unreachable' : 'ok',
          });
        });
        if (rows.length > 0) await this.repository.upsert(cell.stored, dataset, rows);
        result.computed += rows.length;
        if (engineError) break;
      }
    } catch (err) {
      this.breaker.success();
      result.failed += 1;
      this.logger.warn({ event: 'routing.prewarm_cell_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      return;
    }
    if (stats.isolated > 0) this.logger.warn({ event: 'routing.matrix_isolated', engine: 'valhalla', process: 'worker', isolated: stats.isolated });
    const failure = engineError as RoutingProviderError | null;
    if (failure) {
      this.breaker.failure();
      result.failed += 1;
      this.logger.warn({ event: 'routing.prewarm_cell_failed', code: failure.code, engineCode: failure.engineCode });
    } else {
      // Bölünemeyen red (bizim hatamız) motorun sağlığı değildir.
      this.breaker.success();
    }
  }
}
