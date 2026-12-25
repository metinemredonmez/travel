// Menzil alanı (RAD-10; 40 §10.2, §18; ARC-05, EXC-01, RES-01): bir çıkış hücresinden belli sürede araçla gidilebilen alan.
// - Sıra: etkin sürümün önbelleği (7 gün) → Valhalla isokronu → yaklaşık daire. Yaklaşık alan saklanmaz.
// - Alan çıkış noktasını ele verir: kimin göreceğine çağıran karar verir (radar yalnız aramanın sahibine açar; İL-10).
// - Motor çağrısı aramadan uzun sürer (240 dk ≈ 3 sn). Bu yüzden kapısı ve devre kesicisi ayrıdır: menzil alanı takılırsa
//   arama yaklaşık süreye düşmez. Aynı anda aynı alan bir kez hesaplanır.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../platform/circuit-breaker.js';
import type { ApiConfig, RoutingConfig } from '../../platform/config.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { API_CONFIG } from '../../platform/tokens.js';
import { approxRadiusM } from './approx.js';
import { type Cell, cellFromStored } from './cells.js';
import { ConcurrencyGate } from './gate.js';
import { TravelTimeRepository } from './travel-time-repository.js';
import { type AreaCoordinates, fetchIsochrone, type LatLon, RoutingProviderError } from './valhalla.js';

export const REACH_TIMEOUT_MS = 6_000;
/** Süreç başına aynı anda en çok hesap ve kuyruk (Varsayım; yük testiyle ayarlanır). */
export const REACH_GATE_MAX = 2;
export const REACH_GATE_QUEUE = 4;
const GATE_WAIT_MS = 2_000;
const CIRCLE_POINTS = 48;

export interface ReachArea {
  /** `approximate`: rotalama yok ya da yanıt vermedi; alan kuş uçuşundan türetilmiş dairedir. */
  status: 'available' | 'approximate';
  area: AreaCoordinates;
}

/** Yaklaşık menzil: ölçülmüş dolambaç ve hız katsayılarıyla (approx.ts) kuş uçuşu daire. */
export function reachCircle(at: LatLon, minutes: number): AreaCoordinates {
  const degrees = approxRadiusM(minutes) / 111_195, round = (n: number): number => Math.round(n * 1e3) / 1e3;
  const ring = Array.from({ length: CIRCLE_POINTS + 1 }, (_, i): [number, number] => {
    const a = ((i % CIRCLE_POINTS) / CIRCLE_POINTS) * 2 * Math.PI;
    return [round(at.lon + (degrees * Math.sin(a)) / Math.cos((at.lat * Math.PI) / 180)), round(at.lat + degrees * Math.cos(a))];
  });
  return [[ring]];
}

@Injectable()
export class ReachAreas {
  private readonly logger = new Logger('Routing');

  private readonly config: RoutingConfig;

  readonly breaker: CircuitBreaker;

  readonly gate = new ConcurrencyGate(REACH_GATE_MAX, REACH_GATE_QUEUE);

  private readonly inflight = new Map<string, Promise<AreaCoordinates | null>>();

  constructor(
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly repository: TravelTimeRepository,
    private readonly integrations: IntegrationMonitor,
  ) {
    this.config = config.routing;
    this.breaker = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => {
      if (state === 'open') this.logger.error({ event: 'routing.reach_circuit_open', engine: 'valhalla' });
      else this.logger.log({ event: `routing.reach_circuit_${state}`, engine: 'valhalla' });
    });
  }

  async from(origin: { cellStored: string; districtId: string | null }, minutes: number): Promise<ReachArea> {
    const cell = cellFromStored(origin.cellStored);
    const area = this.config.provider === 'valhalla' ? await this.routed(cell, origin.districtId, minutes) : null;
    return area ? { status: 'available', area } : { status: 'approximate', area: reachCircle(cell, minutes) };
  }

  private async routed(cell: Cell, districtId: string | null, minutes: number): Promise<AreaCoordinates | null> {
    let dataset: string | null;
    try {
      dataset = (await this.repository.activeDataset())?.version ?? null;
      if (dataset === null) return null;
      const hit = await this.repository.readArea(cell.stored, minutes, dataset);
      if (hit) return hit;
    } catch (err) {
      this.logger.error({ event: 'routing.reach_read_failed', code: dbCode(err) });
      return null;
    }
    const key = `${dataset}|${cell.stored}|${minutes}`, running = this.inflight.get(key);
    if (running) return running;
    const work = this.compute(cell, districtId, minutes, dataset).finally(() => this.inflight.delete(key));
    this.inflight.set(key, work);
    return work;
  }

  private async compute(cell: Cell, districtId: string | null, minutes: number, dataset: string): Promise<AreaCoordinates | null> {
    const area = await this.call(cell, minutes);
    if (area) {
      try {
        // Arama eski olabilir: hücre satırı saklamayla silinmişse yeniden açılır (kullanım zamanı ilerlemez).
        await this.repository.touchCell(cell, districtId, false);
        await this.repository.storeArea(cell.stored, minutes, dataset, area);
      } catch (err) {
        this.logger.error({ event: 'routing.reach_write_failed', code: dbCode(err) });
      }
    }
    return area;
  }

  private async call(cell: Cell, minutes: number): Promise<AreaCoordinates | null> {
    const release = await this.gate.acquire(GATE_WAIT_MS);
    if (release === null) {
      this.logger.warn({ event: 'routing.reach_gate_full', inFlight: this.gate.inFlight, queued: this.gate.queued });
      return null;
    }
    try {
      if (!this.breaker.tryAcquire()) return null;
      try {
        const area = await fetchIsochrone(this.config, cell, minutes, { timeoutMs: REACH_TIMEOUT_MS });
        this.breaker.success();
        this.integrations.ok('routing');
        return area;
      } catch (err) {
        const code = err instanceof RoutingProviderError ? err.code : 'unknown';
        // Motor isteği reddettiyse (ör. yakında yol yok) sağlıklıdır.
        if (code === 'rejected') {
          this.breaker.success();
          this.integrations.ok('routing');
        } else {
          this.breaker.failure();
          this.integrations.fail('routing', code);
        }
        this.logger.warn({ event: 'routing.reach_failed', engine: 'valhalla', code, engineCode: err instanceof RoutingProviderError ? err.engineCode : null, minutes });
        return null;
      }
    } finally {
      release();
    }
  }
}

function dbCode(err: unknown): string {
  return (err as { code?: string }).code ?? (err as Error).name;
}
