// `notification-digest` (NOT-02; PRD §11: yeni üye ve harcama değişiklikleri "Günlük özet"): her akşam 19:00
// (Europe/Istanbul) son 24 saatin okunmamış özet bildirimlerini alıcı başına tek e-postada toplar.
// - Kaynak uygulama içi bildirimlerdir (NOT-01): alıcı, plan ve metin orada; okunmuş olan özete girmez.
// - Alıcının doğrulanmış adresi yoksa e-posta yazılmaz. Aynı gün için alıcı başına tek özet (tekil anahtar): iş yeniden
//   denense ya da aynı gün tekrar çalışsa da ikinci özet yok.
// - Yük boyutu sınırlı (e-posta kutusu 4 KB): satırlar kısaltılır, sığmayanlar "N bildirim daha" diye sayılır.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { NoticeMailer } from './notice-mailer.js';
import { snippet } from './notice-text.js';

export const DIGEST_TYPES = ['member_joined', 'expense_added', 'expense_updated', 'expense_deleted'] as const;
const MAX_PAYLOAD_BYTES = 3_600;
const LINE_MAX = 150;
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' });

interface Row {
  recipient_user_id: string | null;
  recipient_member_id: string | null;
  trip_id: string | null;
  title: string;
  body: string;
}

interface Group {
  tripId: string;
  tripTitle: string;
  lines: string[];
}

/** Alıcının satırlarından özet yükü; yük sınırı aşılırsa kalan satırlar sayılır. */
export function digestPayload(date: string, rows: readonly Pick<Row, 'trip_id' | 'title' | 'body'>[]): { date: string; groups: Group[]; more: number } | null {
  const groups: Group[] = [];
  let more = 0;
  for (const r of rows) {
    if (r.trip_id === null) continue;
    let group = groups.find((g) => g.tripId === r.trip_id);
    const isNew = group === undefined;
    if (!group) {
      group = { tripId: r.trip_id, tripTitle: snippet(r.title, 120), lines: [] };
      groups.push(group);
    }
    group.lines.push(snippet(r.body, LINE_MAX));
    if (Buffer.byteLength(JSON.stringify({ date, groups, more: 0 }), 'utf8') > MAX_PAYLOAD_BYTES) {
      group.lines.pop();
      if (isNew) groups.pop();
      more++;
    }
  }
  return groups.length === 0 ? null : { date, groups, more };
}

@Injectable()
export class NotificationDigestHandler implements JobHandler<'notification-digest'>, OnModuleInit {
  readonly queue = 'notification-digest' as const;

  private readonly logger = new Logger('NotificationDigest');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
    private readonly mailer: NoticeMailer,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const date = DAY.format(new Date());
    const sent = await this.db.transaction().execute(async (trx) => {
      const rows = await trx
        .selectFrom('notifications.notification')
        .select(['recipient_user_id', 'recipient_member_id', 'trip_id', 'title', 'body'])
        .where('type', 'in', [...DIGEST_TYPES])
        .where('read_at', 'is', null)
        .where('created_at', '>', sql<Date>`now() - interval '24 hours'`)
        .where('expires_at', '>', sql<Date>`now()`)
        // D2-02 (BUS-05): bildirim yazıldıktan sonra plandan çıkarılan alıcının o plandaki bildirimleri özete girmez.
        .where(
          sql<boolean>`(trip_id IS NULL OR cardinality(notifications.recipient_active_trips(recipient_user_id, recipient_member_id, ARRAY[trip_id])) = 1)`,
        )
        .orderBy('recipient_user_id')
        .orderBy('recipient_member_id')
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      const byRecipient = new Map<string, Row[]>();
      for (const r of rows) {
        const key = r.recipient_user_id !== null ? `user:${r.recipient_user_id}` : `member:${r.recipient_member_id ?? ''}`;
        byRecipient.set(key, [...(byRecipient.get(key) ?? []), r]);
      }
      let count = 0;
      for (const [key, list] of byRecipient) {
        const payload = digestPayload(date, list);
        const first = list[0];
        if (!payload || !first) continue;
        const ok = await this.mailer.enqueue(trx, {
          userId: first.recipient_user_id,
          memberId: first.recipient_member_id ?? '',
          template: 'daily_digest',
          payload,
          dedupeKey: `digest:${date}:${key}`,
          tripIds: payload.groups.map((g) => g.tripId),
        });
        if (ok) count++;
      }
      return count;
    });
    if (sent > 0) this.logger.log({ event: 'notifications.digest', recipients: sent });
  }
}
