// Outbox rölesi (40 §12.1, 41 §12.1). worker içinde tek etkin döngü: lider PostgreSQL advisory lock ile
// seçilir (MP-14: bellek içi kilit çoklu kopya için yetmez). Yedek kopyalar bekler, lider düşerse devralır.
//
// Her turda yayımlanmamış ve zamanı gelmiş en çok 100 olay `FOR UPDATE SKIP LOCKED` ile alınır, kayıttaki
// yönlendirmeyle kuyruğa `jobId` ile eklenir ve aynı transaction'da `published_at` yazılır.
// - Redis yoksa: tur yarıda kesilir, olaylar Postgres'te kalır (kayıp yok), bekleme üstel artar (≤ 30 sn).
// - Ekleme başarılı, commit başarısızsa: olay yeniden eklenir; aynı jobId'yi BullMQ yok sayar, iş bittikten
//   sonra gelen tekrarı tüketici tekilleştirir (BUS-05).
// - Kayıtta olmayan ya da yükü bozuk olay yayımlanmaz, 1 saat ertelenir ve alarm log'u üretir (LOG-04).
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'kysely';
import type pg from 'pg';
import type { WorkerConfig } from '../config.js';
import type { Db } from '../database.js';
import { type EventPayloads, type EventType, validateEventPayload } from '../events.js';
import { ROUTES, type Route } from '../queues.js';
import { DATABASE, DB_POOL, WORKER_CONFIG } from '../tokens.js';
import { JOB_PUBLISHER, type JobPublisher } from './bull.js';
import { metrics } from '../metrics.js';
import { parseTraceparent } from '../trace-context.js';

const publishedRoutes = metrics.counter('outbox_published_total', 'Kuyruğa eklenen olay rotaları', ['event_type', 'queue']);
const unpublishedAge = metrics.gauge('outbox_oldest_unpublished_seconds', 'Yayımlanmamış en eski olayın yaşı (30 sn aralıkla ölçülür)');

/** Outbox metaverisindeki iz; biçim tutmazsa yok sayılır (iş yeni kök izle çalışır). */
function traceOf(metadata: unknown): string | undefined {
  const tp = (metadata as { traceparent?: unknown } | null)?.traceparent;
  return parseTraceparent(tp) ? (tp as string) : undefined;
}

const BATCH = 100;
const MAX_BACKOFF_MS = 30_000;
const STANDBY_MS = 5_000;
/** Bu kadar denemeden sonra her başarısızlık alarm seviyesinde log'lanır (41 §12.1 madde 4). */
const ALARM_ATTEMPTS = 10;
/** Yayımlanmamış en eski olay bu yaşı geçerse uyarı (40 §12.1, §16 metriği yerine şimdilik log). */
const STALE_AGE_SEC = 60;

export interface RelayRound {
  published: number;
  failed: boolean;
}

