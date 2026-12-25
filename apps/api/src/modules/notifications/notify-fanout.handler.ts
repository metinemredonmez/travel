// `notify-fanout` (NOT-01; PRD §11 bildirim olayları; 40 §12.2–12.3; BUS-05, LOG-02): bir olaydan uygulama içi
// bildirimleri üretir.
// - Alıcılar işin çalıştığı anda dar veritabanı fonksiyonlarıyla hesaplanır (`trips.notice_*`, `ledger.notice_*`):
//   plandan çıkarılan üye atlanır, işlemi yapan kendine bildirim almaz. worker plan ve defter tablolarına doğrudan
//   erişmez.
// - Kayıtlı üyeye kullanıcı kimliğiyle (tüm planlarının bildirimleri bir arada), misafire üye kimliğiyle yazılır.
// - Bildirim olay + alıcı + tür anahtarıyla tekildir: yeniden deneme ya da olayın ikinci kez gelmesi ikinci bildirim
//   üretmez. Bir olayın bütün bildirimleri tek transaction'da yazılır.
// - Kuyruğa yalnız kimlik ve sabit kümeler girer; metin bu işte, okuma anında değil yazma anında üretilir.
// - E-posta (NOT-02; PRD §11): oylama açıldı, karar kilitlendi ya da açıldı, karardaki tesis değişti ve RSVP teyit
//   isteği alıcının doğrulanmış adresine hemen; yeni üye ve harcama değişiklikleri günlük özette (digest işi).
//   Transfer ve oylama kapanışı e-posta üretmez.
// - Zamanlanmış olaylar (NOT-J): oylamanın son 24 saati o anda oy vermemiş üyelere, hava uyarısı bütün üyelere (ikisi de
//   e-postayla); plan tamamlandı (masraf defteri hatırlatması) üyelere, "tarih adayları geçti" organizatörlere, yalnız
//   uygulama içi. Kapora ve ücretsiz iptal için son günler (G-12) rezervasyon sorumlusuna, yoksa organizatörlere;
//   e-postayla da. Karar günlerindeki doğa uyarısı (WX-02) bütün üyelere, e-postayla da.
// - Birleştirme önerisi (ACC-04 AC2): onaylayabilecek iki kayda, öneren hariç; öneri 48 saatte kapandığı için e-postayla da.
// - Plan silindi (GRP-14): silinen planın kayıtlı üyelerine, silen organizatör hariç; plana bağlı değil (plan
//   bildirimleriyle birlikte silinmez), yalnız uygulama içi.
// - Bildirim sonuçlandı (ADM-06): "Bu bilgi yanlış" diyen kişiye, yalnız uygulama içi.
// - Firma paneli (G-107): başvuranın kararı, sahibe itiraz haberi, erişimi biten kişiye haber; e-postayla da. Sahibe
//   günde en çok bir e-posta gider: art arda başvurular onu e-postaya boğmaz (uygulama içi bildirim her başvuruda).
// - Push (NOT-03; PRD §11 "Push (S)"): yeni yazılan bildirimlerden push alan türdekiler, kayıtlı alıcının etkin her
//   cihazı için `push.queued` olayıyla aynı transaction'da kuyruğa (PushDispatcher). Push kapalıysa olay yok.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database, Db } from '../../platform/database.js';
import type { BackupReason, EventType, WeatherAlertDay } from '../../platform/events.js';
import { validateEventPayload } from '../../platform/events.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry, PermanentJobError } from '../../platform/worker/jobs.js';
import { NoticeMailer } from './notice-mailer.js';
import { type NoticeType, snippet, TEXTS, title } from './notice-text.js';
import { PushDispatcher } from './push-dispatcher.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Hemen e-postayla da giden bildirim türleri (PRD §11 "E-posta ✓"). */
export const IMMEDIATE_EMAIL: ReadonlySet<NoticeType> = new Set<NoticeType>([
  'poll_opened',
  'poll_closing_soon',
  'decision_locked',
  'decision_reopened',
  'rsvp_confirmation_requested',
  'place_unpublished',
  'place_relisted',
  'weather_alert',
  'booking_deadline',
  'nature_alert',
  'member_merge_requested',
]);

/** Plana bağlı olmayan ve hemen e-postayla giden türler (G-107). */
const BUSINESS_EMAIL: ReadonlySet<NoticeType> = new Set<NoticeType>(['business_claim', 'business_dispute', 'business_access', 'business_change']);

type Trx = Transaction<Database>;

