// Olay şeması kaydı (40 §4.3, §4.4; 41 §12.3; LOG-02). Olay şeması modüller arası ortak sözleşmedir;
// platform hiçbir alan modülünü içe aktarmaz, yalnız sözleşmenin verisini taşır.
//
// Kurallar (unit testte zorlanır):
// - Yük yalnız kimlik, sayı, mantıksal değer, sabit küme (enum) ya da zaman damgası taşır; serbest metin yok.
// - Kişisel veri adı taşıyan alan yasak (e-posta, ad, token, kod, IBAN...).
// - Geriye uyumsuz değişiklikte `version` artar; eski sürüm tüketiciler güncellenene kadar korunur.
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';

const UUID = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' } as const;
const DATE = { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' } as const;
/** UTC zaman damgası (`Date.toISOString()` biçimi). */
const TIMESTAMP = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' } as const;

/** Tesisin yayından düşme nedeni (41 §3.2 `suspension_reason` + arşiv). */
export const UNPUBLISH_REASONS = ['license_expired', 'license_invalid', 'official_notice', 'report', 'ops', 'closed', 'archived'] as const;

/** Kullanıcı bildirim nedenleri (PLC-04 AC1; spec `ReportInput.reason`). */
export const REPORT_REASONS = ['price', 'closed', 'license', 'contact', 'photo', 'other'] as const;

export interface EventDefinition {
  version: number;
  /** `platform.outbox.aggregate_type`. */
  aggregate: string;
  /** JSON Schema 2020-12; `additionalProperties: false` zorunlu. */
  schema: Record<string, unknown>;
}

export const EVENTS = {
  // notifications: e-posta kutusuna gönderilecek satır eklendi (41 §12.2 ikinci outbox).
  'email.queued': {
    version: 1,
    aggregate: 'email',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['emailOutboxId', 'category'],
      properties: {
        emailOutboxId: UUID,
        category: { enum: ['security', 'transactional', 'marketing'] },
      },
    },
  },
  // catalog (41 §12.3): belge süresi süpürmesi (41 §4.1 katman 3).
  'license.expired': {
    version: 1,
    aggregate: 'license',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['licenseId', 'placeId'],
      properties: { licenseId: UUID, placeId: UUID },
    },
  },
  'license.expiring': {
    version: 1,
    aggregate: 'license',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['licenseId', 'placeId', 'expiresAt'],
      properties: { licenseId: UUID, placeId: UUID, expiresAt: TIMESTAMP },
    },
  },
  // catalog: "Bu bilgi yanlış" bildirimi admin kuyruğuna düştü (PLC-04 AC2, ADM-06). Açıklama metni taşınmaz.
  'report.created': {
    version: 1,
    aggregate: 'report',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['reportId', 'placeId', 'reason', 'priority'],
      properties: {
        reportId: UUID,
        placeId: UUID,
        reason: { enum: [...REPORT_REASONS] },
        priority: { enum: ['p0', 'p1', 'p2'] },
      },
    },
  },
  // catalog: resmî yazı kaydedildi (ADM-06 AC3). Yazının numarası ve özeti taşınmaz.
  'report.official_received': {
    version: 1,
    aggregate: 'report',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['reportId', 'slaDueAt'],
      properties: { reportId: UUID, slaDueAt: TIMESTAMP },
    },
  },
  // catalog: bildirim sonuçlandı (ADM-06). Sonuç işin çalıştığı anda okunur.
  'report.closed': {
    version: 1,
    aggregate: 'report',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['reportId'],
      properties: { reportId: UUID },
    },
  },
  // catalog: sahipli tesise başka biri başvurdu ya da itiraz etti (G-107). Bugünkü sahip işin çalıştığı anda okunur.
  'business.claim_disputed': {
    version: 1,
    aggregate: 'business_claim',
    schema: { type: 'object', additionalProperties: false, required: ['claimId'], properties: { claimId: UUID } },
  },
  // catalog: başvuru karara bağlandı ya da bilgi istendi (G-107). Gerekçe ve açıklama taşınmaz.
  'business.claim_decided': {
    version: 1,
    aggregate: 'business_claim',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['claimId', 'outcome'],
      properties: { claimId: UUID, outcome: { enum: ['approved', 'rejected', 'info_requested'] } },
    },
  },
  // catalog: işletmenin bilgi, fotoğraf ya da belge önerisi karara bağlandı (G-107). Alan ve gerekçe taşınmaz.
  'business.change_decided': {
    version: 1,
    aggregate: 'business_change',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['changeId', 'outcome'],
      properties: { changeId: UUID, outcome: { enum: ['accepted', 'rejected'] } },
    },
  },
  // catalog: kişinin tesisteki erişimi bitti (G-107): başka bir sahip onaylandı ya da yönetici kaldırdı.
  'business.access_ended': {
    version: 1,
    aggregate: 'place',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['placeId', 'userId', 'reason'],
      properties: { placeId: UUID, userId: UUID, reason: { enum: ['replaced', 'admin'] } },
    },
  },
  'place.unpublished': {
    version: 1,
    aggregate: 'place',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['placeId', 'reason'],
      properties: { placeId: UUID, reason: { enum: [...UNPUBLISH_REASONS] } },
    },
  },
  // catalog: tesis yayına girdi ya da yeniden yayına girdi (41 §12.3). Üretici admin yayın akışı (ADM); tüketici trips:
  // karardaki tesis geri gelince organizatöre bildirim olayı (GRP-08 AC3).
  'place.published': {
    version: 1,
    aggregate: 'place',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['placeId', 'regionId', 'version'],
      properties: { placeId: UUID, regionId: UUID, version: { type: 'integer', minimum: 1 } },
    },
  },
  // catalog: tesis konumu değişti (41 §6.4, §12.3). Tüketici geo: o tesisin sürüş süresi önbelleği silinir.
  // Üretici katalog düzenleme akışı (admin); konum yükte taşınmaz.
  'place.location_changed': {
    version: 1,
    aggregate: 'place',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['placeId'],
      properties: { placeId: UUID },
    },
  },
  // trips: oylama kapandı (GRP-06 AC4; 41 §12.3). Üretici organizatör kapatması, son tarih süpürmesi (`poll-close`) ve
  // karar kilidi (GRP-08, `decision`). Tüketici bildirim dilimiyle (NOT-01): organizatöre "oylama kapandı".
  'poll.closed': {
    version: 1,
    aggregate: 'poll',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'pollId', 'closedBy'],
      properties: { tripId: UUID, pollId: UUID, closedBy: { enum: ['member', 'system', 'decision'] } },
    },
  },
  // trips: karar kilitlendi (GRP-08 AC1; PRD §6.3 "üyelere bildirim"). Gerekçe metni taşınmaz; bildirim içeriği
  // tüketicide plandan okunur. Tüketici NOT-01 (`decision_locked`) ve RSVP teyidi bildirimi (GRP-04 AC3).
  'trip.decided': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'differsFromWinner'],
      properties: { tripId: UUID, decisionId: UUID, differsFromWinner: { type: 'boolean' } },
    },
  },
  // trips: kilitli kararın tesisi yayından kalktı ya da geri geldi (GRP-08 AC3). Üretici worker (`trip-place-listing`);
  // aynı karar için tekrar etmez. Tüketici NOT-01: organizatöre "Tesis artık listelenmiyor" / "Tesis yeniden yayında".
  'trip.place_unlisted': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'placeId'],
      properties: { tripId: UUID, decisionId: UUID, placeId: UUID },
    },
  },
  'trip.place_relisted': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'placeId'],
      properties: { tripId: UUID, decisionId: UUID, placeId: UUID },
    },
  },
  // trips: karar yeniden açıldı (`decided → planning`; PRD §6.3). Tüketici NOT-01 (`decision_reopened`).
  'trip.reopened': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId'],
      properties: { tripId: UUID, decisionId: UUID },
    },
  },
  // trips: plana yeni üye katıldı (davetle; GRP-03). Tüketici NOT-01: organizatörlere "plana katıldı".
  'member.joined': {
    version: 1,
    aggregate: 'trip_member',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'memberId'],
      properties: { tripId: UUID, memberId: UUID },
    },
  },
  // trips: organizatör iki kaydın birleştirilmesini önerdi (ACC-04 AC2; 41 §10.4). Tüketici NOT-01: onaylayacak iki kayda.
  // Üyeler olaya yazılmaz; önerinin o anki hâlinden okunur.
  'member.merge_requested': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'requestId'],
      properties: { tripId: UUID, requestId: UUID },
    },
  },
  // trips: oylama açıldı (GRP-06, GRP-07). Tüketici NOT-01: açan dışındaki üyelere. B planı oylamasında (GRP-15) neden de
  // taşınır; karar aynı işlemde yeniden açılır ve ayrıca `trip.reopened` yazılmaz (üyeye tek bildirim).
  'poll.opened': {
    version: 1,
    aggregate: 'poll',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'pollId', 'pollType'],
      properties: { tripId: UUID, pollId: UUID, pollType: { enum: ['date', 'plan'] }, backupReason: { enum: ['weather', 'nature', 'place_unlisted', 'other'] } },
    },
  },
  // ledger (41 §12.3): harcama eklendi, düzenlendi, silindi (LED-01 AC5). Tüketici NOT-01: bölüşüme dahil üyelere
  // uygulama içi bildirim; alıcılar harcamanın paylarından okunur. Tutar, açıklama ve üye kimliği taşınmaz.
  'expense.added': {
    version: 1,
    aggregate: 'expense',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'expenseId'],
      properties: { tripId: UUID, expenseId: UUID },
    },
  },
  'expense.updated': {
    version: 1,
    aggregate: 'expense',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'expenseId', 'version'],
      properties: { tripId: UUID, expenseId: UUID, version: { type: 'integer', minimum: 2 } },
    },
  },
  'expense.deleted': {
    version: 1,
    aggregate: 'expense',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'expenseId'],
      properties: { tripId: UUID, expenseId: UUID },
    },
  },
  // ledger: "Gönderdim / Aldım / Almadım" (LED-03; 41 §12.3). Tüketici NOT-01: "Gönderdim" alacaklıya, onay ve
  // geri alma borçluya ya da alacaklıya, itiraz borçluya. Tutar ve not taşınmaz.
  'transfer.marked_sent': {
    version: 1,
    aggregate: 'transfer',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'transferId'],
      properties: { tripId: UUID, transferId: UUID },
    },
  },
  'transfer.confirmed': {
    version: 1,
    aggregate: 'transfer',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'transferId'],
      properties: { tripId: UUID, transferId: UUID },
    },
  },
  'transfer.disputed': {
    version: 1,
    aggregate: 'transfer',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'transferId'],
      properties: { tripId: UUID, transferId: UUID },
    },
  },
  'transfer.cancelled': {
    version: 1,
    aggregate: 'transfer',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'transferId', 'cancelReason'],
      properties: { tripId: UUID, transferId: UUID, cancelReason: { enum: ['debtor_withdrew', 'member_merged'] } },
    },
  },
  // trips: oylamanın son 24 saati (NOT-J; PRD §11 "Oylama açıldı / son 24 saat"). Üretici `poll-reminder` süpürmesi,
  // oylama başına bir kez. Tüketici NOT-J: o anda oy vermemiş üyelere uygulama içi bildirim ve e-posta.
  'poll.closing_soon': {
    version: 1,
    aggregate: 'poll',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'pollId', 'pollType'],
      properties: { tripId: UUID, pollId: UUID, pollType: { enum: ['date', 'plan'] } },
    },
  },
  // trips: plan tamamlandı (PRD §6.3 `decided → completed`, sistem; bitiş gününün 23:59'u + 24 saat). Üretici
  // `trip-lifecycle`. Tüketici NOT-J: üyelere masraf defteri hatırlatması.
  'trip.completed': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId'],
      properties: { tripId: UUID, decisionId: UUID },
    },
  },
  // trips: karar verilmemiş planın son tarih adayı 7 günden eski (40 §12.2 `trip-lifecycle`). Aday başına bir kez.
  // Tüketici NOT-J: organizatörlere hatırlatma.
  'trip.dates_passed': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'lastDate'],
      properties: { tripId: UUID, lastDate: DATE },
    },
  },
  // trips: kapora ya da ücretsiz iptal için son günler (G-12). Üretici `trip-booking-reminder`; karar, tür ve tarih başına bir
  // kez. Tüketici NOT-J: rezervasyon sorumlusuna (yoksa organizatörlere) uygulama içi bildirim ve e-posta.
  'trip.booking_deadline': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'kind', 'dueOn'],
      properties: { tripId: UUID, decisionId: UUID, kind: { type: 'string', enum: ['deposit', 'cancellation'] }, dueOn: DATE },
    },
  },
  // trips: karar günlerinde tesisin yerini ilgilendiren doğa uyarısı (WX-02). Üretici `trip-nature-alert`; karar ve uyarı başına
  // bir kez. Tüketici NOT-J: bütün üyelere uygulama içi bildirim ve e-posta; metin uyarının o anki hâlinden okunur.
  'trip.nature_alert': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'alertId'],
      properties: { tripId: UUID, decisionId: UUID, alertId: UUID },
    },
  },
  // trips: hava uyarısı (PRD §11 "Tarih geldi, hava uyarısı"; günlük kontrol başlangıçtan 3 gün önce başlar). Üretici
  // `trip-weather-alert`; karar ve uyarı kümesi başına bir kez. Gün başına yalnız eşiği aşan ölçüler (tam sayı).
  // Tüketici NOT-J: bütün üyelere uygulama içi bildirim ve e-posta.
  'trip.weather_alert': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'decisionId', 'days'],
      properties: {
        tripId: UUID,
        decisionId: UUID,
        days: {
          type: 'array',
          minItems: 1,
          maxItems: 16,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['date'],
            minProperties: 2,
            properties: {
              date: DATE,
              windKmh: { type: 'integer', minimum: 0, maximum: 400 },
              precipPct: { type: 'integer', minimum: 0, maximum: 100 },
            },
          },
        },
      },
    },
  },
  // trips: organizatör hesabını sildi ve planda kayıtlı üye kalmadı (ACC-05, PRD §6.5): plan `purgeOn` günü silinecek.
  // Üretici `account-purge` (kalıcı silmeyle aynı transaction). Tüketici: kalan üyelere (misafirler) uygulama içi bildirim.
  'trip.orphaned': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'purgeOn'],
      properties: { tripId: UUID, purgeOn: DATE },
    },
  },
  // trips: plan 24 aydır kullanılmadı (41 §15.1; 0093), `purgeOn` günü silinecek. Üretici `trip-lifecycle` (silme zamanını yazan
  // transaction). Tüketici: bütün üyelere uygulama içi hatırlatma.
  'trip.purge_scheduled': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'purgeOn'],
      properties: { tripId: UUID, purgeOn: DATE },
    },
  },
  // trips: organizatör planı sildi (GRP-14 deleteTrip; NFR-10). Üretici Trips.remove (silmeyle aynı transaction).
  // Tüketici: kayıtlı üyelere plana bağlı olmayan uygulama içi bildirim; silen üyeye gitmez.
  'trip.deleted': {
    version: 1,
    aggregate: 'trip',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['tripId', 'deletedByMemberId'],
      properties: { tripId: UUID, deletedByMemberId: UUID },
    },
  },
  // notifications: mobil push (NOT-03; 40 §12.2 `push-send`). Üretici `notify-fanout`: push alan türde, kayıtlı
  // alıcının etkin her cihazı için bildirimle aynı transaction'da bir kez. Yük yalnız kimlik; metin ve token işte okunur.
  'push.queued': {
    version: 1,
    aggregate: 'notification',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['notificationId', 'deviceId'],
      properties: { notificationId: UUID, deviceId: UUID },
    },
  },
  // notifications: SMS kutusuna satır eklendi (ADM-15; 0066 `identity.admin_enqueue_sms`). Yük yalnız satır kimliği;
  // numara ve kod işte okunur.
  'sms.queued': {
    version: 1,
    aggregate: 'sms',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['smsOutboxId'],
      properties: { smsOutboxId: UUID },
    },
  },
  // outbound: panelden sağlayıcı isteği (ADM-18; 0077 `outbound.admin_request_provider`). Yük yalnız satır kimliği; arama
  // metni ve sonuç satırda durur.
  'provider.requested': {
    version: 1,
    aggregate: 'provider_request',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['providerRequestId'],
      properties: { providerRequestId: UUID },
    },
  },
  // identity: panel bekleme listesinden davet etti (ADM-09; 0079 `identity.admin_invite_waitlist`). Kod worker'da üretilir; yükte
  // yalnız satır kimliği.
  'waitlist.invited': {
    version: 1,
    aggregate: 'waitlist_entry',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['waitlistEntryId'],
      properties: { waitlistEntryId: UUID },
    },
  },
  // identity: destek hesabın silinmesini planladı (ADM-08; 0080 `identity.admin_support_request_deletion`). Yükte yalnız talebin kimliği;
  // hesap sahibinin adresi işte okunur.
  'account.deletion_scheduled': {
    version: 1,
    aggregate: 'deletion_request',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['deletionRequestId'],
      properties: { deletionRequestId: UUID },
    },
  },
  // media: karantinadaki dosyanın yüklemesi tamamlandı (ADM-03; FIL-01). Tarama ve yeniden kodlama worker'da.
  'media.uploaded': {
    version: 1,
    aggregate: 'media',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['mediaId'],
      properties: { mediaId: UUID },
    },
  },
} as const satisfies Record<string, EventDefinition>;