@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('OutboxRelay');

  private lockClient: pg.PoolClient | undefined;

  private timer: NodeJS.Timeout | undefined;

  private current: Promise<void> | undefined;

  private stopped = false;

  private failures = 0;

  private lastAgeCheck = 0;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(DB_POOL) private readonly pool: pg.Pool,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(JOB_PUBLISHER) private readonly publisher: JobPublisher,
  ) {}

  onApplicationBootstrap(): void {
    this.schedule(0);
  }

  /** Bağlantılar kapanmadan önce durur: süren tur biter, kilit bırakılır. */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.current;
    this.releaseLeadership();
  }

  get isLeader(): boolean {
    return this.lockClient !== undefined;
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.current = this.loop();
    }, ms);
  }

  private async loop(): Promise<void> {
    let next = this.config.relayPollMs;
    try {
      if (!(await this.ensureLeader())) {
        next = STANDBY_MS;
      } else {
        const round = await this.runOnce();
        if (round.failed) {
          this.failures += 1;
          next = Math.min(this.config.relayPollMs * 2 ** this.failures, MAX_BACKOFF_MS);
        } else {
          this.failures = 0;
          // Dolu parti: kuyrukta daha fazlası var, beklemeden devam et.
          if (round.published === BATCH) next = 0;
        }
        await this.checkAge();
      }
    } catch (err) {
      this.failures += 1;
      next = Math.min(this.config.relayPollMs * 2 ** this.failures, MAX_BACKOFF_MS);
      this.logger.error({ event: 'outbox.relay_error', code: (err as { code?: string }).code ?? (err as Error).name });
      this.releaseLeadership();
    }
    this.schedule(next);
  }

  /** Lider kilidini alır ya da tutulan kilidin bağlantısının hâlâ canlı olduğunu doğrular. */
  async ensureLeader(): Promise<boolean> {
    if (this.lockClient) {
      await this.lockClient.query('SELECT 1');
      return true;
    }
    const client = await this.pool.connect();
    try {
      const res = await client.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(hashtext('travel.outbox_relay')) AS ok`);
      if (res.rows[0]?.ok === true) {
        client.on('error', () => this.releaseLeadership());
        this.lockClient = client;
        this.logger.log({ event: 'outbox.relay_leader_acquired' });
        return true;
      }
    } catch (err) {
      client.release(err as Error);
      throw err;
    }
    client.release();
    return false;
  }

  private releaseLeadership(): void {
    const client = this.lockClient;
    this.lockClient = undefined;
    // Bağlantı kapatılınca oturum kilidi de bırakılır; havuza bozuk bağlantı dönmesin diye yok edilir.
    if (client) client.release(true);
  }

  /** Bir tur: testler de doğrudan çağırır. */
  async runOnce(): Promise<RelayRound> {
    return this.db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom('platform.outbox')
        .select(['id', 'event_type', 'payload', 'metadata', 'publish_attempts'])
        .where('published_at', 'is', null)
        .where('available_at', '<=', sql<Date>`now()`)
        .orderBy('available_at')
        .orderBy('id')
        .limit(BATCH)
        .forUpdate()
        .skipLocked()
        .execute();

      const published: string[] = [];
      let failed: { id: string; attempts: number; code: string } | undefined;
      for (const row of rows) {
        if (validateEventPayload(row.event_type, row.payload).length > 0) {
          await trx
            .updateTable('platform.outbox')
            .set({
              publish_attempts: sql<number>`publish_attempts + 1`,
              last_error: 'invalid_event',
              available_at: sql<Date>`now() + interval '1 hour'`,
            })
            .where('id', '=', row.id)
            .execute();
          this.logger.error({ event: 'outbox.invalid_event', eventId: row.id, eventType: row.event_type });
          continue;
        }
        try {
          await this.publish(row.id, row.event_type as EventType, row.payload, traceOf(row.metadata));
          published.push(row.id);
        } catch (err) {
          failed = { id: row.id, attempts: row.publish_attempts + 1, code: (err as { code?: string }).code ?? (err as Error).name };
          break;
        }
      }
      if (published.length > 0) {
        await trx
          .updateTable('platform.outbox')
          .set({ published_at: sql<Date>`now()`, publish_attempts: sql<number>`publish_attempts + 1`, last_error: null })
          .where('id', 'in', published)
          .execute();
      }
      if (failed) {
        await trx
          .updateTable('platform.outbox')
          .set({ publish_attempts: sql<number>`publish_attempts + 1`, last_error: `publish_failed:${failed.code}`.slice(0, 500) })
          .where('id', '=', failed.id)
          .execute();
        const entry = { event: 'outbox.publish_failed', eventId: failed.id, attempts: failed.attempts, code: failed.code };
        if (failed.attempts >= ALARM_ATTEMPTS) this.logger.error(entry);
        else this.logger.warn(entry);
      }
      return { published: published.length, failed: failed !== undefined };
    });
  }

  private async publish(eventId: string, type: EventType, payload: unknown, traceparent: string | undefined): Promise<void> {
    // Olay türleri birleşiminde her rota kendi yük tipini bekler; yük kayıt şemasıyla doğrulanmıştır.
    const routes = ROUTES[type] as Route<EventType>[];
    const p = payload as EventPayloads[EventType];
    for (const route of routes) {
      if (route.when !== undefined && !route.when(p)) continue;
      const priority = route.priority?.(p);
      await this.publisher.add(route.queue, type, route.data(p, eventId), {
        jobId: route.jobId(p, eventId),
        ...(priority === undefined ? {} : { priority }),
        ...(traceparent === undefined ? {} : { traceparent }),
      });
      publishedRoutes.inc({ event_type: type, queue: route.queue });
    }
  }

  private async checkAge(): Promise<void> {
    if (Date.now() - this.lastAgeCheck < 30_000) return;
    this.lastAgeCheck = Date.now();
    const row = await this.db
      .selectFrom('platform.outbox')
      .select(sql<number | null>`extract(epoch FROM now() - min(created_at))::int`.as('age'))
      .where('published_at', 'is', null)
      .where('available_at', '<=', sql<Date>`now()`)
      .executeTakeFirst();
    const age = row?.age ?? 0;
    unpublishedAge.set({}, age);
    if (age > STALE_AGE_SEC) this.logger.warn({ event: 'outbox.unpublished_age', seconds: age });
  }
}