export interface Notice {
  memberId: string;
  userId: string | null;
  type: NoticeType;
  /** Silinen planın (0052) ve kayıtlı kullanıcının tesis bildiriminde (0078) boş. */
  tripId: string | null;
  subjectId: string | null;
  title: string;
  body: string;
  /** E-postanın tekil anahtarı olaydan farklıysa (ör. günde bir). */
  emailKey?: string;
}

interface Recipient {
  member_id: string;
  user_id: string | null;
  trip_title: string;
}

@Injectable()
export class NotifyFanoutHandler implements JobHandler<'notify-fanout'>, OnModuleInit {
  readonly queue = 'notify-fanout' as const;

  private readonly logger = new Logger('NotifyFanout');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly registry: JobRegistry,
    private readonly mailer: NoticeMailer,
    private readonly push: PushDispatcher,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(data: { eventId: string; eventType: EventType; payload: Record<string, unknown> }): Promise<void> {
    if (typeof data.eventId !== 'string' || !UUID_PATTERN.test(data.eventId)) throw new PermanentJobError('invalid_job_data');
    if (validateEventPayload(data.eventType, data.payload).length > 0) throw new PermanentJobError('invalid_job_data');
    const written = await this.db.transaction().execute(async (trx) => {
      const notices = await this.notices(trx, data.eventType, data.payload);
      if (notices.length === 0) return 0;
      const written = await trx
        .insertInto('notifications.notification')
        .values(
          notices.map((n) => ({
            recipient_user_id: n.userId,
            recipient_member_id: n.userId === null ? n.memberId : null,
            type: n.type,
            trip_id: n.tripId,
            subject_id: n.subjectId,
            title: n.title,
            body: n.body,
            dedupe_key: `${data.eventId}:${n.memberId}:${n.type}`,
          })),
        )
        .onConflict((oc) => oc.doNothing())
        .returning(['id', 'recipient_user_id', 'type'])
        .execute();
      await this.push.enqueue(trx, written);
      for (const n of notices) {
        if (BUSINESS_EMAIL.has(n.type)) {
          await this.mailer.enqueue(trx, {
            userId: n.userId,
            memberId: n.memberId,
            template: 'business_notice',
            payload: { kind: n.type },
            dedupeKey: n.emailKey ?? `${data.eventId}:${n.memberId}:${n.type}:email`,
            tripIds: [],
          });
          continue;
        }
        if (!IMMEDIATE_EMAIL.has(n.type) || n.tripId === null) continue;
        await this.mailer.enqueue(trx, {
          userId: n.userId,
          memberId: n.memberId,
          template: 'trip_notice',
          payload: { kind: n.type, tripId: n.tripId, tripTitle: n.title, body: n.body },
          dedupeKey: `${data.eventId}:${n.memberId}:${n.type}:email`,
          tripIds: [n.tripId],
        });
      }
      return notices.length;
    });
    if (written > 0) this.logger.log({ event: 'notifications.fanout', eventType: data.eventType, recipients: written });
  }

