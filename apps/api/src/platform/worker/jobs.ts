// İş çalıştırıcı (40 §12.3; BUS-05, ARC-05). Modüller işleyicilerini kayda ekler; çalıştırıcı başlangıçta her
// kuyruk için bir BullMQ işçisi açar. Kurallar:
// - Sonlu deneme: kuyruk kataloğundaki sayı aşılınca iş "ölü" olur, alarm log'u yazılır (sonsuz retry yok).
// - Süre sınırı: işleyici süreyi aşarsa iş başarısız sayılır ve yeniden denenir; bu yüzden işleyiciler
//   idempotent olmak zorundadır (etki koşullu geçiş ya da processed_event ile tekilleşir). Süre dolunca işleyiciye
//   iptal sinyali gider; deneme, işleyici bitene dek (en çok SETTLE_GRACE_MS) sonuçlandırılmaz: yeniden deneme ve
//   kapanış eski denemenin çalışan sorgusuyla örtüşmez (D5-03, RES-03). İşleyici bitiş anını `ctx.deadline`'dan okur.
// - Kalıcı hata `PermanentJobError` ile bildirilir: yeniden denenmez.
// - İş verisi log'a yazılmaz; yalnız kuyruk, iş kimliği ve hata kodu.
// - Biten her deneme iş geçmişine yazılır (job-history.ts; panel A-14).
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
import { failedOutcome, jobErrorCode, JobHistory, jobTrigger } from './job-history.js';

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
  /** Deneme süresinin bittiği an (epoch ms); uzun işleyici sorgularını buna göre sınırlar. */
  deadline: number;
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

export class JobTimeoutError extends Error {
  readonly code = 'job_timeout';
}

/** Süre dolduktan sonra işleyicinin bitmesi için beklenen en uzun süre. */
export const SETTLE_GRACE_MS = 10_000;

/**
 * İşi süre bütçesiyle çalıştırır. Süre içinde biten iş sonucunu (ya da hatasını) döndürür. Süre dolunca sinyal iptal
 * edilir ve işin bitmesi `graceMs` kadar beklenir; ardından `JobTimeoutError`. İş bu sürede de bitmezse `onOverrun`
 * çağrılır (iş arka planda sürüyor demektir; alarm log'u). Geç gelen hata yutulur: deneme zaten zaman aşımıdır.
 */
export async function runWithBudget(
  work: (signal: AbortSignal, deadline: number) => Promise<void>,
  timeoutMs: number,
  graceMs: number = SETTLE_GRACE_MS,
  onOverrun?: () => void,
): Promise<void> {
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  const settled = work(controller.signal, deadline).then(
    () => ({ ok: true as const }),
    (err: unknown) => ({ ok: false as const, err }),
  );
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const first = await Promise.race([settled, timedOut]);
  clearTimeout(timer);
  if (first !== 'timeout') {
    if (first.ok) return;
    throw first.err;
  }
  controller.abort();
  let grace: NodeJS.Timeout | undefined;
  const late = await Promise.race([
    settled.then(() => true),
    new Promise<false>((resolve) => {
      grace = setTimeout(() => resolve(false), graceMs);
    }),
  ]);
  clearTimeout(grace);
  if (!late) onOverrun?.();
  throw new JobTimeoutError('job_timeout');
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

  private readonly workers = new Map<QueueName, Worker>();

  private readonly connections: Redis[] = [];

  constructor(
    private readonly registry: JobRegistry,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly history: JobHistory,
  ) {}

  /** Bu kopyada kuyruğu tüketen işçi açık mı (panel: "tüketici yok" uyarısı). */
  isConsuming(queue: QueueName): boolean {
    return this.workers.get(queue)?.isRunning() ?? false;
  }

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
        const final = failedOutcome(err, job.attemptsMade, job.opts.attempts) === 'dead';
        const entry = {
          event: final ? 'job.dead' : 'job.retry',
          queue,
          jobId: job.id,
          attemptsMade: job.attemptsMade,
          code: (err as { code?: string }).code ?? err.name,
        };
        if (final) this.logger.error(entry);
        else this.logger.warn(entry);
        // Takılan iş (işçi düştü, kilit süresi doldu) işleyiciye uğramadan ölür; geçmişe buradan yazılır.
        if (err.message.startsWith('job stalled')) {
          void this.history.record({
            queue,
            jobId: job.id ?? 'unknown',
            trigger: jobTrigger(job),
            attempt: job.attemptsMade,
            outcome: 'dead',
            errorCode: 'job_stalled',
            durationMs: 0,
          });
        }
      });
      worker.on('error', () => undefined);
      this.workers.set(queue, worker);
    }
  }

  private async run(handler: JobHandler<QueueName>, job: Job): Promise<void> {
    const { data, traceparent } = splitTrace(job.data);
    const started = process.hrtime.bigint();
    let outcome = 'ok';
    let failure: { err: unknown } | undefined;
    try {
      // Olayın izi sürer (aynı iz, yeni span); izsiz iş (zamanlanmış görev) yeni kök iz açar.
      await runWithTrace(parseTraceparent(traceparent), () => this.attempt(handler, job, data));
    } catch (err) {
      outcome = err instanceof JobTimeoutError ? 'timeout' : 'error';
      failure = { err };
      throw err;
    } finally {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      jobsTotal.inc({ queue: handler.queue, outcome });
      jobDuration.observe({ queue: handler.queue, outcome }, seconds);
      const attempt = job.attemptsMade + 1;
      await this.history.record({
        queue: handler.queue,
        jobId: job.id ?? 'unknown',
        trigger: jobTrigger(job),
        attempt,
        outcome: failure === undefined ? 'ok' : failedOutcome(failure.err, attempt, job.opts.attempts),
        errorCode: failure === undefined ? null : jobErrorCode(failure.err),
        durationMs: seconds * 1000,
      });
    }
  }

  private async attempt(handler: JobHandler<QueueName>, job: Job, data: unknown): Promise<void> {
    const def = QUEUES[handler.queue];
    await runWithBudget(
      (signal, deadline) =>
        handler.handle(data as JobData[QueueName], {
          jobId: job.id ?? '',
          attemptsMade: job.attemptsMade,
          isFinalAttempt: job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
          signal,
          deadline,
        }),
      def.timeoutMs,
      Math.min(SETTLE_GRACE_MS, def.timeoutMs),
      () => this.logger.error({ event: 'job.overrun', queue: handler.queue, jobId: job.id }),
    );
  }

  async beforeApplicationShutdown(): Promise<void> {
    // Çalışan işlerin bitmesi beklenir; yeni iş alınmaz.
    await Promise.allSettled([...this.workers.values()].map((w) => w.close()));
    for (const c of this.connections) c.disconnect();
  }
}
