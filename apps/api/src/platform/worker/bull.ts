// BullMQ bağlantıları ve kuyruk üreticisi (40 §12). Yalnız worker süreci yükler (dependency-cruiser:
// api-never-loads-worker). İş gövdesi yalnız kimlik taşır; kişisel veri Redis'e yazılmaz (LOG-02).
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { WorkerConfig } from '../config.js';
import { type JobData, QUEUES, type QueueName } from '../queues.js';
import { currentTrace } from '../request-context.js';
import { WORKER_CONFIG } from '../tokens.js';
import { childSpan, formatTraceparent } from '../trace-context.js';

/** Redis anahtar öneki; üretimde servis başına ACL bu önekle eşleşir (40 §13.1). */
export const BULL_PREFIX = 'bullmq';

const logger = new Logger('Bull');

function throttledErrors(redis: Redis, label: string): Redis {
  let last = 0;
  redis.on('error', (err: Error & { code?: string }) => {
    if (Date.now() - last < 30_000) return;
    last = Date.now();
    logger.error({ event: 'bull.redis_error', connection: label, code: err.code ?? err.name });
  });
  return redis;
}

/** Üretici: Redis yoksa ekleme hemen hata verir (outbox satırı yayımlanmamış kalır, kayıp yok). */
export function producerConnection(url: string): Redis {
  return throttledErrors(
    new Redis(url, {
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      connectionName: 'travel-worker-producer',
      retryStrategy: (times) => Math.min(times * 200, 5_000),
    }),
    'producer',
  );
}

/** Tüketici: BullMQ engelleyen komutlar için maxRetriesPerRequest = null ister. */
export function consumerConnection(url: string, queue: string): Redis {
  return throttledErrors(
    new Redis(url, {
      maxRetriesPerRequest: null,
      connectTimeout: 2_000,
      connectionName: `travel-worker-${queue}`,
      retryStrategy: (times) => Math.min(times * 200, 5_000),
    }),
    queue,
  );
}

export interface PublishOptions {
  jobId: string;
  priority?: number;
  delayMs?: number;
  /** Olayın izi (P-08); iş gövdesinde `TRACE_FIELD` alanıyla taşınır, işleyiciye verilmeden önce ayrılır. */
  traceparent?: string;
}

/** İş gövdesindeki iz alanı. Yalnız biçimi doğrulanmış `traceparent` yazılır; kişisel veri değildir. */
export const TRACE_FIELD = '_traceparent';

/** Rölenin ve iş üreten tüketicilerin kullandığı arayüz; testlerde başarısız bir uygulama verilebilir. */
export interface JobPublisher {
  add<Q extends QueueName>(queue: Q, name: string, data: JobData[Q], opts: PublishOptions): Promise<void>;
}

export const JOB_PUBLISHER = Symbol('JOB_PUBLISHER');

@Injectable()
export class JobQueues implements JobPublisher, OnApplicationShutdown {
  private readonly connection: Redis;

  private readonly queues = new Map<QueueName, Promise<Queue>>();

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {
    this.connection = producerConnection(config.valkeyUrl);
  }

  /**
   * Kuyruk, üretici bağlantısı hazır olduktan sonra açılır: BullMQ ilk sürüm sorgusunun hatasını önbelleğe
   * alır ve bağlantı hazır değilken açılan kuyruk kalıcı olarak bozulur. Açılış başarısızsa kayıt silinir,
   * sonraki çağrı yeniden dener (röle zaten geri çekilerek tekrar çağırır).
   */
  async queue(name: QueueName): Promise<Queue> {
    let opening = this.queues.get(name);
    if (!opening) {
      opening = this.open(name);
      this.queues.set(name, opening);
      opening.catch(() => this.queues.delete(name));
    }
    return opening;
  }

  private async open(name: QueueName): Promise<Queue> {
    await this.ready();
    const def = QUEUES[name];
    const q = new Queue(name, {
      connection: this.connection,
      prefix: BULL_PREFIX,
      defaultJobOptions: {
        attempts: def.attempts,
        backoff: { type: 'exponential', delay: this.config.retryBaseMs ?? def.backoffMs },
        // Tamamlanan iş 1 saat tutulur: bu sürede aynı jobId ile gelen tekrar eklenmez.
        removeOnComplete: { age: 3_600, count: 10_000 },
        // Ölü iş 7 gün incelemeye açık kalır (40 §12.3 madde 5).
        removeOnFail: { age: 7 * 24 * 3_600 },
      },
    });
    q.on('error', () => undefined);
    try {
      await q.waitUntilReady();
      return q;
    } catch (err) {
      await q.close().catch(() => undefined);
      throw err;
    }
  }

  private async ready(): Promise<void> {
    if (this.connection.status === 'ready') return;
    await new Promise<void>((resolve, reject) => {
      const onReady = (): void => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.connection.off('ready', onReady);
        reject(Object.assign(new Error('valkey_not_ready'), { code: 'VALKEY_NOT_READY' }));
      }, 2_000);
      this.connection.once('ready', onReady);
    });
  }

  async add<Q extends QueueName>(queue: Q, name: string, data: JobData[Q], opts: PublishOptions): Promise<void> {
    if (opts.jobId.includes(':')) throw new Error('jobId ":" içeremez');
    // İz verilmemişse ve iş başka bir işin içinden üretiliyorsa o iz sürer (P-08).
    const current = currentTrace();
    const traceparent = opts.traceparent ?? (current ? formatTraceparent(childSpan(current)) : undefined);
    const body = traceparent === undefined ? data : { ...data, [TRACE_FIELD]: traceparent };
    await (await this.queue(queue)).add(name, body, {
      jobId: opts.jobId,
      ...(opts.priority === undefined ? {} : { priority: opts.priority }),
      ...(opts.delayMs === undefined ? {} : { delay: opts.delayMs }),
    });
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.connection.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    const open = await Promise.allSettled([...this.queues.values()]);
    await Promise.allSettled(open.flatMap((r) => (r.status === 'fulfilled' ? [r.value.close()] : [])));
    this.connection.disconnect();
  }
}