  /** Olay → bildirimler. Bilinmeyen olay türü kalıcı hatadır (rota tablosu ile bu anahtar birlikte değişir). */
  private async notices(trx: Trx, type: EventType, payload: Record<string, unknown>): Promise<Notice[]> {
    const p = payload as Record<string, string>;
    switch (type) {
      case 'member.joined': {
        const [joined] = (await sql<{ trip_id: string; display_name: string }>`SELECT * FROM trips.notice_member(${p.memberId}::uuid)`.execute(trx)).rows;
        if (!joined) return [];
        const managers = await this.audience(trx, p.tripId ?? '', 'managers');
        return managers
          .filter((r) => r.member_id !== p.memberId)
          .map((r) => this.notice(r, 'member_joined', p.tripId ?? '', p.memberId ?? null, TEXTS.memberJoined(joined.display_name)));
      }
      case 'member.merge_requested': {
        // Öneri bu arada sonuçlandıysa ya da süresi dolduysa satır dönmez (BUS-05).
        const { rows } = await sql<Recipient & { trip_id: string; source_name: string; target_name: string; expires_at: Date }>`
          SELECT * FROM trips.notice_merge(${p.requestId}::uuid)`.execute(trx);
        return rows.map((r) =>
          this.notice(r, 'member_merge_requested', r.trip_id, p.requestId ?? null, TEXTS.mergeRequested(r.source_name, r.target_name, r.expires_at)),
        );
      }
      case 'poll.opened':
      case 'poll.closed': {
        const [poll] = (
          await sql<{ trip_id: string; poll_type: string; created_by_member_id: string }>`SELECT * FROM trips.notice_poll(${p.pollId}::uuid)`.execute(trx)
        ).rows;
        // Karar kilidinin kapattığı oylama ayrı bildirim üretmez (karar bildirimi yeter).
        if (!poll || (type === 'poll.closed' && p.closedBy === 'decision')) return [];
        // Ölen iş panelden günler sonra yeniden denenebilir (ADM-10): kapanmış oylama "açıldı" diye duyurulmaz (BUS-05).
        if (type === 'poll.opened') {
          const { rows } = await sql<{ open: boolean }>`SELECT trips.notice_poll_is_open(${p.pollId}::uuid) AS open`.execute(trx);
          if (rows[0]?.open !== true) return [];
        }
        const all = await this.audience(trx, poll.trip_id, 'all');
        const skip = type === 'poll.opened' || p.closedBy === 'member' ? poll.created_by_member_id : null;
        return all
          .filter((r) => r.member_id !== skip)
          .map((r) =>
            this.notice(
              r,
              type === 'poll.opened' ? 'poll_opened' : 'poll_closed',
              poll.trip_id,
              p.pollId ?? null,
              type === 'poll.opened' ? TEXTS.pollOpened(poll.poll_type, p.backupReason as BackupReason | undefined) : TEXTS.pollClosed(poll.poll_type),
            ),
          );
      }
      case 'poll.closing_soon': {
        const { rows } = await sql<Recipient & { trip_id: string; poll_type: string; closes_at: Date }>`
          SELECT * FROM trips.notice_poll_nonvoters(${p.pollId}::uuid)`.execute(trx);
        return rows.map((r) => this.notice(r, 'poll_closing_soon', r.trip_id, p.pollId ?? null, TEXTS.pollClosingSoon(r.poll_type, r.closes_at)));
      }
      case 'trip.completed': {
        const all = await this.audience(trx, p.tripId ?? '', 'all');
        return all.map((r) => this.notice(r, 'trip_reminder', p.tripId ?? '', p.decisionId ?? null, TEXTS.tripCompleted()));
      }
      case 'trip.orphaned': {
        // ACC-05, PRD §6.5: kalan üyeler (yalnız misafirler) planın silineceğini öğrenir.
        const all = await this.audience(trx, p.tripId ?? '', 'all');
        return all.map((r) => this.notice(r, 'trip_reminder', p.tripId ?? '', null, TEXTS.tripOrphaned(p.purgeOn ?? '')));
      }
      case 'trip.purge_scheduled': {
        const all = await this.audience(trx, p.tripId ?? '', 'all');
        return all.map((r) => this.notice(r, 'trip_reminder', p.tripId ?? '', null, TEXTS.tripPurgeScheduled(p.purgeOn ?? '')));
      }
      case 'trip.deleted': {
        // GRP-14: yalnız kayıtlı üyeler (misafirin verisi planla gider), silen organizatör hariç; yalnız uygulama içi.
        // Alıcılar silme anındaki kayıttan tüketilir (0055, D4-05): temizlik önce çalışsa da liste kaybolmaz.
        if (!UUID_PATTERN.test(p.tripId ?? '')) return [];
        const { rows } = await sql<Recipient>`SELECT * FROM trips.notice_deleted_audience(${p.tripId}::uuid)`.execute(trx);
        return rows
          .filter((r) => r.member_id !== p.deletedByMemberId)
          .map((r) => ({ ...this.notice(r, 'trip_deleted', p.tripId ?? '', null, TEXTS.tripDeleted()), tripId: null }));
      }
      case 'trip.dates_passed': {
        const managers = await this.audience(trx, p.tripId ?? '', 'managers');
        return managers.map((r) => this.notice(r, 'trip_reminder', p.tripId ?? '', null, TEXTS.datesPassed(p.lastDate ?? '')));
      }
      case 'trip.booking_deadline': {
        // Alıcı, durum ve tarih işin çalıştığı anda yeniden okunur: tarih değiştiyse, kapora işaretlendiyse ya da gün geçtiyse
        // satır dönmez (BUS-05).
        const kind = p.kind === 'deposit' ? 'deposit' : 'cancellation';
        const { rows } = await sql<Recipient & { trip_id: string; place_name: string | null; deposit_percent: number | null }>`
          SELECT * FROM trips.notice_booking(${p.decisionId}::uuid, ${kind}, ${p.dueOn}::date)`.execute(trx);
        return rows.map((r) =>
          this.notice(r, 'booking_deadline', r.trip_id, p.decisionId ?? null, TEXTS.bookingDeadline(kind, p.dueOn ?? '', r.place_name, r.deposit_percent)),
        );
      }
      case 'trip.nature_alert': {
        // Karar açıldıysa ya da uyarı kaldırıldıysa satır dönmez (BUS-05).
        const { rows } = await sql<Recipient & { trip_id: string; place_name: string | null; title: string; source: string }>`
          SELECT * FROM trips.notice_nature(${p.decisionId}::uuid, ${p.alertId}::uuid)`.execute(trx);
        return rows.map((r) => this.notice(r, 'nature_alert', r.trip_id, p.decisionId ?? null, TEXTS.natureAlert(r.title, r.source, r.place_name)));
      }
      case 'trip.weather_alert': {
        // Geçmiş gün için uyarı gitmez (yeniden denenen iş, BUS-05).
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
        const days = (payload.days as WeatherAlertDay[]).filter((d) => d.date >= today);
        if (days.length === 0) return [];
        const all = await this.audience(trx, p.tripId ?? '', 'all');
        return all.map((r) => this.notice(r, 'weather_alert', p.tripId ?? '', p.decisionId ?? null, TEXTS.weatherAlert(days)));
      }
      case 'trip.decided':
      case 'trip.reopened':
      case 'trip.place_unlisted':
      case 'trip.place_relisted':
        return this.decisionNotices(trx, type, p);
      case 'expense.added':
      case 'expense.updated':
      case 'expense.deleted': {
        const kind = type.slice('expense.'.length) as 'added' | 'updated' | 'deleted';
        const { rows } = await sql<Recipient & { trip_id: string; description: string; amount_kurus: string; actor_name: string | null }>`
          SELECT * FROM ledger.notice_expense(${p.expenseId}::uuid, ${kind})`.execute(trx);
        return rows.map((r) =>
          this.notice(r, `expense_${kind}`, r.trip_id, p.expenseId ?? null, TEXTS.expense(kind, r.actor_name ?? 'Bir üye', r.description, Number(r.amount_kurus))),
        );
      }
      case 'transfer.marked_sent':
      case 'transfer.confirmed':
      case 'transfer.disputed':
      case 'transfer.cancelled': {
        const kind = type.slice('transfer.'.length) as 'marked_sent' | 'confirmed' | 'disputed' | 'cancelled';
        const { rows } = await sql<Recipient & { trip_id: string; amount_kurus: string; actor_name: string | null }>`
          SELECT * FROM ledger.notice_transfer(${p.transferId}::uuid, ${kind})`.execute(trx);
        return rows.map((r) =>
          this.notice(r, `transfer_${kind}`, r.trip_id, p.transferId ?? null, TEXTS.transfer(kind, r.actor_name ?? 'Bir üye', Number(r.amount_kurus))),
        );
      }
      case 'report.closed': {
        // Kayıtlı kullanıcının bildirimi plana bağlı değildir; misafir yalnız kendi planının bildirimlerini görür (0078).
        const { rows } = await sql<{ member_id: string | null; user_id: string | null; trip_id: string | null; place_name: string; resolution: string }>`
          SELECT * FROM catalog.notice_report(${p.reportId}::uuid)`.execute(trx);
        return rows.map((r) => ({
          memberId: r.member_id ?? r.user_id ?? '',
          userId: r.user_id,
          type: 'report_reviewed',
          tripId: r.trip_id,
          subjectId: p.reportId ?? null,
          title: title(r.place_name),
          body: TEXTS.reportReviewed(r.resolution),
        }));
      }
      case 'business.claim_decided':
      case 'business.claim_disputed': {
        const [c] = (
          await sql<{ applicant_user_id: string | null; owner_user_id: string | null; status: string; place_name: string | null }>`
            SELECT * FROM catalog.notice_business_claim(${p.claimId}::uuid)`.execute(trx)
        ).rows;
        if (!c) return [];
        const about = { tripId: null, subjectId: p.claimId ?? null, title: snippet(c.place_name ?? '', 120) || 'İşletme başvurusu' };
        if (type === 'business.claim_disputed') {
          // Başvuru bu arada geri çekildiyse ya da sonuçlandıysa sahibe haber gitmez (BUS-05).
          if (c.owner_user_id === null || !['submitted', 'info_requested'].includes(c.status)) return [];
          const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
          return [
            {
              ...about,
              memberId: c.owner_user_id,
              userId: c.owner_user_id,
              type: 'business_dispute',
              body: TEXTS.businessDispute(),
              emailKey: `business_dispute:${c.owner_user_id}:${day}`,
            },
          ];
        }
        // Karar bu arada değiştiyse (ör. bilgi tamamlanıp yeniden gönderildi) eski haber gitmez.
        if (c.applicant_user_id === null || c.status !== p.outcome) return [];
        return [{ ...about, memberId: c.applicant_user_id, userId: c.applicant_user_id, type: 'business_claim', body: TEXTS.businessClaim(p.outcome ?? '') }];
      }
      case 'business.change_decided': {
        const [c] = (
          await sql<{ user_id: string; place_id: string; kind: string; status: string; place_name: string }>`
            SELECT * FROM catalog.notice_business_change(${p.changeId}::uuid)`.execute(trx)
        ).rows;
        if (!c || c.status !== p.outcome) return [];
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
        return [
          {
            tripId: null,
            subjectId: c.place_id,
            title: snippet(c.place_name, 120) || 'Tesis önerin',
            memberId: c.user_id,
            userId: c.user_id,
            type: 'business_change',
            body: TEXTS.businessChange(c.kind, c.status),
            // Yirmi fotoğraf yirmi e-posta olmaz: tesis başına günde bir (MAIL-01).
            emailKey: `business_change:${c.user_id}:${c.place_id}:${day}`,
          },
        ];
      }
      case 'business.access_ended': {
        const { rows } = await sql<{ name: string | null }>`SELECT catalog.notice_place_name(${p.placeId}::uuid) AS name`.execute(trx);
        const user = p.userId ?? '';
        return [
          {
            memberId: user,
            userId: user,
            type: 'business_access',
            tripId: null,
            subjectId: p.placeId ?? null,
            title: snippet(rows[0]?.name ?? '', 120) || 'Tesis erişimi',
            body: TEXTS.businessAccess(p.reason ?? ''),
          },
        ];
      }
      default:
        throw new PermanentJobError('unsupported_event');
    }
  }

