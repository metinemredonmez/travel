// Kuyrukların paneldeki yüzü (ADM-10, A-14; 0063; kuyruk erişimi kararı 20.12.2026). Panel Valkey'e bağlanmaz:
// 1. Worker yarım dakikada bir nabzını ve bütün kuyrukların durumunu veritabanına yazar. Valkey okunamıyorsa yalnız
//    nabız yazılır (`ready` false); kuyruk satırları eski `captured_at` ile kalır ve panel "bilgi eski" der (EXC-01).
// 2. Panelin komutunu (duraklat, sürdür, şimdi çalıştır, ölü işleri yeniden dene, tek işi yeniden dene) veritabanından
//    alır, uygular, sonucu sabit bir kodla yazar. Yetki, yeniden doğrulama, gerekçe ve denetim kaydı komut açılırken
//    veritabanında uygulanmıştır (AZ-05, SES-02, LOG-01); burada yalnız kapalı kümeden komut çalışır.
// Birden çok worker kopyasında komutu tek kopya alır (`FOR UPDATE SKIP LOCKED`). Valkey yokken komut alınmaz: 10 dakika
// içinde bağlantı dönerse uygulanır, dönmezse `expired` olur.
import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { sql } from 'kysely';
import type { WorkerConfig } from '../config.js';
import type { Db } from '../database.js';
import { QUEUES, type QueueName, SCHEDULES } from '../queues.js';
import { DATABASE, WORKER_CONFIG } from '../tokens.js';
import { JobQueues } from './bull.js';
import { jobErrorCode, MANUAL_JOB_PREFIX } from './job-history.js';
import { JobRunner } from './jobs.js';

/** "Ölü işleri yeniden dene" komutunun bir seferde kuyruğa aldığı en çok iş (RES-01); kalanı ikinci komuta kalır. */
export const RETRY_FAILED_LIMIT = 1_000;
const FIRST_SNAPSHOT_MS = 2_000;
const READ_TIMEOUT_MS = 10_000;
/** Veritabanı 5 dakikadır sonuçlanmayan komutu `worker_lost` sayar; komut bundan önce kesilir. */
const COMMAND_TIMEOUT_MS = 60_000;

interface QueueSnapshot {
  queue: QueueName;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  paused: boolean;
  schedulers: number;
  nextRunAt: number | null;
  hasConsumer: boolean;
}

export interface ClaimedCommand {
  id: string;
  queue: string;
  kind: string;
  job_id: string | null;
}

export interface CommandResult {
  ok: boolean;
  code: string;
  affected: number | null;
}

class MonitorTimeout extends Error {
  readonly code = 'timeout';
}

async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new MonitorTimeout('timeout')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Zamanlayıcının sıradaki işi de "gecikmeli" sayılır; panelde bekleyen iş gibi görünmesin diye çıkarılır. */
export function waitingDelayed(delayed: number, nextRuns: readonly number[], now: number): number {
  return Math.max(0, delayed - nextRuns.filter((n) => n > now).length);
}

