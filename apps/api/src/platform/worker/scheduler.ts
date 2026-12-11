// Zamanlanmış iş mutabakatı (40 §12.4). Tanımlar kodda (queues.ts SCHEDULES); başlangıçta Redis'teki
// zamanlayıcılar bu listeyle eşitlenir: eksik olan eklenir, değişen güncellenir, listede olmayan silinir.
// Böylece silinen ya da yeniden adlandırılan iş Redis'te "hayalet" olarak çalışmaya devam etmez.
// Birden çok worker kopyası aynı mutabakatı yapabilir: ekleme ve silme idempotenttir; tek bir zamanlayıcı
// kimliği tek bir sonraki iş üretir (aynı dakika iki kez çalışmaz).
// Redis başlangıçta yoksa süreç durmaz; mutabakat 30 saniyede bir yeniden denenir.
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { QUEUES, type QueueName, SCHEDULE_TZ, SCHEDULES } from '../queues.js';
import { JobQueues } from './bull.js';

export interface ReconcileResult {
  upserted: string[];
  removed: string[];
}

@Injectable()
export class ScheduleReconciler implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Schedules');

  private retry: NodeJS.Timeout | undefined;

  constructor(private readonly queues: JobQueues) {}

  onApplicationBootstrap(): void {
    void this.tryReconcile();
  }

  beforeApplicationShutdown(): void {
    if (this.retry) clearTimeout(this.retry);
  }

  private async tryReconcile(): Promise<void> {
    try {
      const r = await this.reconcile();
      this.logger.log({ event: 'schedules.reconciled', upserted: r.upserted, removed: r.removed });
    } catch (err) {
      this.logger.error({ event: 'schedules.reconcile_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      this.retry = setTimeout(() => void this.tryReconcile(), 30_000);
    }
  }

  async reconcile(): Promise<ReconcileResult> {
    const result: ReconcileResult = { upserted: [], removed: [] };
    for (const name of Object.keys(QUEUES) as QueueName[]) {
      const queue = await this.queues.queue(name);
      const wanted = SCHEDULES.filter((s) => s.queue === name);
      for (const s of wanted) {
        await queue.upsertJobScheduler(s.id, { pattern: s.pattern, tz: SCHEDULE_TZ }, { name: s.id, data: {} });
        result.upserted.push(s.id);
      }
      for (const existing of await queue.getJobSchedulers(0, -1)) {
        if (!wanted.some((s) => s.id === existing.key)) {
          await queue.removeJobScheduler(existing.key);
          result.removed.push(`${name}/${existing.key}`);
        }
      }
    }
    return result;
  }
}
