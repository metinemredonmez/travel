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
import { metrics } from '../metrics.js';
import { runWithTrace } from '../request-context.js';
import { parseTraceparent } from '../trace-context.js';
import { BULL_PREFIX, consumerConnection, TRACE_FIELD } from './bull.js';

const jobsTotal = metrics.counter('worker_jobs_total', 'Biten iş denemeleri', ['queue', 'outcome']);
const jobDuration = metrics.histogram('worker_job_duration_seconds', 'İş denemesi süresi', ['queue', 'outcome']);

/** İş gövdesinden iz alanını ayırır: işleyici yalnız kendi sözleşmesindeki alanları görür (P-08). */
export function splitTrace(data: unknown): { data: unknown; traceparent: string | undefined } {
  if (data === null || typeof data !== 'object' || !(TRACE_FIELD in data)) return { data, traceparent: undefined };
  const { [TRACE_FIELD]: tp, ...rest } = data as Record<string, unknown>;
  return { data: rest, traceparent: parseTraceparent(tp) ? (tp as string) : undefined };
}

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
    const { data, traceparent } = splitTrace(job.data);
    const started = process.hrtime.bigint();
    let outcome = 'ok';
    try {
      // Olayın izi sürer (aynı iz, yeni span); izsiz iş (zamanlanmış görev) yeni kök iz açar.
      await runWithTrace(parseTraceparent(traceparent), () => this.attempt(handler, job, data));
    } catch (err) {
      outcome = err instanceof JobTimeoutError ? 'timeout' : 'error';
      throw err;
    } finally {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      jobsTotal.inc({ queue: handler.queue, outcome });
      jobDuration.observe({ queue: handler.queue, outcome }, seconds);
    }
  }

  private async attempt(handler: JobHandler<QueueName>, job: Job, data: unknown): Promise<void> {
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
        handler.handle(data as JobData[QueueName], {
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
