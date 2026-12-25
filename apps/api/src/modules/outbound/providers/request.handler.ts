// `provider-request` (ADM-18; 40 §12.2): panelin sağlayıcı isteği. Sonuç ya da hata kodu istek satırına yazılır; panel satırı
// okur. Aynı iş ikinci kez gelirse bir şey yapmaz (BUS-05).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { type OfferEnvironment, type OfferProviderCode, placeCampaign } from '../../../platform/offer-providers.js';
import { DATABASE } from '../../../platform/tokens.js';
import { type JobContext, type JobHandler, JobRegistry, PermanentJobError } from '../../../platform/worker/jobs.js';
import { type CallScope, ProviderGateway, ProviderUnavailable } from './gateway.js';
import { ProviderCallError, type ProviderItem } from './provider.js';
import { ProviderStore } from './store.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Bu kadar beklemiş istek artık çalıştırılmaz: isteyen ekranda değildir (worker kapalıyken birikenler). */
const STALE_MINUTES = 10;

interface RequestRow {
  id: string;
  provider: OfferProviderCode;
  kind: 'connect' | 'search' | 'price';
  environment: OfferEnvironment;
  place_id: string | null;
  product_id: string | null;
  term: string | null;
  destination: string | null;
  stale: boolean;
}

@Injectable()
export class ProviderRequestHandler implements JobHandler<'provider-request'>, OnModuleInit {
  readonly queue = 'provider-request' as const;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly gateway: ProviderGateway,
    private readonly store: ProviderStore,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { providerRequestId: string }, ctx: Pick<JobContext, 'signal'>): Promise<void> {
    if (!UUID_PATTERN.test(data.providerRequestId ?? '')) throw new PermanentJobError('invalid_job_data');
    const { rows } = await sql<RequestRow>`
      SELECT id, provider, kind, environment, place_id, product_id, term, destination, created_at < now() - make_interval(mins => ${STALE_MINUTES}) AS stale
        FROM outbound.provider_request WHERE id = ${data.providerRequestId}::uuid AND status = 'queued'`.execute(this.db);
    const r = rows[0];
    if (r === undefined) return;
    if (r.stale) return this.fail(r.id, 'stale');
    const scope: CallScope = { environment: r.environment, signal: ctx.signal, sync: false };
    try {
      if (r.kind === 'connect') {
        const places = await this.gateway.call(r.provider, 'destinations', scope, (p, o) => p.destinations(o));
        await this.store.saveDestinations(r.provider, places);
        await this.done(r, places.length, null);
      } else if (r.kind === 'search') {
        const found = await this.gateway.call(r.provider, 'search', scope, (p, o) =>
          p.search({ term: r.term, destination: r.destination ?? '', campaign: placeCampaign(r.place_id ?? '') }, o));
        await this.done(r, found.total, found.items);
      } else {
        await this.store.refreshProduct(r.provider, r.product_id ?? '', scope, true);
        await this.done(r, null, null);
      }
    } catch (err) {
      if (err instanceof ProviderUnavailable) return this.fail(r.id, err.code, err.retryAt);
      if (err instanceof ProviderCallError) return this.fail(r.id, err.code, (await this.gateway.settings(r.provider)).blocked_until);
      throw err;
    }
  }

  private async done(r: RequestRow, total: number | null, items: ProviderItem[] | null): Promise<void> {
    const { keep_minutes: keep } = await this.gateway.settings(r.provider);
    await sql`
      UPDATE outbound.provider_request SET status = 'done', total = ${total}, result = ${items === null ? null : JSON.stringify(items)}::jsonb, finished_at = now(),
             expires_at = now() + make_interval(mins => ${keep}::integer)
       WHERE id = ${r.id}::uuid AND status = 'queued'`.execute(this.db);
  }

  private async fail(id: string, code: string, retryAt: Date | null = null): Promise<void> {
    await sql`
      UPDATE outbound.provider_request SET status = 'failed', error_code = ${code}, retry_at = CASE WHEN ${retryAt}::timestamptz > now() THEN ${retryAt}::timestamptz END, finished_at = now()
       WHERE id = ${id}::uuid AND status = 'queued'`.execute(this.db);
  }
}
