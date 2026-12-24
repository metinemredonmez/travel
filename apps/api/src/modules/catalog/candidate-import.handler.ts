// `candidate-import` (ADM-17; 40 §12.2): 15 dakikada bir, zamanı gelen toplama kurallarını çalıştırır.
// - Ağa çıkmaz: kural, yüklü kaynağın (`research.source_place`) içinden seçer. Seçme, tekrar ayıklama ve sayım tek
//   fonksiyondadır (0076); worker hiçbir araştırma tablosunu okuyamaz.
// - Her kural kendi transaction'ında. Hata veren kural kaydına yazılır ve sonraki aralığa geçer; diğerleri çalışır.
// - İki worker aynı kuralı çalıştırmaz (satır kilidi).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

/** Tek işte en çok kural; kalan 15 dakika sonraki işe kalır (RES-01). */
const MAX_RULES = 20;

export interface CandidateImportResult {
  rules: number;
  failed: number;
  added: number;
  duplicates: number;
}

@Injectable()
export class CandidateImportHandler implements JobHandler<'candidate-import'>, OnModuleInit {
  readonly queue = 'candidate-import' as const;

  private readonly logger = new Logger('CandidateImport');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const result = await this.run();
    if (result.rules > 0) this.logger.log({ event: 'candidate.import', ...result });
  }

  async run(): Promise<CandidateImportResult> {
    const result: CandidateImportResult = { rules: 0, failed: 0, added: 0, duplicates: 0 };
    while (result.rules < MAX_RULES) {
      const { rows } = await sql<{ status: string; added: number; duplicates: number }>`SELECT status, added, duplicates FROM research.run_next_rule()`.execute(this.db);
      const run = rows[0];
      if (run === undefined) break;
      result.rules += 1;
      if (run.status === 'failed') result.failed += 1;
      result.added += run.added;
      result.duplicates += run.duplicates;
    }
    return result;
  }
}
