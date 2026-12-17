// `ai-ledger-sweep` (5 dakikada bir; AI-03; 42 §10). 2 dakikadan uzun açık kalan rezervasyonları `unknown` olarak kapatır:
// api süreci çağrı sırasında düştüyse ya da kapanış yazılamadıysa rezervasyon tutarı maliyet sayılır ve günlük
// sayaçtaki ayrılmış tutar bırakılır. worker'ın deftere tablo yetkisi yok: yalnız `assistant.ai_sweep_reserved`.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

/** En uzun meşru çağrı: anlatım akışı 20 sn, ayrıştırma 4 sn; geniş pay. */
export const SWEEP_AFTER = '2 minutes';

@Injectable()
export class AiLedgerSweepHandler implements JobHandler<'ai-ledger-sweep'>, OnModuleInit {
  readonly queue = 'ai-ledger-sweep' as const;

  private readonly logger = new Logger('AiLedgerSweep');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const swept = await this.run();
    if (swept > 0) this.logger.warn({ event: 'ai.ledger.swept', swept });
  }

  async run(): Promise<number> {
    const { rows } = await sql<{ n: number }>`SELECT assistant.ai_sweep_reserved(${SWEEP_AFTER}::interval) AS n`.execute(this.db);
    return rows[0]?.n ?? 0;
  }
}
