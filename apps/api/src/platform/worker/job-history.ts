// İş geçmişi (ADM-10, A-14; 0063, EKSIKLER Karar 10 a): biten her deneme `platform.job_run` satırı olur ve panelde
// görünür. Yalnız kuyruk, iş kimliği, deneme, sonuç, hata kodu ve süre yazılır; iş verisi ve hata metni yazılmaz
// (LOG-02). Kayıt işin sonucunu değiştirmez: yazılamazsa uyarı log'u düşer, iş yine kendi sonucuyla biter.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { sql } from 'kysely';
import type { Db } from '../database.js';
import type { QueueName } from '../queues.js';
import { DATABASE } from '../tokens.js';

export type JobTrigger = 'schedule' | 'event' | 'manual';
export type JobOutcome = 'ok' | 'retry' | 'dead';

/** Panelden "şimdi çalıştır" ile açılan işin kimlik öneki. */
export const MANUAL_JOB_PREFIX = 'manual-';

const MAX_DURATION_MS = 86_400_000;
const MAX_ATTEMPT = 100;
const WARN_EVERY_MS = 30_000;

export function jobTrigger(job: Pick<Job, 'id' | 'repeatJobKey'>): JobTrigger {
  if (job.id?.startsWith(MANUAL_JOB_PREFIX)) return 'manual';
  return job.repeatJobKey ? 'schedule' : 'event';
}

/** Hatalı deneme yeniden denenecek mi, yoksa iş öldü mü (BullMQ'nun kararıyla aynı kural). */
export function failedOutcome(err: unknown, attempt: number, attempts: number | undefined): 'retry' | 'dead' {
  return err instanceof UnrecoverableError || attempt >= (attempts ?? 1) ? 'dead' : 'retry';
}

/** `PermanentJobError` metni işleyicinin verdiği sabit koddur (`invalid_job_data`); bu biçime uymayan metin kullanılmaz. */
const FIXED_CODE = /^[a-z][a-z0-9_]{2,59}$/;

/** Hata kodu sabit biçimdedir (0063 `job_run_error_ck`); kod yoksa hata adı. Serbest hata metni hiç kullanılmaz (LOG-02). */
export function jobErrorCode(err: unknown): string {
  if (err instanceof UnrecoverableError && FIXED_CODE.test(err.message)) return err.message;
  const e = err as { code?: unknown; name?: unknown } | null | undefined;
  const raw = typeof e?.code === 'string' && e.code !== '' ? e.code : typeof e?.name === 'string' && e.name !== '' ? e.name : 'error';
  return raw.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80);
}

export interface JobRunRecord {
  queue: QueueName;
  jobId: string;
  trigger: JobTrigger;
  attempt: number;
  outcome: JobOutcome;
  errorCode: string | null;
  durationMs: number;
}

@Injectable()
export class JobHistory {
  private readonly logger = new Logger('JobHistory');

  private lastWarn = 0;

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async record(r: JobRunRecord): Promise<void> {
    const attempt = Math.min(Math.max(r.attempt, 1), MAX_ATTEMPT);
    const ms = Math.min(Math.max(Math.round(r.durationMs), 0), MAX_DURATION_MS);
    try {
      await sql`SELECT platform.record_job_run(${r.queue}, ${r.jobId}, ${r.trigger}, ${attempt}::int, ${r.outcome}, ${r.errorCode}, ${ms}::int)`.execute(this.db);
    } catch (err) {
      if (Date.now() - this.lastWarn < WARN_EVERY_MS) return;
      this.lastWarn = Date.now();
      this.logger.warn({ event: 'job.history_failed', queue: r.queue, code: jobErrorCode(err) });
    }
  }
}
