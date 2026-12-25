// `provider-sync` (ADM-18; 40 §12.2): 15 dakikada bir. Önce saklama (sağlayıcı kapalıyken de), sonra vakti gelen denetimler.
// - Yer listesi haftalık, bağlı ürünün durumu günlük, satış bildirimi saatlik (sağlayıcının istediği aralıklar).
// - Reddedilen anahtarla kendiliğinden yeniden denenmez: yönetici anahtarı düzeltince ya da elle deneyince sürer.
// - Deneme ortamında yalnız yer listesi yenilenir: bağlı ürünler ve satışlar gerçek ortamdadır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { OFFER_PROVIDERS, type OfferProviderCode } from '../../../platform/offer-providers.js';
import { DATABASE } from '../../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from '../../../platform/worker/jobs.js';
import { type CallScope, ProviderGateway, type ProviderSettings, ProviderUnavailable } from './gateway.js';
import { type ProviderBookingEvent, ProviderCallError } from './provider.js';
import { ProviderStore } from './store.js';

const HOUR = 3_600_000;
const DESTINATIONS_EVERY = 7 * 24 * HOUR;
const BOOKINGS_EVERY = HOUR;
/** İlk sorguda ne kadar geriye bakılır; sonraki sorgular bir saat örtüşür (aynı olay ikinci kez yazılmaz). */
const BOOKINGS_FIRST = 30 * 24 * HOUR;
const MAX_PRODUCTS = 50;
const MAX_PAGES = 10;
const BUDGET_MS = 90_000;

type BookingFrom = { since: Date } | { cursor: string };
type BookingPage = { events: ProviderBookingEvent[]; next: string | null };

export interface ProviderSyncResult {
  removed: number;
  destinations: number;
  products: number;
  bookings: number;
  stopped: string | null;
}

@Injectable()
export class ProviderSyncHandler implements JobHandler<'provider-sync'>, OnModuleInit {
  readonly queue = 'provider-sync' as const;

  private readonly logger = new Logger('ProviderSync');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly gateway: ProviderGateway,
    private readonly store: ProviderStore,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(_data: Record<string, never>, ctx: Pick<JobContext, 'signal'>): Promise<void> {
    const { rows } = await sql<{ requests: number; offers: number; calls: number; bookings: number }>`SELECT * FROM outbound.sweep_provider_data()`.execute(this.db);
    const swept = rows[0];
    const removed = swept === undefined ? 0 : swept.requests + swept.offers + swept.calls + swept.bookings;
    for (const code of OFFER_PROVIDERS) {
      const result = await this.run(code, ctx.signal, removed);
      if (result.destinations + result.products + result.bookings > 0 || result.stopped !== null) this.logger.log({ event: 'provider.sync', provider: code, ...result });
    }
  }

  async run(code: OfferProviderCode, signal: AbortSignal, removed = 0): Promise<ProviderSyncResult> {
    const result: ProviderSyncResult = { removed, destinations: 0, products: 0, bookings: 0, stopped: null };
    const s = await this.gateway.settings(code);
    if (!s.enabled) return result;
    if (s.last_error_code === 'auth' && (s.last_ok_at === null || (s.last_error_at !== null && s.last_error_at > s.last_ok_at))) return { ...result, stopped: 'auth' };
    // Ortam çalışma sırasında panelde değişirse kalan çağrılar yapılmaz (`stale`).
    const scope: CallScope = { environment: s.environment, signal, sync: true };
    const until = Date.now() + BUDGET_MS;
    const due = (at: Date | null, every: number): boolean => at === null || Date.now() - at.getTime() >= every;
    try {
      if (due(s.destinations_at, DESTINATIONS_EVERY)) {
        const places = await this.gateway.call(code, 'destinations', scope, (p, o) => p.destinations(o));
        await this.store.saveDestinations(code, places);
        result.destinations = places.length;
      }
      if (s.environment !== 'production') return result;
      if (due(s.bookings_at, BOOKINGS_EVERY)) result.bookings = await this.bookings(code, s, scope);
      const { rows } = await sql<{ id: string }>`
        SELECT id FROM outbound.provider_product WHERE provider = ${code} AND checked_at < now() - interval '24 hours' ORDER BY checked_at LIMIT ${MAX_PRODUCTS}`.execute(this.db);
      for (const { id } of rows) {
        if (signal.aborted || Date.now() > until) return { ...result, stopped: 'budget' };
        await this.store.refreshProduct(code, id, scope, false);
        result.products += 1;
      }
    } catch (err) {
      // Sağlayıcının hatası işin hatası değildir: çağrı kaydında ve sağlayıcı durumunda görünür, sonraki çalışma sürdürür.
      if (err instanceof ProviderUnavailable || err instanceof ProviderCallError) return { ...result, stopped: err.code };
      throw err;
    }
    return result;
  }

  /** Yeni satış bildirimi sayısı. Sayfa sınırına takılırsa son görülen olaydan sürer. */
  private async bookings(code: OfferProviderCode, s: ProviderSettings, scope: CallScope): Promise<number> {
    const started = new Date();
    let from: BookingFrom = { since: new Date(s.bookings_at === null ? started.getTime() - BOOKINGS_FIRST : s.bookings_at.getTime() - HOUR) };
    let added = 0;
    let reached: Date | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const where: BookingFrom = from;
      const { events, next }: BookingPage = await this.gateway.call(code, 'bookings', scope, (p, o) => p.bookings(where, o));
      for (const e of events) {
        if (await this.booking(code, e)) added += 1;
        // Sağlayıcının ileri tarihli saati sonraki sorguları durdurmasın.
        if (e.at <= started && (reached === null || e.at > reached)) reached = e.at;
      }
      if (next === null) {
        reached = started;
        break;
      }
      from = { cursor: next };
    }
    await sql`UPDATE outbound.provider SET bookings_at = ${reached ?? started} WHERE code = ${code}`.execute(this.db);
    return added;
  }

  /** Veritabanının kabul etmediği tek bir bildirim atlanır ve loglanır; sayfanın gerisi yazılır (EXT-02, RES-01). */
  private async booking(code: OfferProviderCode, e: ProviderBookingEvent): Promise<boolean> {
    try {
      const { rows } = await sql<{ added: boolean }>`
        SELECT outbound.record_provider_booking(${code}, ${e.ref}, ${e.event}, ${e.productCode}, ${e.travelDate}::date, ${e.campaign}, ${e.at}) AS added`.execute(this.db);
      return rows[0]?.added === true;
    } catch (err) {
      const sqlState = (err as { code?: unknown }).code;
      if (typeof sqlState !== 'string' || !/^2[23]/.test(sqlState)) throw err;
      this.logger.warn({ event: 'provider.booking_skipped', provider: code, sqlState });
      return false;
    }
  }
}
