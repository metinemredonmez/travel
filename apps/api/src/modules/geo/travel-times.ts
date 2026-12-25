// Sürüş süresi okuma yolu (GEO-02; PRD RAD-05, §4.2 madde 6, §4.7; 40 §10.2, §18; ARC-05, EXC-01, RES-01).
// Radar (RAD-B) ve grup radarı (GRP-05) buradan okur. Sıra:
// 1. Etkin veri sürümü yoksa ya da rotalama kapalıysa → yaklaşık süre (kuş uçuşu × dolambaç / hız).
// 2. geo.travel_time_cache: (hücre, tesis, etkin sürüm) geçerli satırları tek sorguda.
// 3. Eksik çiftler için Valhalla matrisi: 1×N ya da M×N (≤ 2.500 çift/istek); bütün çağrılar için ortak 1,5 sn;
//    süreç başına eşzamanlılık kapısı (dolarsa beklemeden yaklaşık); devre kesici; aynı anda aynı istek tek kez.
//    Tek kötü konum bütün isteği düşürdüğünde (170/171) parça bölünerek ayrılır (valhalla.ts `solveMatrix`).
// 4. Motor sonucu önbelleğe yazılır (7 gün); başarısız parçadaki çiftler yaklaşık süreye düşer (önbelleğe yazılmaz).
// Rotalama kritik olmayan bağımlılıktır: veritabanı ya da motor hatası isteği düşürmez, yalnız `approximate` döner.
// Süre her zaman hücre merkezinden hesaplanır; ham konum gelmez ve log'a koordinat yazılmaz (İL-10).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import type { ApiConfig, RoutingConfig } from '../../platform/config.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { approxTravel, haversineM, MATRIX_MAX_CROW_M } from './approx.js';
import { type Cell, cellFromStored } from './cells.js';
import { ConcurrencyGate } from './gate.js';
import { type ActiveDataset, type StoredTravel, TravelTimeRepository } from './travel-time-repository.js';
import {
  fetchMatrix,
  ISOLATABLE_ENGINE_CODES,
  type MatrixCell,
  type MatrixOutcome,
  RoutingProviderError,
  type SolvedMatrix,
  type SolveStats,
  solveMatrix,
  targetChunks,
} from './valhalla.js';

/**
 * Arama yolunda matris için toplam süre (40 §10.2; paralel parçalar ve bölme çağrıları dahil). §18'deki 800 ms
 * bu ölçümle 1,5 sn'ye hizalandı (40 §10).
 */
export const MATRIX_TIMEOUT_MS = 1_500;
/**
 * Arama yolunda istek başına en çok hedef. Ölçüm (yerel, 4 iş parçacığı): 1×200 tek istekte 2,4 sn, 50'lik
 * paralel parçalarla 0,65 sn; 1×120 30'luk parçalarla 0,33 sn; 24×100 25'lik parçalarla 1,15 sn (40 §10).
 */
export const REQUEST_CHUNK_TARGETS = 30;
/** Kalan süre bundan azsa yeni çağrı başlatılmaz. */
const MIN_CALL_MS = 100;
/** Parça başına en çok motor çağrısı (bölme dahil): bir kötü konum ~1 + 2·⌈log₂1000⌉ = 21. */
export const ISOLATE_MAX_CALLS = 24;
/** Kapı: süreç başına eşzamanlı matris çağrısı, kuyruk ve en uzun bekleme (Varsayım; yük testiyle ayarlanır). */
export const GATE_MAX = 8;
export const GATE_QUEUE = 16;
export const GATE_WAIT_MS = 250;
/** Grup radarında en çok üye hücresi (PRD §6: grup ≤ 24 kişi; aynı hücredekiler birleşir). */
export const MAX_ORIGINS = 30;
/** Kaba filtreden sonra tek aramadaki en çok aday (40 §10 Varsayım: çoğunlukla < 300). */
export const MAX_TARGETS = 1_000;
/** Etkin veri sürümü süreç içinde bu kadar önbellekte tutulur. */
const DATASET_TTL_MS = 30_000;
const TOUCH_TTL_MS = 3_600_000;
const TOUCH_MEMO_MAX = 10_000;

/** Süre gösterilen her kartta ve "Nasıl sıralıyoruz?" sayfasında (40 §10.4, ODbL md. 4.3). */
export const ROUTING_ATTRIBUTION = 'Sürüş süreleri OpenStreetMap verisiyle hesaplanır (© OpenStreetMap katkıcıları, ODbL)';

export type RoutingStatus = 'available' | 'approximate';

