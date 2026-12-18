// `data-retention` (saatlik :35; 41 §15, migration 0057; DAT-01, DAT-05). Kısa ömürlü kimlik kayıtlarını, süresi biten
// oturumları, sonuçlanan e-postaların adresini, olay kutusu ve tüketici kayıtlarını siler; dış tıklamayı
// anonimleştirir; süresi dolan aylık bölümleri düşürür. Adım listesi veritabanındadır (`platform.retention_steps()`),
// her adımın koşulu migrator sahipli fonksiyondadır: worker'ın tablolara silme yetkisi yoktur.
// Her grup ayrı kısa transaction'dır ve kendi imha kaydını (`platform.retention_run`, panelde A-14) aynı transaction'da
// yazar: kayıt yazılamazsa grup da geri alınır (kayıtsız silme olmaz). Bir adım en çok MAX_BATCHES grup siler, kalanı
// sonraki saate kalır. Bir adımın hatası ötekileri durdurmaz; hata kaydedilir ve iş sonunda başarısız sayılır (yeniden
// deneme idempotent). Süre bütçesi (D5-03; RES-03, RES-04): iptal sinyali ya da biten süre yeni grup açtırmaz; her
// grubun sorgusu kalan süreyle sınırlıdır (`statement_timeout`), süre bitince çalışan sorgu veritabanında kesilir.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../database.js';
import { QUEUES } from '../queues.js';
import { DATABASE } from '../tokens.js';
import { type JobContext, type JobHandler, JobRegistry } from './jobs.js';

export const DATA_RETENTION_BATCH = 1_000;
export const DATA_RETENTION_MAX_BATCHES = 10;
/** Bundan az süre kaldıysa yeni grup açılmaz. */
export const DATA_RETENTION_MIN_BUDGET_MS = 1_000;
/** Hata kaydının sorgu sınırı (kapanış; bütçe bitmiş olabilir). */
const ERROR_RECORD_TIMEOUT_MS = 2_000;

/** Veritabanı saati: kayıt fonksiyonu başlangıcı kendi saatine göre denetler (uygulama saatinin kayması etkilemez). */
export async function databaseNow(db: Db): Promise<Date> {
  const { rows } = await sql<{ at: Date }>`SELECT now() AS at`.execute(db);
  return rows[0]?.at ?? new Date();
}

/** Saklama çalışmasını `platform.retention_run`'a yazar (adım listede olmalı; 0057). */
export async function recordRetentionRun(db: Db, step: string, startedAt: Date, affected: number, ok: boolean): Promise<void> {
  await sql`SELECT platform.record_retention_run(${step}, ${startedAt}, ${affected}::integer, ${ok ? 'ok' : 'error'})`.execute(db);
}

export interface StepResult {
  step: string;
  affected: number;
  ok: boolean;
  /** Süre ya da iptal yüzünden hiç başlamadı (kayıt yazılmaz; sonraki çalışmada yapılır). */
  skipped?: boolean;
}

export interface RetentionBudget {
  signal?: AbortSignal;
  /** Epoch ms. */
  deadline: number;
}

@Injectable()
export class DataRetentionHandler implements JobHandler<'data-retention'>, OnModuleInit {
  readonly queue = 'data-retention' as const;

  private readonly logger = new Logger('DataRetention');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(_data?: unknown, ctx?: Pick<JobContext, 'signal' | 'deadline'>): Promise<void> {
    const budget: RetentionBudget = { signal: ctx?.signal, deadline: ctx?.deadline ?? Date.now() + QUEUES['data-retention'].timeoutMs };
    const results = await this.run(DATA_RETENTION_BATCH, DATA_RETENTION_MAX_BATCHES, budget);
    const failed = results.filter((r) => !r.ok && !r.skipped).map((r) => r.step);
    const skipped = results.filter((r) => r.skipped).map((r) => r.step);
    const affected = results.filter((r) => r.affected > 0).map((r) => ({ step: r.step, affected: r.affected }));
    if (affected.length > 0) this.logger.log({ event: 'retention.data', steps: affected });
    if (skipped.length > 0) this.logger.warn({ event: 'retention.budget_exhausted', skipped });
    if (failed.length > 0) throw new Error(`saklama adımı başarısız: ${failed.join(', ')}`);
    if (skipped.length > 0) throw new Error(`saklama süresi doldu: ${skipped.length} adım kaldı`);
  }

  async run(
    batch = DATA_RETENTION_BATCH,
    maxBatches = DATA_RETENTION_MAX_BATCHES,
    budget: RetentionBudget = { deadline: Date.now() + QUEUES['data-retention'].timeoutMs },
  ): Promise<StepResult[]> {
    const results: StepResult[] = [];
    // Başlamadan iptal ya da süre yok: veritabanına hiç gidilmez.
    if (remaining(budget) < DATA_RETENTION_MIN_BUDGET_MS) return [{ step: 'all', affected: 0, ok: false, skipped: true }];
    const { rows } = await sql<{ step: string }>`SELECT unnest(platform.retention_steps()) AS step`.execute(this.db);
    for (const { step } of rows) {
      if (remaining(budget) < DATA_RETENTION_MIN_BUDGET_MS) results.push({ step, affected: 0, ok: false, skipped: true });
      else results.push(await this.runStep(step, batch, maxBatches, budget));
    }
    return results;
  }

  private async runStep(step: string, batch: number, maxBatches: number, budget: RetentionBudget): Promise<StepResult> {
    let affected = 0;
    try {
      for (let i = 0; i < maxBatches; i++) {
        const left = remaining(budget);
        if (left < DATA_RETENTION_MIN_BUDGET_MS) break;
        const n = await this.db.transaction().execute(async (trx) => {
          await sql`SELECT set_config('statement_timeout', ${String(left)}, true)`.execute(trx);
          const { rows } = await sql<{ n: number }>`SELECT platform.retention_step(${step}, ${batch}::integer) AS n`.execute(trx);
          const count = rows[0]?.n ?? 0;
          if (count > 0) await sql`SELECT platform.record_retention_run(${step}, now(), ${count}::integer, 'ok')`.execute(trx);
          return count;
        });
        affected += n;
        if (n < batch) break;
      }
      return { step, affected, ok: true };
    } catch (err) {
      // Hata sınıfı yeterli: SQL metni ya da satır değeri loga yazılmaz (LOG-02).
      this.logger.error({ event: 'retention.step_failed', step, code: errorCode(err) });
      await this.recordError(step);
      return { step, affected, ok: false };
    }
  }

  /** Hata kaydı ayrı ve kısa: yazılamazsa görünür olur (log), iş zaten başarısız sayılır. */
  private async recordError(step: string): Promise<void> {
    try {
      await this.db.transaction().execute(async (trx) => {
        await sql`SELECT set_config('statement_timeout', ${String(ERROR_RECORD_TIMEOUT_MS)}, true)`.execute(trx);
        await sql`SELECT platform.record_retention_run(${step}, now(), 0, 'error')`.execute(trx);
      });
    } catch (err) {
      this.logger.error({ event: 'retention.record_failed', step, code: errorCode(err) });
    }
  }
}

function remaining(budget: RetentionBudget): number {
  if (budget.signal?.aborted === true) return 0;
  return budget.deadline - Date.now();
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : 'unknown';
}