  private async decisionNotices(trx: Trx, type: EventType, p: Record<string, string>): Promise<Notice[]> {
    const { rows } = await sql<
      Recipient & {
        trip_id: string;
        confirm: boolean;
        start_date: string;
        end_date: string;
        place_name: string | null;
        decided_by_member_id: string;
        superseded_by_member_id: string | null;
      }
    >`SELECT * FROM trips.notice_decision(${p.decisionId}::uuid)`.execute(trx);
    const out: Notice[] = [];
    for (const r of rows) {
      const subject = p.decisionId ?? null;
      if (type === 'trip.decided') {
        // Karar bu arada yeniden açıldıysa eski "kilitlendi" haberi gitmez (yeniden denenen iş, BUS-05).
        if (r.superseded_by_member_id !== null) continue;
        if (r.member_id !== r.decided_by_member_id) {
          out.push(this.notice(r, 'decision_locked', r.trip_id, subject, TEXTS.decisionLocked(r.start_date, r.end_date, r.place_name)));
        }
        // GRP-04 AC3: seçilen tarihe "Olabilir" ya da "Uygun değil" demiş üyeye teyit isteği (kilitleyene de).
        if (r.confirm) out.push(this.notice(r, 'rsvp_confirmation_requested', r.trip_id, subject, TEXTS.rsvpConfirmation(r.start_date, r.end_date)));
      } else if (type === 'trip.reopened') {
        if (r.member_id !== r.superseded_by_member_id) out.push(this.notice(r, 'decision_reopened', r.trip_id, subject, TEXTS.decisionReopened()));
      }
    }
    if (type === 'trip.place_unlisted' || type === 'trip.place_relisted') {
      // Organizatörlere (GRP-08 AC3); tesis adı kararın kart görüntüsünden.
      const place = rows[0]?.place_name ?? null;
      const managers = await this.audience(trx, p.tripId ?? '', 'managers');
      return managers.map((r) =>
        this.notice(
          r,
          type === 'trip.place_unlisted' ? 'place_unpublished' : 'place_relisted',
          p.tripId ?? '',
          p.decisionId ?? null,
          type === 'trip.place_unlisted' ? TEXTS.placeUnpublished(place) : TEXTS.placeRelisted(place),
        ),
      );
    }
    return out;
  }

  private async audience(trx: Trx, tripId: string, scope: 'all' | 'managers'): Promise<Recipient[]> {
    if (!UUID_PATTERN.test(tripId)) return [];
    return (await sql<Recipient>`SELECT * FROM trips.notice_audience(${tripId}::uuid, ${scope})`.execute(trx)).rows;
  }

  private notice(r: Recipient, type: NoticeType, tripId: string, subjectId: string | null, text: string): Notice {
    return { memberId: r.member_id, userId: r.user_id, type, tripId, subjectId, title: title(r.trip_title), body: text };
  }
}
