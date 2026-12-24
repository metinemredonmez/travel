// Destekten silinmesi istenen hesabın analitik satırları (ADM-08; PLT-01, DAT-01; 0080). Kullanıcının kendi isteğinde bu satırlar aynı
// transaction'da gider. Destek isteğini alan panel süreci takma kimliği üretemez (anahtar yalnız api'de), o yüzden api dakikada bir bekleyen
// talepleri alır ve siler. Silinmesi planlanan hesapta yeni satır yazılmaz (`record_analytics`), yani silinen geri gelmez.
// Silme, saklama kaydına yazılır (panelde A-14 Saklama, `support_deletion`); bir saat bekleyen talep saatlik saklama işini hataya düşürür.
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'kysely';
import { Analytics } from '../../platform/analytics.js';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';

const EVERY_MS = 60_000;
const BATCH = 50;

@Injectable()
export class SupportDeletionCleanup implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('SupportDeletionCleanup');

  private timer: NodeJS.Timeout | undefined;

  private current: Promise<unknown> | undefined;

  private failing = false;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly analytics: Analytics,
  ) {}

  onApplicationBootstrap(): void {
    this.current = this.sweep();
    this.timer = setInterval(() => {
      this.current = this.sweep();
    }, EVERY_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.current;
  }

  /** Döner: temizlenen talep sayısı. Aynı talep iki süreçte birden gelirse ikincisi satır bulmaz. */
  async sweep(): Promise<number> {
    try {
      const { rows } = await sql<{ request_id: string; user_id: string }>`SELECT * FROM identity.support_deletions_to_forget(${BATCH}::int)`.execute(this.db);
      for (const r of rows) await sql`SELECT identity.forget_support_deletion(${r.request_id}::uuid, ${this.analytics.actorRef(r.user_id)})`.execute(this.db);
      if (rows.length > 0) this.logger.log({ event: 'analytics.support_deletions_forgotten', count: rows.length });
      this.failing = false;
      return rows.length;
    } catch (err) {
      // Kesinti sürerken dakikada bir satır yazılmaz; yalnız ilk hata. Talep `analytics_pending` kalır, sonraki turda silinir.
      if (!this.failing) this.logger.warn({ event: 'analytics.support_cleanup_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      this.failing = true;
      return 0;
    }
  }
}
