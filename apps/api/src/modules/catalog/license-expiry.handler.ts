// `license-expiry` (saatlik; 41 §4.1 katman 3, 40 §12.2). İki adım, her parti kendi transaction'ında:
// 1. Süresi geçen doğrulanmış belge `expired`; yayımlanmış tesis `suspended` (`license_expired`). Aynı
//    transaction'da `license.expired` + `place.unpublished` olayı ve worker aktörlü denetim kaydı (İL-01).
// 2. 150. günü geçen belge için yeniden doğrulama görevi (ADM-02 AC2) ve `license.expiring` olayı.
//    Her belge sürümü için tek görev: kapatılmış görev saatlik yeniden açılmaz.
// Görünüm (katman 2) süresi geçen belgeyi bu iş çalışmasa da gizler; iş durumu kalıcılaştırır ve haber verir.
// app_worker yalnız gereken sütunları okuyup yazabilir (grants.sql); belge sahibi ve kanıt okunamaz.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';

const BATCH = 100;
/** Tek çalışmada en fazla parti sayısı; kalan iş bir sonraki saatlik çalışmaya kalır. */
const MAX_BATCHES = 50;

export interface LicenseExpiryResult {
  expired: number;
  suspended: number;
  tasksOpened: number;
}

@Injectable()
export class LicenseExpiryHandler implements JobHandler<'license-expiry'>, OnModuleInit {
  readonly queue = 'license-expiry' as const;

  private readonly logger = new Logger('LicenseExpiry');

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
    const result = await this.run();
    if (result.expired > 0 || result.tasksOpened > 0) this.logger.log({ event: 'license.sweep', ...result });
  }

  async run(): Promise<LicenseExpiryResult> {
    const result: LicenseExpiryResult = { expired: 0, suspended: 0, tasksOpened: 0 };
    for (let i = 0; i < MAX_BATCHES; i++) {
      const batch = await this.expireBatch();
      result.expired += batch.expired;
      result.suspended += batch.suspended;
      if (batch.expired < BATCH) break;
    }
    for (let i = 0; i < MAX_BATCHES; i++) {
      const { scanned, opened } = await this.renewalBatch();
      result.tasksOpened += opened;
      if (scanned < BATCH) break;
    }
    return result;
  }

  private expireBatch(): Promise<{ expired: number; suspended: number }> {
    return this.db.transaction().execute(async (trx) => {
      const licenses = await trx
        .selectFrom('catalog.license')
        .select(['id', 'place_id'])
        .where('verification_status', '=', 'verified')
        .where('superseded_at', 'is', null)
        .where('expires_at', '<=', sql<Date>`now()`)
        .orderBy('expires_at')
        .limit(BATCH)
        .forUpdate()
        .skipLocked()
        .execute();
      let suspended = 0;
      for (const license of licenses) {
        await trx
          .updateTable('catalog.license')
          .set({ verification_status: 'expired', updated_at: sql<Date>`now()`, version: sql<number>`version + 1` })
          .where('id', '=', license.id)
          .execute();
        await this.outbox.add(trx, 'license.expired', license.id, { licenseId: license.id, placeId: license.place_id });
        await this.audit.record(trx, {
          actor: { kind: 'worker' },
          action: 'catalog.license.expire',
          object: { type: 'license', id: license.id },
          outcome: 'success',
          before: { verificationStatus: 'verified' },
          after: { verificationStatus: 'expired' },
        });
        const place = await trx
          .updateTable('catalog.place')
          .set({
            status: 'suspended',
            suspended_at: sql<Date>`now()`,
            suspension_reason: 'license_expired',
            updated_at: sql<Date>`now()`,
            version: sql<number>`version + 1`,
          })
          .where('id', '=', license.place_id)
          .where('status', '=', 'published')
          .returning('id')
          .executeTakeFirst();
        if (place) {
          suspended += 1;
          await this.outbox.add(trx, 'place.unpublished', place.id, { placeId: place.id, reason: 'license_expired' });
          await this.audit.record(trx, {
            actor: { kind: 'worker' },
            action: 'catalog.place.suspend',
            object: { type: 'place', id: place.id },
            outcome: 'success',
            before: { status: 'published' },
            after: { status: 'suspended', suspensionReason: 'license_expired' },
          });
        }
      }
      return { expired: licenses.length, suspended };
    });
  }

  private renewalBatch(): Promise<{ scanned: number; opened: number }> {
    return this.db.transaction().execute(async (trx) => {
      const due = await trx
        .selectFrom('catalog.license as l')
        .select(['l.id', 'l.place_id', 'l.next_due_at', 'l.expires_at'])
        .where('l.verification_status', '=', 'verified')
        .where('l.superseded_at', 'is', null)
        .where('l.next_due_at', '<=', sql<Date>`now()`)
        .where('l.expires_at', '>', sql<Date>`now()`)
        .where((eb) =>
          eb.not(
            eb.exists(
              eb
                .selectFrom('catalog.freshness_task as t')
                .select('t.place_id')
                .whereRef('t.place_id', '=', 'l.place_id')
                .where('t.field', '=', 'license')
                .whereRef('t.subject_id', '=', 'l.id'),
            ),
          ),
        )
        .orderBy('l.next_due_at')
        .limit(BATCH)
        .forUpdate()
        .skipLocked()
        .execute();
      let opened = 0;
      for (const license of due) {
        const expiresAt = license.expires_at as Date;
        const inserted = await trx
          .insertInto('catalog.freshness_task')
          .values({
            place_id: license.place_id,
            field: 'license',
            subject_id: license.id,
            due_at: license.next_due_at as Date,
            hard_deadline_at: expiresAt,
          })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        if (Number(inserted.numInsertedOrUpdatedRows ?? 0n) === 0) continue;
        opened += 1;
        await this.outbox.add(trx, 'license.expiring', license.id, {
          licenseId: license.id,
          placeId: license.place_id,
          expiresAt: expiresAt.toISOString(),
        });
      }
      return { scanned: due.length, opened };
    });
  }
}
