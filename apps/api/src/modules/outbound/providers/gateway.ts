// Sağlayıcı geçidi (ADM-18): her çağrı buradan geçer. Sırayla: sağlayıcı açık mı, anahtar açılıyor mu, bekleme süresi var mı,
// günlük sınır doldu mu, devre kapalı mı. Sonuç ne olursa olsun `provider_call`'a yazılır (KEY-01, RES-01, ARC-05, LOG-02).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { CircuitBreaker, DEFAULT_BREAKER } from '../../../platform/circuit-breaker.js';
import type { WorkerConfig } from '../../../platform/config.js';
import type { Db } from '../../../platform/database.js';
import { EnvelopeError, EnvelopeKey } from '../../../platform/envelope.js';
import { IntegrationMonitor } from '../../../platform/integration-monitor.js';
import { OFFER_PROVIDER_SECRET_PURPOSE, type OfferEnvironment, offerProviderAad, type OfferProviderCode } from '../../../platform/offer-providers.js';
import { DATABASE, WORKER_CONFIG } from '../../../platform/tokens.js';
import { type CallOptions, NO_META, type OfferProvider, ProviderCallError, type ProviderErrorCode, type ProviderOperation, type ProviderReply } from './provider.js';
import { ViatorProvider } from './viator.js';

/** Sağlayıcıya hiç gidilmeden dönen nedenler. */
export type ProviderRefusal = 'disabled' | 'no_key' | 'key_unreadable' | 'waiting' | 'daily_limit' | 'circuit_open' | 'stale';

export class ProviderUnavailable extends Error {
  constructor(
    readonly code: ProviderRefusal,
    readonly retryAt: Date | null = null,
  ) {
    super(code);
    this.name = 'ProviderUnavailable';
  }
}

export interface ProviderSettings {
  code: OfferProviderCode;
  enabled: boolean;
  environment: OfferEnvironment;
  daily_limit: number;
  keep_minutes: number;
  secret_id: string | null;
  secret_ciphertext: Buffer | null;
  secret_wrapped_dek: Buffer | null;
  secret_key_version: number | null;
  blocked_until: Date | null;
  last_ok_at: Date | null;
  last_error_at: Date | null;
  last_error_code: string | null;
  destinations_at: Date | null;
  bookings_at: Date | null;
}

export interface CallScope {
  environment: OfferEnvironment;
  signal: AbortSignal;
  sync: boolean;
}

/** Devreyi açan hatalar: sağlayıcı ulaşılamaz ya da bozuk. Kimlik, sınır ve istek hataları kendi kuralıyla ele alınır. */
const OUTAGE: ReadonlySet<ProviderErrorCode> = new Set(['timeout', 'network', 'http_error', 'bad_response', 'too_large']);
/** Günlük sınırın kendiliğinden yapılan denetimlere (satış bildirimi, ürün durumu) ayrılan payı: panelden arama bu payı harcayamaz (RES-01). */
const SYNC_SHARE = 0.2;
export const panelLimit = (dailyLimit: number): number => dailyLimit - Math.ceil(dailyLimit * SYNC_SHARE);
/** 429 ve 503'te bekleme: sağlayıcının istediği süre, 10 saniye ile 1 saat arasında (belge: başlıksız 429'da 10 sn'den başla). */
const WAIT = { rate_limited: 10, unavailable: 60 } as const;
const waitSeconds = (code: keyof typeof WAIT, asked: number | null): number => Math.min(Math.max(asked ?? WAIT[code], 10), 3600);

@Injectable()
export class ProviderGateway {
  private readonly logger = new Logger('OfferProvider');

  private readonly envelope: EnvelopeKey | null;

  private readonly providers: Record<OfferProviderCode, OfferProvider>;

