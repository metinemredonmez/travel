// `data-retention` (saatlik :35; 41 §15, migration 0057; DAT-01, DAT-05). Kısa ömürlü kimlik kayıtlarını, süresi biten
// oturumları, sonuçlanan e-postaların adresini, olay kutusu ve tüketici kayıtlarını siler; dış tıklamayı
// anonimleştirir; süresi dolan aylık bölümleri düşürür. Adım listesi veritabanındadır (`platform.retention_steps()`),
// her adımın koşulu migrator sahipli fonksiyondadır: worker'ın tablolara silme yetkisi yoktur.
// Her grup ayrı kısa transaction'dır. Bir adım en çok MAX_BATCHES grup siler, kalanı sonraki saate kalır. Bir adımın
// hatası ötekileri durdurmaz; hata kaydedilir ve iş sonunda başarısız sayılır (yeniden deneme idempotent).
// Etkilenen kayıt ya da hata olan adım `platform.retention_run`'a yazılır (periyodik imha kaydı; panelde A-14).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../database.js';
import { DATABASE } from '../tokens.js';
import { type JobHandler, JobRegistry } from './jobs.js';

export const DATA_RETENTION_BATCH = 1_000;
export const DATA_RETENTION_MAX_BATCHES = 10;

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

  async handle(): Promise<void> {
    const results = await this.run();
    const failed = results.filter((r) => !r.ok).map((r) => r.step);
    const affected = results.filter((r) => r.affected > 0).map((r) => ({ step: r.step, affected: r.affected }));
    if (affected.length > 0) this.logger.log({ event: 'retention.data', steps: affected });
    if (failed.length > 0) throw new Error(`saklama adımı başarısız: ${failed.join(', ')}`);
  }

  async run(batch = DATA_RETENTION_BATCH, maxBatches = DATA_RETENTION_MAX_BATCHES): Promise<StepResult[]> {
    const { rows } = await sql<{ step: string }>`SELECT unnest(platform.retention_steps()) AS step`.execute(this.db);
    const results: StepResult[] = [];
    for (const { step } of rows) results.push(await this.runStep(step, batch, maxBatches));
    return results;
  }

  private async runStep(step: string, batch: number, maxBatches: number): Promise<StepResult> {
    const startedAt = await databaseNow(this.db);
    let affected = 0;
    let ok = true;
    try {
      for (let i = 0; i < maxBatches; i++) {
        const { rows } = await sql<{ n: number }>`SELECT platform.retention_step(${step}, ${batch}::integer) AS n`.execute(
          this.db,
        );
        const n = rows[0]?.n ?? 0;
        affected += n;
        if (n < batch) break;
      }
    } catch (err) {
      ok = false;
      // Hata sınıfı yeterli: SQL metni ya da satır değeri loga yazılmaz (LOG-02).
      const code = (err as { code?: unknown }).code;
      this.logger.error({ event: 'retention.step_failed', step, code: typeof code === 'string' ? code : 'unknown' });
    }
    if (affected > 0 || !ok) await recordRetentionRun(this.db, step, startedAt, affected, ok);
    return { step, affected, ok };
  }
}
