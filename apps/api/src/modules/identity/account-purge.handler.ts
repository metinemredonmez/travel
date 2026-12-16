// `account-purge` (saatlik; ACC-05; 41 §15.2). Zamanı gelen hesapları kalıcı siler. worker'ın kimlik ve plan tablolarına
// yetkisi yoktur: migrator sahipli SECURITY DEFINER `identity.purge_account` her hesabı tek transaction'da siler
// (üyelikler "Silinmiş üye", organizatörlük devri ya da plan silme işareti, IBAN, cihaz, bildirim, arama, hesap).
// Aynı transaction'da: organizatörsüz kalan plan için `trip.orphaned` olayı ve kimliksiz denetim kaydı.
// Bir hesap başarısız olursa yalnız o hesap bekler; sonraki çalışma baştan dener. Log'a kişisel veri ve kimlik yazılmaz.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 50;

export interface PurgeResult {
  purged: number;
  failed: number;
  transferred: number;
  orphaned: number;
}

/** Planın silineceği gün (Europe/Istanbul takvimi; bildirim metni). */
const ISTANBUL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });

@Injectable()
export class AccountPurgeHandler implements JobHandler<'account-purge'>, OnModuleInit {
  readonly queue = 'account-purge' as const;

  private readonly logger = new Logger('AccountPurge');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly outbox: Outbox,
    private readonly audit: AuditRecorder,
    private readonly registry: JobRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const r = await this.run();
    if (r.failed > 0) this.logger.error({ event: 'account_purge.failed', failed: r.failed, purged: r.purged });
    else if (r.purged > 0) this.logger.log({ event: 'account_purge.done', ...r });
  }

  async run(limit = BATCH): Promise<PurgeResult> {
    const out: PurgeResult = { purged: 0, failed: 0, transferred: 0, orphaned: 0 };
    const { rows: due } = await sql<{ id: string }>`SELECT identity.due_account_deletions(${limit}::integer) AS id`.execute(this.db);
    for (const { id } of due) {
      try {
        const r = await this.purgeOne(id);
        if (r === null) continue;
        out.purged += 1;
        out.transferred += r.transferred;
        out.orphaned += r.orphaned;
      } catch (err) {
        out.failed += 1;
        this.logger.warn({ event: 'account_purge.error', error: (err as Error).name });
      }
    }
    return out;
  }

  private purgeOne(userId: string): Promise<{ transferred: number; orphaned: number } | null> {
    return this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ request_id: string; trip_id: string | null; trip_outcome: string | null; trip_purge_after: Date | null }>`
        SELECT * FROM identity.purge_account(${userId}::uuid)`.execute(trx);
      const first = rows[0];
      if (!first) return null;
      let transferred = 0;
      let orphaned = 0;
      for (const r of rows) {
        if (r.trip_id === null) continue;
        if (r.trip_outcome === 'transferred') transferred += 1;
        if (r.trip_outcome === 'purge_scheduled' && r.trip_purge_after !== null) {
          orphaned += 1;
          await this.outbox.add(trx, 'trip.orphaned', r.trip_id, { tripId: r.trip_id, purgeOn: ISTANBUL_DAY.format(r.trip_purge_after) });
        }
      }
      // Denetim kaydında hesap kimliği yok: nesne silme kaydıdır (41 §15.2 "kimliksiz").
      await this.audit.record(trx, {
        actor: { kind: 'worker' },
        action: 'identity.user.purge',
        object: { type: 'deletion_request', id: first.request_id },
        outcome: 'success',
        after: { trips: { transferred, orphaned } },
      });
      return { transferred, orphaned };
    });
  }
}