  private readonly breakers = new Map<OfferProviderCode, CircuitBreaker>();

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(WORKER_CONFIG) config: Pick<WorkerConfig, 'integrationKeys' | 'offerProviderTestBaseUrl'>,
    private readonly integrations: IntegrationMonitor,
  ) {
    const keys = config.integrationKeys;
    this.envelope = keys === null ? null : new EnvelopeKey(keys.kek, OFFER_PROVIDER_SECRET_PURPOSE, keys.kekVersion);
    this.providers = { viator: new ViatorProvider(config.offerProviderTestBaseUrl) };
  }

  /** Ayar her çağrıda taze okunur: panelde kapatılan sağlayıcıya bir daha istek gitmez. */
  async settings(code: OfferProviderCode): Promise<ProviderSettings> {
    const { rows } = await sql<ProviderSettings>`
      SELECT code, enabled, environment, daily_limit, keep_minutes, secret_id, secret_ciphertext, secret_wrapped_dek, secret_key_version, blocked_until, last_ok_at,
             last_error_at, last_error_code, destinations_at, bookings_at
        FROM outbound.provider WHERE code = ${code}`.execute(this.db);
    const row = rows[0];
    if (row === undefined) throw new ProviderUnavailable('disabled');
    return row;
  }

  /**
   * `environment`: çağrıyı isteyenin gördüğü ortam. Bu arada panelde değiştiyse çağrı yapılmaz (`stale`): deneme ortamının yanıtı
   * gerçek ürünün durumu gibi yazılmaz (EXT-02). `sync`: zamanlanmış denetim; günlük sınırın tamamını kullanabilir.
   */
  async call<T>(
    code: OfferProviderCode, operation: ProviderOperation, scope: CallScope, run: (p: OfferProvider, opts: CallOptions) => Promise<ProviderReply<T>>,
  ): Promise<T> {
    const s = await this.settings(code);
    if (!s.enabled) throw new ProviderUnavailable('disabled');
    if (s.environment !== scope.environment) throw new ProviderUnavailable('stale');
    const apiKey = this.key(s);
    if (s.blocked_until !== null && s.blocked_until.getTime() > Date.now()) throw new ProviderUnavailable('waiting', s.blocked_until);
    const { rows } = await sql<{ used: number; oldest: Date | null }>`
      SELECT count(*)::integer AS used, min(started_at) AS oldest FROM outbound.provider_call WHERE provider = ${code} AND started_at > now() - interval '24 hours'`.execute(this.db);
    const usage = rows[0] ?? { used: 0, oldest: null };
    if (usage.used >= (scope.sync ? s.daily_limit : panelLimit(s.daily_limit))) throw new ProviderUnavailable('daily_limit', usage.oldest === null ? null : new Date(usage.oldest.getTime() + 86_400_000));
    const breaker = this.breaker(code);
    if (!breaker.tryAcquire()) throw new ProviderUnavailable('circuit_open');

    const started = Date.now();
    let reply: ProviderReply<T> | null = null;
    let failure: ProviderCallError | null = null;
    try {
      reply = await run(this.providers[code], { apiKey, environment: s.environment, signal: scope.signal });
      breaker.success();
    } catch (err) {
      failure = err instanceof ProviderCallError ? err : new ProviderCallError('bad_response');
      if (OUTAGE.has(failure.code)) breaker.failure();
      else breaker.success();
      if (!(err instanceof ProviderCallError)) this.logger.error({ event: 'provider.parse_failed', provider: code, operation });
    }
    // Bulunamayan ürün sağlayıcının durumu değildir (`record` ile aynı kural).
    if (failure === null || failure.code === 'not_found') this.integrations.ok('offers');
    else this.integrations.fail('offers', failure.code);
    await this.record(s, operation, started, reply, failure);
    if (failure !== null) throw failure;
    return (reply as ProviderReply<T>).value;
  }

  private breaker(code: OfferProviderCode): CircuitBreaker {
    const known = this.breakers.get(code);
    if (known !== undefined) return known;
    const created = new CircuitBreaker(DEFAULT_BREAKER, Date.now, (state) => this.logger.warn({ event: 'provider.circuit', provider: code, state }));
    this.breakers.set(code, created);
    this.integrations.watch('offers', () => created.state());
    return created;
  }

  private key(s: ProviderSettings): string {
    if (s.secret_id === null || s.secret_ciphertext === null || s.secret_wrapped_dek === null || s.secret_key_version === null) throw new ProviderUnavailable('no_key');
    try {
      if (this.envelope === null) throw new EnvelopeError('key_version_mismatch');
      return this.envelope.open({ ciphertext: s.secret_ciphertext, wrappedDek: s.secret_wrapped_dek, keyVersion: s.secret_key_version }, offerProviderAad(s.code, s.secret_id)).toString('utf8');
    } catch (err) {
      this.logger.error({ event: 'provider.key_unreadable', provider: s.code, code: err instanceof EnvelopeError ? err.code : 'unknown' });
      throw new ProviderUnavailable('key_unreadable');
    }
  }

  private async record(s: ProviderSettings, operation: ProviderOperation, started: number, reply: ProviderReply<unknown> | null, failure: ProviderCallError | null): Promise<void> {
    const meta = reply?.meta ?? failure?.meta ?? NO_META;
    const outcome = failure?.code ?? 'ok';
    await sql`
      INSERT INTO outbound.provider_call (provider, operation, environment, started_at, duration_ms, outcome, http_status, items, limit_total, limit_remaining, tracking_id)
      VALUES (${s.code}, ${operation}, ${s.environment}, ${new Date(started)}, ${Date.now() - started}, ${outcome}, ${meta.status}, ${reply?.items ?? null}, ${meta.limit},
              ${meta.remaining}, ${meta.trackingId})`.execute(this.db);
    // Bulunamayan ürün sağlayıcının sağlık durumu değildir. Ayar bu arada değiştiyse (yeni anahtar) eski sonuç durumu ezmez.
    const same = sql`code = ${s.code} AND environment = ${s.environment} AND secret_id = ${s.secret_id}::uuid`;
    if (failure === null || failure.code === 'not_found') {
      await sql`UPDATE outbound.provider SET last_ok_at = now() WHERE ${same}`.execute(this.db);
      return;
    }
    const wait = failure.code === 'rate_limited' || failure.code === 'unavailable' ? waitSeconds(failure.code, meta.retryAfter) : null;
    await sql`
      UPDATE outbound.provider SET last_error_at = now(), last_error_code = ${failure.code},
             blocked_until = CASE WHEN ${wait}::integer IS NULL THEN blocked_until ELSE now() + make_interval(secs => ${wait}::integer) END
       WHERE ${same}`.execute(this.db);
    this.logger.warn({ event: 'provider.call_failed', provider: s.code, operation, code: failure.code, status: meta.status });
  }
}