@Injectable()
export class JobMonitor implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('JobMonitor');

  readonly instanceId = randomUUID();

  private readonly timers = new Map<string, NodeJS.Timeout>();

  private readonly running = new Set<Promise<void>>();

  private readonly lastWarn = new Map<string, number>();

  private stopped = false;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    private readonly queues: JobQueues,
    private readonly runner: JobRunner,
  ) {}

  onApplicationBootstrap(): void {
    // İlk durum hemen yazılmaz: zamanlayıcılar ve işçiler açılırken yazılan durum bütün işleri "gecikmiş" gösterirdi.
    this.loop('snapshot', Math.min(this.config.jobSnapshotMs, FIRST_SNAPSHOT_MS), async () => {
      await this.snapshot();
      return this.config.jobSnapshotMs;
    }, this.config.jobSnapshotMs);
    this.loop('command', this.config.jobCommandPollMs, async () => {
      const done = await this.runNextCommand();
      if (!done) return this.config.jobCommandPollMs;
      // Panel sonucu hemen görsün: komuttan sonra durum yeniden yazılır, sıradaki komut beklemeden alınır.
      await this.snapshot();
      return 0;
    }, this.config.jobCommandPollMs);
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    await Promise.allSettled([...this.running]);
  }

  private loop(name: string, delay: number, step: () => Promise<number>, onError: number): void {
    if (this.stopped) return;
    const timer = setTimeout(() => {
      const round = step()
        .catch((err: unknown) => {
          this.warn(name, err);
          return Math.max(onError, 1_000);
        })
        .then((next) => {
          this.running.delete(round);
          this.loop(name, next, step, onError);
        });
      this.running.add(round);
    }, delay);
    this.timers.set(name, timer);
  }

  private warn(step: string, err: unknown): void {
    if (Date.now() - (this.lastWarn.get(step) ?? 0) < 30_000) return;
    this.lastWarn.set(step, Date.now());
    this.logger.warn({ event: 'job.monitor_failed', step, code: jobErrorCode(err) });
  }

  /** Nabız ve kuyruk durumu. Valkey okunamazsa kuyruk listesi yerine NULL gider: eski satırlar silinmez. */
  async snapshot(): Promise<void> {
    let states: QueueSnapshot[] | null = null;
    try {
      states = await within(this.readQueues(), READ_TIMEOUT_MS);
    } catch (err) {
      this.warn('read_queues', err);
    }
    const uptime = Math.floor(process.uptime());
    await sql`SELECT platform.record_job_snapshot(${this.instanceId}::uuid, ${uptime}::int, ${states !== null},
      ${states === null ? null : JSON.stringify(states)}::jsonb)`.execute(this.db);
  }

  private readQueues(): Promise<QueueSnapshot[]> {
    return Promise.all((Object.keys(QUEUES) as QueueName[]).map((name) => this.readQueue(name)));
  }

  private async readQueue(name: QueueName): Promise<QueueSnapshot> {
    const q = await this.queues.queue(name);
    const [counts, paused, schedulers] = await Promise.all([
      q.getJobCounts('waiting', 'prioritized', 'active', 'delayed', 'failed'),
      q.isPaused(),
      q.getJobSchedulers(0, -1),
    ]);
    const next = schedulers.flatMap((s) => (typeof s.next === 'number' ? [s.next] : []));
    return {
      queue: name,
      waiting: (counts.waiting ?? 0) + (counts.prioritized ?? 0),
      active: counts.active ?? 0,
      delayed: waitingDelayed(counts.delayed ?? 0, next, Date.now()),
      failed: counts.failed ?? 0,
      paused,
      schedulers: schedulers.length,
      nextRunAt: next.length === 0 ? null : Math.min(...next),
      hasConsumer: this.runner.isConsuming(name),
    };
  }

  /** Bekleyen en eski komutu alıp uygular; komut yoksa (ya da Valkey'e ulaşılamıyorsa) false. */
  async runNextCommand(): Promise<boolean> {
    if (!(await within(this.queues.ping(), READ_TIMEOUT_MS))) return false;
    const { rows } = await sql<ClaimedCommand>`SELECT id, queue, kind, job_id FROM platform.claim_job_command()`.execute(this.db);
    const command = rows[0];
    if (!command) return false;
    let result: CommandResult;
    try {
      result = await within(this.apply(command), COMMAND_TIMEOUT_MS);
    } catch (err) {
      this.logger.error({ event: 'job.command_error', commandId: command.id, queue: command.queue, kind: command.kind, code: jobErrorCode(err) });
      result = { ok: false, code: err instanceof MonitorTimeout ? 'timeout' : 'command_failed', affected: null };
    }
    await sql`SELECT platform.finish_job_command(${command.id}::uuid, ${result.ok}, ${result.code}, ${result.affected}::int)`.execute(this.db);
    this.logger.log({ event: 'job.command', commandId: command.id, queue: command.queue, kind: command.kind, ok: result.ok, result: result.code, affected: result.affected });
    return true;
  }

  private async apply(c: ClaimedCommand): Promise<CommandResult> {
    if (!Object.hasOwn(QUEUES, c.queue)) return { ok: false, code: 'unknown_queue', affected: null };
    const name = c.queue as QueueName;
    const q = await this.queues.queue(name);
    switch (c.kind) {
      case 'pause':
        await q.pause();
        return { ok: true, code: 'paused', affected: null };
      case 'resume':
        await q.resume();
        return { ok: true, code: 'resumed', affected: null };
      case 'run_now':
        return this.runNow(name, c.id);
      case 'retry_failed':
        return this.retryFailed(q);
      case 'retry_job':
        return this.retryJob(q, c.job_id ?? '');
      default:
        return { ok: false, code: 'unknown_kind', affected: null };
    }
  }

  // Yalnız zamanlanmış iş elle çalıştırılır: olayla gelen işin gövdesi (hangi e-posta, hangi tesis) panelden uydurulamaz.
  private async runNow(name: QueueName, commandId: string): Promise<CommandResult> {
    const schedules = SCHEDULES.filter((s) => s.queue === name);
    if (schedules.length === 0) return { ok: false, code: 'not_scheduled', affected: null };
    for (const [i, s] of schedules.entries()) {
      await this.queues.add(name, s.id, {}, { jobId: `${MANUAL_JOB_PREFIX}${commandId}${i === 0 ? '' : `-${i}`}` });
    }
    return { ok: true, code: 'queued', affected: schedules.length };
  }

  // Deneme sayacı sıfırlanır: yeniden denenen iş kuyruğun tam deneme hakkıyla çalışır. İşleyiciler idempotenttir
  // (jobs.ts); süresi geçmiş e-posta ya da kod yeniden denense de gönderilmez (işleyicinin kendi kapısı).
  private async retryFailed(q: Queue): Promise<CommandResult> {
    let n = 0;
    for (const job of await q.getFailed(0, RETRY_FAILED_LIMIT - 1)) {
      if (!job) continue;
      try {
        await job.retry('failed', { resetAttemptsMade: true });
        n += 1;
      } catch {
        // Bu arada silinmiş ya da başka biçimde yeniden kuyruğa alınmış iş: sayılmaz.
      }
    }
    return { ok: true, code: n === 0 ? 'nothing_to_retry' : 'requeued', affected: n };
  }

  private async retryJob(q: Queue, jobId: string): Promise<CommandResult> {
    const job = await q.getJob(jobId);
    if (!job) return { ok: false, code: 'job_not_found', affected: null };
    if (!(await job.isFailed())) return { ok: false, code: 'job_not_failed', affected: null };
    await job.retry('failed', { resetAttemptsMade: true });
    return { ok: true, code: 'requeued', affected: 1 };
  }
}