export type EventType = keyof typeof EVENTS;

/** B planı oylamasının nedeni (GRP-15). */
export type BackupReason = 'weather' | 'nature' | 'place_unlisted' | 'other';

export interface EventPayloads {
  'email.queued': { emailOutboxId: string; category: 'security' | 'transactional' | 'marketing' };
  'license.expired': { licenseId: string; placeId: string };
  'license.expiring': { licenseId: string; placeId: string; expiresAt: string };
  'place.unpublished': { placeId: string; reason: (typeof UNPUBLISH_REASONS)[number] };
  'place.published': { placeId: string; regionId: string; version: number };
  'place.location_changed': { placeId: string };
  'report.created': { reportId: string; placeId: string; reason: (typeof REPORT_REASONS)[number]; priority: 'p0' | 'p1' | 'p2' };
  'report.official_received': { reportId: string; slaDueAt: string };
  'report.closed': { reportId: string };
  'business.claim_disputed': { claimId: string };
  'business.claim_decided': { claimId: string; outcome: 'approved' | 'rejected' | 'info_requested' };
  'business.change_decided': { changeId: string; outcome: 'accepted' | 'rejected' };
  'business.access_ended': { placeId: string; userId: string; reason: 'replaced' | 'admin' };
  'poll.closed': { tripId: string; pollId: string; closedBy: 'member' | 'system' | 'decision' };
  'trip.decided': { tripId: string; decisionId: string; differsFromWinner: boolean };
  'trip.reopened': { tripId: string; decisionId: string };
  'trip.place_unlisted': { tripId: string; decisionId: string; placeId: string };
  'trip.place_relisted': { tripId: string; decisionId: string; placeId: string };
  'member.joined': { tripId: string; memberId: string };
  'member.merge_requested': { tripId: string; requestId: string };
  'poll.opened': { tripId: string; pollId: string; pollType: 'date' | 'plan'; backupReason?: BackupReason };
  'expense.added': { tripId: string; expenseId: string };
  'expense.updated': { tripId: string; expenseId: string; version: number };
  'expense.deleted': { tripId: string; expenseId: string };
  'transfer.marked_sent': { tripId: string; transferId: string };
  'transfer.confirmed': { tripId: string; transferId: string };
  'transfer.disputed': { tripId: string; transferId: string };
  'transfer.cancelled': { tripId: string; transferId: string; cancelReason: 'debtor_withdrew' | 'member_merged' };
  'poll.closing_soon': { tripId: string; pollId: string; pollType: 'date' | 'plan' };
  'trip.completed': { tripId: string; decisionId: string };
  'trip.dates_passed': { tripId: string; lastDate: string };
  'trip.booking_deadline': { tripId: string; decisionId: string; kind: 'deposit' | 'cancellation'; dueOn: string };
  'trip.nature_alert': { tripId: string; decisionId: string; alertId: string };
  'trip.weather_alert': { tripId: string; decisionId: string; days: WeatherAlertDay[] };
  'trip.orphaned': { tripId: string; purgeOn: string };
  'trip.purge_scheduled': { tripId: string; purgeOn: string };
  'trip.deleted': { tripId: string; deletedByMemberId: string };
  'push.queued': { notificationId: string; deviceId: string };
  'sms.queued': { smsOutboxId: string };
  'provider.requested': { providerRequestId: string };
  'waitlist.invited': { waitlistEntryId: string };
  'account.deletion_scheduled': { deletionRequestId: string };
  'media.uploaded': { mediaId: string };
}

/** Hava uyarısında bir gün: yalnız eşiği aşan ölçüler (en yüksek saatlik rüzgâr km/sa, yağış olasılığı %). */
export interface WeatherAlertDay {
  date: string;
  windKmh?: number;
  precipPct?: number;
}

/** Bir olay alanının adı kişisel veri ya da sır çağrıştırıyorsa kayda girmez. */
export const FORBIDDEN_FIELD =
  /^(e_?mail|email_?address|address|to|name|first_?name|last_?name|display_?name|phone|token|secret|password|code|otp|iban|ip|lat|lon|latitude|longitude|text|message|note)$/i;

const ajv = new Ajv2020({ strict: true, allErrors: true });
const compiled = new Map<string, ValidateFunction>();

/** Yük kayda uymuyorsa hata listesi döner; boş liste geçerli demektir. */
export function validateEventPayload(type: string, payload: unknown): string[] {
  const def = (EVENTS as Record<string, EventDefinition>)[type];
  if (!def) return [`kayıtta olmayan olay: ${type}`];
  let validate = compiled.get(type);
  if (!validate) {
    validate = ajv.compile(def.schema);
    compiled.set(type, validate);
  }
  if (validate(payload)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.keyword}`);
}
