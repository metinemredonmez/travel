// `weekly-freshness-digest` (ADM-04 AC2; 40 §12.2): her pazartesi 08:00 (Europe/Istanbul) panoyu görebilen etkin
// yöneticilere, süresi geçen kontrollerin bölge ve bilgi türüne göre sayısı.
// - Sayılar panoyla aynı görünümden, yalnız fonksiyonla gelir (0074): worker tesis adını ve yönetici tablosunu okumaz.
// - Alıcı başına haftada tek ileti (tekil anahtar). Geciken ve yaklaşan kontrol yoksa ileti yazılmaz.
// - Yetki gönderimden hemen önce yeniden sorulur (email-send; BUS-05).
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { EmailKeys } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { DATABASE, EMAIL_KEYS } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { addressHmac } from './address.js';

export const ADMIN_DIGEST_TEMPLATE = 'admin_freshness_digest';
/** Kuyrukta takılan özet bu süreden sonra bayattır. */
const VALID_HOURS = 48;
/** E-posta kutusunun yükü 4 KB; kalan bölgeler sayıyla yazılır. */
const MAX_REGIONS = 20;
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });

export interface DigestCount {
  region_name: string;
  field: string;
  overdue: number;
  due_soon: number;
}

export interface FreshnessDigest {
  overdue: number;
  dueSoon: number;
  regions: { name: string; overdue: Record<string, number> }[];
  /** Listeye sığmayan bölge sayısı. */
  more: number;
}

/** İçinde bulunulan haftanın pazartesi günü (İstanbul): aynı hafta ikinci özet yazılmaz. */
export function weekOf(now: Date): string {
  const day = new Date(`${DAY.format(now)}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** En çok gecikmesi olan bölge önce. Yazılacak bir şey yoksa `null`. */
export function freshnessDigest(rows: readonly DigestCount[]): FreshnessDigest | null {
  const regions = new Map<string, Record<string, number>>();
  let overdue = 0;
  let dueSoon = 0;
  for (const r of rows) {
    overdue += r.overdue;
    dueSoon += r.due_soon;
    if (r.overdue > 0) regions.set(r.region_name, { ...regions.get(r.region_name), [r.field]: r.overdue });
  }
  if (overdue + dueSoon === 0) return null;
  const total = (x: Record<string, number>): number => Object.values(x).reduce((a, b) => a + b, 0);
  const sorted = [...regions].map(([name, counts]) => ({ name, overdue: counts })).sort((a, b) => total(b.overdue) - total(a.overdue) || a.name.localeCompare(b.name, 'tr'));
  return { overdue, dueSoon, regions: sorted.slice(0, MAX_REGIONS), more: Math.max(0, sorted.length - MAX_REGIONS) };
}

@Injectable()
export class FreshnessDigestHandler implements JobHandler<'weekly-freshness-digest'>, OnModuleInit {
  readonly queue = 'weekly-freshness-digest' as const;

  private readonly logger = new Logger('FreshnessDigest');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(EMAIL_KEYS) private readonly keys: EmailKeys,
    private readonly registry: JobRegistry,
    private readonly outbox: Outbox,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const recipients = await this.run(new Date());
    if (recipients > 0) this.logger.log({ event: 'freshness.digest', recipients });
  }

  /** Yazılan ileti sayısı. */
  run(now: Date): Promise<number> {
    const week = weekOf(now);
    return this.db.transaction().execute(async (trx) => {
      const digest = freshnessDigest((await sql<DigestCount>`SELECT * FROM catalog.freshness_digest()`.execute(trx)).rows);
      if (digest === null) return 0;
      const { rows } = await sql<{ admin_user_id: string; email: string }>`SELECT * FROM identity.admin_digest_recipients()`.execute(trx);
      let count = 0;
      for (const admin of rows) {
        const id = uuidv7();
        const inserted = await trx
          .insertInto('notifications.email_outbox')
          .values({
            id,
            category: 'transactional',
            to_address: admin.email,
            to_address_hmac: addressHmac(this.keys.addressHmacKey, admin.email),
            template_code: ADMIN_DIGEST_TEMPLATE,
            template_version: '1',
            payload: JSON.stringify(digest),
            dedupe_key: `freshness-digest:${week}:${admin.admin_user_id}`,
            not_after: sql<Date>`now() + make_interval(hours => ${VALID_HOURS})`,
          })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        if (Number(inserted.numInsertedOrUpdatedRows ?? 0) === 0) continue;
        await this.outbox.add(trx, 'email.queued', id, { emailOutboxId: id, category: 'transactional' });
        count += 1;
      }
      return count;
    });
  }
}