export interface TravelOrigin {
  /** H3 r8 hücre, saklama biçimi (`ResolvedOrigin.cellStored`). */
  cellStored: string;
  districtId: string | null;
}

export interface TravelTarget {
  placeId: string;
  lat: number;
  lon: number;
}

export interface TravelTime {
  /** Tek yön, trafiksiz (sn). null: yol ağında bağlantı yok ya da kuş uçuşu matris sınırının ötesinde. */
  durationS: number | null;
  distanceM: number | null;
  /** Kuş uçuşundan türetildi (PRD §4.7); radar sert filtreyi × APPROX_FILTER_SLACK gevşetir. */
  approximate: boolean;
}

export interface OriginTravelTimes {
  status: RoutingStatus;
  times: Map<string, TravelTime>;
}

export interface TravelTimesResult {
  /** 43-openapi `routingStatus`: hedeflerden biri bile yaklaşıksa `approximate`. */
  status: RoutingStatus;
  /** Kullanılan veri sürümü (`routingDataVersion`); rotalama yoksa null. */
  dataset: string | null;
  attribution: string;
  /** Anahtar: `cellStored`. */
  byOrigin: Map<string, OriginTravelTimes>;
}

interface Pair {
  origin: number;
  target: TravelTarget;
}

@Injectable()
export class TravelTimes {
  private readonly logger = new Logger('Routing');

  private readonly config: RoutingConfig;

  readonly breaker: CircuitBreaker;

  readonly gate = new ConcurrencyGate(GATE_MAX, GATE_QUEUE);

  private readonly inflight = new Map<string, Promise<SolvedMatrix>>();

  private datasetCache: { value: ActiveDataset | null; at: number } | null = null;

  private readonly touched = new Map<string, number>();

