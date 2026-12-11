// İş çalıştırıcı (40 §12.3; BUS-05, ARC-05). Modüller işleyicilerini kayda ekler; çalıştırıcı başlangıçta her
// kuyruk için bir BullMQ işçisi açar. Kurallar:
// - Sonlu deneme: kuyruk kataloğundaki sayı aşılınca iş "ölü" olur, alarm log'u yazılır (sonsuz retry yok).
// - Süre sınırı: işleyici süreyi aşarsa iş başarısız sayılır ve yeniden denenir; bu yüzden işleyiciler
//   idempotent olmak zorundadır (etki koşullu geçiş ya da processed_event ile tekilleşir).
// - Kalıcı hata `PermanentJobError` ile bildirilir: yeniden denenmez.
// - İş verisi log'a yazılmaz; yalnız kuyruk, iş kimliği ve hata kodu.
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { WorkerConfig } from '../config.js';
import { type JobData, QUEUES, type QueueName } from '../queues.js';
import { WORKER_CONFIG } from '../tokens.js';
import { BULL_PREFIX, consumerConnection } from './bull.js';

export interface JobContext {
  jobId: string;
  /** Bu çalıştırmadan önceki deneme sayısı. */
  attemptsMade: number;
  isFinalAttempt: boolean;
  signal: AbortSignal;
}

export interface JobHandler<Q extends QueueName> {
  readonly queue: Q;
  handle(data: JobData[Q], ctx: JobContext): Promise<void>;
}

/** Yeniden denenmeyecek hata (ör. satır yok, veri bozuk). Kod sabit olmalı; serbest metin değil. */
export class PermanentJobError extends UnrecoverableError {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PermanentJobError';
  }
}

class JobTimeoutError extends Error {
  readonly code = 'job_timeout';
}

@Injectable()
export class JobRegistry {
  private readonly handlers = new Map<QueueName, JobHandler<QueueName>>();

  register<Q extends QueueName>(handler: JobHandler<Q>): void {
    if (this.handlers.has(handler.queue)) throw new Error(`Kuyruğun işleyicisi zaten var: ${handler.queue}`);
    this.handlers.set(handler.queue, handler);
  }

  entries(): [QueueName, JobHandler<QueueName>][] {
    return [...this.handlers.entries()];
  }
}

@Injectable()
export class JobRunner implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Jobs');

  private readonly workers: Worker[] = [];

  private readonly connections: Redis[] = [];

  constructor(
    private readonly registry: JobRegistry,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
  ) {}

  onApplicationBootstrap(): void {
    for (const [queue, handler] of this.registry.entries()) {
      const def = QUEUES[queue];
      const connection = consumerConnection(this.config.valkeyUrl, queue);
      this.connections.push(connection);
      const worker = new Worker(queue, (job: Job) => this.run(handler, job), {
        connection,
        prefix: BULL_PREFIX,
        concurrency: def.concurrency,
        // Kilit süresi iş süresinden uzun: süre sınırı önce bizde dolar, iş takıldı sayılmaz.
        lockDuration: Math.max(def.timeoutMs * 2, 30_000),
        maxStalledCount: 1,
      });
      worker.on('failed', (job, err) => {
        if (!job) return;
        const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
        const entry = {
          event: final ? 'job.dead' : 'job.retry',
          queue,
          jobId: job.id,
          attemptsMade: job.attemptsMade,
          code: (err as { code?: string }).code ?? err.name,
        };
        if (final) this.logger.error(entry);
        else this.logger.warn(entry);
      });
      worker.on('error', () => undefined);
      this.workers.push(worker);
    }
  }

  private async run(handler: JobHandler<QueueName>, job: Job): Promise<void> {
    const def = QUEUES[handler.queue];
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new JobTimeoutError('job_timeout'));
      }, def.timeoutMs);
    });
    try {
      await Promise.race([
        handler.handle(job.data as JobData[QueueName], {
          jobId: job.id ?? '',
          attemptsMade: job.attemptsMade,
          isFinalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
          signal: controller.signal,
        }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Çalışan işlerin bitmesi beklenir; yeni iş alınmaz.
    await Promise.allSettled(this.workers.map((w) => w.close()));
    for (const c of this.connections) c.disconnect();
  }
}