  constructor(
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly repository: TravelTimeRepository,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.routing;
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      // LOG-01: devre açılması alarm sinyalidir (40 §17: approximate oranı alarmı ayrıca).
      if (state === 'open') this.logger.error({ event: 'routing.circuit_open', engine: 'valhalla' });
      else this.logger.log({ event: `routing.circuit_${state}`, engine: 'valhalla' });
    });
    integrations.watch('routing', () => this.breaker.state());
  }

  /** Tek kişilik arama (1×N). */
  async fromOrigin(origin: TravelOrigin, targets: TravelTarget[]): Promise<OriginTravelTimes & { dataset: string | null; attribution: string }> {
    const r = await this.fromOrigins([origin], targets);
    const o = r.byOrigin.get(cellFromStored(origin.cellStored).stored) as OriginTravelTimes;
    return { ...o, dataset: r.dataset, attribution: r.attribution };
  }

  /** Grup radarı (M×N): her üye hücresi için aynı hedefler. Aynı hücredeki üyeler tek kaynak sayılır. */
  async fromOrigins(origins: TravelOrigin[], targets: TravelTarget[]): Promise<TravelTimesResult> {
    const cells = this.uniqueCells(origins);
    const uniqueTargets = this.uniqueTargets(targets);
    await this.touchCells(cells);

    const dataset = await this.activeDataset();
    const results = cells.map(() => new Map<string, TravelTime>());
    const pending: Pair[][] = cells.map(() => []);

    cells.forEach(({ cell }, i) => {
      for (const t of uniqueTargets) {
        // Motorun mesafe sınırı bütün isteği reddeder; menzil zaten bu uzaklığa izin vermez (PRD §4.2).
        if (haversineM(cell, t) > MATRIX_MAX_CROW_M) results[i]?.set(t.placeId, { durationS: null, distanceM: null, approximate: false });
        else pending[i]?.push({ origin: i, target: t });
      }
    });

    if (this.config.provider === 'valhalla' && dataset !== null) {
      await Promise.all(
        cells.map(async ({ cell }, i) => {
          const wanted = pending[i] ?? [];
          if (wanted.length === 0) return;
          const hits = await this.repository
            .read(
              cell.stored,
              wanted.map((p) => p.target.placeId),
              dataset.version,
            )
            .catch((err: unknown) => {
              this.logger.error({ event: 'routing.cache_read_failed', code: dbCode(err) });
              return new Map<string, StoredTravel>();
            });
          pending[i] = wanted.filter((p) => {
            const hit = hits.get(p.target.placeId);
            if (!hit) return true;
            results[i]?.set(p.target.placeId, { durationS: hit.durationS, distanceM: hit.distanceM, approximate: false });
            return false;
          });
        }),
      );
      await this.computeMissing(cells, pending, results, dataset.version);
    }

    // Kalan her çift (rotalama kapalı, sürüm yok, motor hatası, kapı dolu) yaklaşık süreye düşer.
    let approximate = false;
    const byOrigin = new Map<string, OriginTravelTimes>();
    cells.forEach(({ cell }, i) => {
      let originApprox = false;
      for (const p of pending[i] ?? []) {
        const a = approxTravel(cell, p.target);
        results[i]?.set(p.target.placeId, { durationS: a.durationS, distanceM: a.distanceM, approximate: true });
        originApprox = true;
      }
      approximate ||= originApprox;
      byOrigin.set(cell.stored, { status: originApprox ? 'approximate' : 'available', times: results[i] ?? new Map<string, TravelTime>() });
    });
    return {
      status: approximate ? 'approximate' : 'available',
      dataset: dataset?.version ?? null,
      attribution: ROUTING_ATTRIBUTION,
      byOrigin,
    };
  }

  /** Eksik çiftler için matris; başarılı çiftler `pending`'den çıkarılır, sonuçlar yazılır. */
  private async computeMissing(
    cells: { cell: Cell }[],
    pending: Pair[][],
    results: Map<string, TravelTime>[],
    dataset: string,
  ): Promise<void> {
    const sourceIdx = cells.map((_, i) => i).filter((i) => (pending[i]?.length ?? 0) > 0);
    if (sourceIdx.length === 0) return;
    const union = new Map<string, TravelTarget>();
    for (const i of sourceIdx) for (const p of pending[i] ?? []) union.set(p.target.placeId, p.target);
    const sources = sourceIdx.map((i) => cells[i]?.cell as Cell);
    const chunks = targetChunks(
      sources.length,
      [...union.values()].sort((a, b) => a.placeId.localeCompare(b.placeId)),
      REQUEST_CHUNK_TARGETS,
    );
    const deadline = Date.now() + MATRIX_TIMEOUT_MS;

    const computed = sourceIdx.map(() => new Map<string, MatrixCell>());
    await Promise.all(
      chunks.map(async (chunk) => {
        const matrix = await this.matrixOnce(dataset, sources, chunk, deadline);
        matrix.forEach((row, s) =>
          row.forEach((c, t) => {
            if (c) computed[s]?.set((chunk[t] as TravelTarget).placeId, c);
          }),
        );
      }),
    );

    await Promise.all(
      sourceIdx.map(async (i, s) => {
        const got = computed[s] as Map<string, MatrixCell>;
        const toStore: StoredTravel[] = [];
        pending[i] = (pending[i] ?? []).filter((p) => {
          const c = got.get(p.target.placeId);
          if (!c) return true;
          results[i]?.set(p.target.placeId, { durationS: c.durationS, distanceM: c.distanceM, approximate: false });
          toStore.push({ placeId: p.target.placeId, durationS: c.durationS, distanceM: c.distanceM, status: c.durationS === null ? 'unreachable' : 'ok' });
          return false;
        });
        const cell = cells[i]?.cell as Cell;
        if (toStore.length === 0 || !this.touched.has(cell.stored)) return;
        await this.repository.upsert(cell.stored, dataset, toStore).catch((err: unknown) => {
          this.logger.error({ event: 'routing.cache_write_failed', code: dbCode(err) });
        });
      }),
    );
  }

  /**
   * Aynı (sürüm, kaynaklar, hedefler) için aynı anda tek çözüm (bölme çağrıları dahil). Bilinmeyen hücre
   * (hata, kapı dolu, süre bitti) `undefined`.
   */
  private matrixOnce(dataset: string, sources: Cell[], targets: TravelTarget[], deadline: number): Promise<SolvedMatrix> {
    const key = `${dataset}|${sources.map((s) => s.stored).join(',')}|${targets.map((t) => t.placeId).join(',')}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const stats: SolveStats = { calls: 0, isolated: 0 };
    const p = solveMatrix(sources, targets, (s, t) => this.callMatrix(s, t, deadline), ISOLATE_MAX_CALLS, stats)
      .then((m) => {
        // Veri kalitesi sinyali: yayındaki bir tesis ya da çıkış hücresi yol ağına bağlanamıyor (koordinat yazılmaz).
        if (stats.isolated > 0) this.logger.warn({ event: 'routing.matrix_isolated', engine: 'valhalla', isolated: stats.isolated, calls: stats.calls });
        return m;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async callMatrix(sources: Cell[], targets: TravelTarget[], deadline: number): Promise<MatrixOutcome> {
    const waitMs = Math.min(GATE_WAIT_MS, deadline - Date.now() - MIN_CALL_MS);
    if (waitMs < 0) return { kind: 'failed' };
    const release = await this.gate.acquire(waitMs);
    if (release === null) {
      this.logger.warn({ event: 'routing.gate_full', inFlight: this.gate.inFlight, queued: this.gate.queued });
      return { kind: 'failed' };
    }
    try {
      const timeoutMs = deadline - Date.now();
      if (timeoutMs < MIN_CALL_MS || !this.breaker.tryAcquire()) return { kind: 'failed' };
      try {
        const matrix = await fetchMatrix(this.config, sources, targets, { timeoutMs });
        this.breaker.success();
        this.integrations.ok('routing');
        return { kind: 'ok', matrix };
      } catch (err) {
        const code = err instanceof RoutingProviderError ? err.code : 'unknown';
        const engineCode = err instanceof RoutingProviderError ? err.engineCode : null;
        // Motor isteği reddettiyse sağlıklıdır; devre kesiciye hata sayılmaz (yarı açık deneme de kapanır).
        if (code === 'rejected') {
          this.breaker.success();
          this.integrations.ok('routing');
          // Tek konum redleri bölünerek ayrılır (beklenen yol); diğer redler bizim hatamızdır.
          if (engineCode !== null && ISOLATABLE_ENGINE_CODES.has(engineCode)) return { kind: 'rejected', engineCode };
        } else {
          this.breaker.failure();
          this.integrations.fail('routing', code);
        }
        this.logger[code === 'rejected' ? 'error' : 'warn']({
          event: 'routing.matrix_failed',
          engine: 'valhalla',
          code,
          engineCode,
          pairs: sources.length * targets.length,
        });
        return code === 'rejected' ? { kind: 'rejected', engineCode } : { kind: 'failed' };
      }
    } finally {
      release();
    }
  }

  private async activeDataset(): Promise<ActiveDataset | null> {
    const now = Date.now();
    if (this.datasetCache && now - this.datasetCache.at < DATASET_TTL_MS) return this.datasetCache.value;
    try {
      const value = await this.repository.activeDataset();
      this.datasetCache = { value, at: now };
      return value;
    } catch (err) {
      this.logger.error({ event: 'routing.dataset_read_failed', code: dbCode(err) });
      // Okunamazsa son bilinen değer; hiç yoksa yaklaşık süre.
      return this.datasetCache?.value ?? null;
    }
  }

  /** Çıkış hücresini kaydeder (ön hesap girdisi). Yazılamazsa sonuç yine döner, yalnız önbelleğe yazılmaz. */
  private async touchCells(cells: { cell: Cell; districtId: string | null }[]): Promise<void> {
    const now = Date.now();
    await Promise.all(
      cells.map(async ({ cell, districtId }) => {
        const last = this.touched.get(cell.stored);
        if (last !== undefined && now - last < TOUCH_TTL_MS) return;
        try {
          await this.repository.touchCell(cell, districtId);
          if (this.touched.size >= TOUCH_MEMO_MAX) this.touched.clear();
          this.touched.set(cell.stored, now);
        } catch (err) {
          this.touched.delete(cell.stored);
          this.logger.error({ event: 'routing.cell_write_failed', code: dbCode(err) });
        }
      }),
    );
  }

  private uniqueCells(origins: TravelOrigin[]): { cell: Cell; districtId: string | null }[] {
    if (origins.length === 0 || origins.length > MAX_ORIGINS) throw new RangeError('Geçersiz çıkış sayısı');
    const out = new Map<string, { cell: Cell; districtId: string | null }>();
    for (const o of origins) {
      if (o.districtId !== null && !UUID_PATTERN.test(o.districtId)) throw new RangeError('Geçersiz ilçe kimliği');
      const cell = cellFromStored(o.cellStored);
      if (!out.has(cell.stored)) out.set(cell.stored, { cell, districtId: o.districtId });
    }
    return [...out.values()];
  }

  private uniqueTargets(targets: TravelTarget[]): TravelTarget[] {
    if (targets.length > MAX_TARGETS) throw new RangeError('Hedef sınırı aşıldı');
    const out = new Map<string, TravelTarget>();
    for (const t of targets) {
      if (!UUID_PATTERN.test(t.placeId)) throw new RangeError('Geçersiz tesis kimliği');
      if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon) || Math.abs(t.lat) > 90 || Math.abs(t.lon) > 180) {
        throw new RangeError('Geçersiz tesis konumu');
      }
      out.set(t.placeId, { placeId: t.placeId, lat: t.lat, lon: t.lon });
    }
    return [...out.values()];
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function dbCode(err: unknown): string {
  return (err as { code?: string }).code ?? (err as Error).name;
}
