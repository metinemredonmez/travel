// Cihaz bağlama kodu (GRP-14; PRD §6.5; 41 §3.2 `identity.device_link_code`; 43-openapi createDeviceLinkCode,
// linkDeviceWithCode; AUT-02, AUT-03, BUS-02, SES-02, SES-04).
// - Kod 8 karakter, karışan harfleri olmayan alfabe (40 bit), CSPRNG. Sunucuda HMAC(pepper, plan ‖ kod) saklanır; ham kod
//   yalnız üretim yanıtında bir kez döner. 10 dakika geçerli; üyenin tek açık kodu olur (yenisi öncekileri iptal eder).
// - Yalnız misafir üyeye ve onun geçerli misafir oturumundan üretilir (tetikleyici de denetler). Kayıtlı üye diğer
//   cihazında hesabıyla giriş yapar: plana bağlı misafir oturumu kayıtlı üyeliğe verilmez (Varsayım; 43-api GRP-14 notu).
// - Tüketim: açık kod kilitlenir; kodu üreten oturum hâlâ geçerli olmalı. Yeni misafir oturumu açılır ve kod koşullu
//   güncellemeyle bir kez tüketilir; eşzamanlı ikinci tüketim kilidi bekler, sonra kodu açık bulamaz.
import { Inject, Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { ApiConfig } from '../../platform/config.js';
import type { Database, Db } from '../../platform/database.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { deviceLinkCodeHmac, newDeviceLinkCode, PEPPER_VERSION } from './credentials.js';
import { GuestSessions } from './guest-sessions.js';
import type { IssuedSession } from './sessions.js';

const VALID_MINUTES = 10;

export interface OpenDeviceLink {
  id: string;
  memberId: string;
}

@Injectable()
export class DeviceLinks {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly guests: GuestSessions,
  ) {}

  /** Üyenin açık kodlarını iptal eder ve yeni kod üretir (çağıranın transaction'ında). */
  async create(
    trx: Transaction<Database>,
    tripId: string,
    memberId: string,
    sessionId: string,
  ): Promise<{ code: string; createdAt: Date; expiresAt: Date }> {
    await trx
      .updateTable('identity.device_link_code')
      .set({ revoked_at: sql<Date>`now()` })
      .where('member_id', '=', memberId)
      .where('consumed_at', 'is', null)
      .where('revoked_at', 'is', null)
      .execute();
    const code = newDeviceLinkCode();
    const row = await trx
      .insertInto('identity.device_link_code')
      .values({
        trip_id: tripId,
        member_id: memberId,
        code_hmac: deviceLinkCodeHmac(this.config.identityPepper, tripId, code),
        pepper_version: PEPPER_VERSION,
        created_by_session_id: sessionId,
        expires_at: sql<Date>`now() + make_interval(mins => ${VALID_MINUTES})`,
      })
      .returning(['created_at', 'expires_at'])
      .executeTakeFirstOrThrow();
    return { code, createdAt: row.created_at, expiresAt: row.expires_at };
  }

  /** Açık, süresi dolmamış kodu kilitler; kodu üreten oturum artık geçerli değilse kod yok sayılır (SES-04). */
  async findOpen(trx: Transaction<Database>, tripId: string, code: string): Promise<OpenDeviceLink | null> {
    const row = await trx
      .selectFrom('identity.device_link_code as d')
      .innerJoin('identity.session as s', 's.id', 'd.created_by_session_id')
      .select(['d.id', 'd.member_id', 'd.pepper_version'])
      .where('d.trip_id', '=', tripId)
      .where('d.code_hmac', '=', deviceLinkCodeHmac(this.config.identityPepper, tripId, code))
      .where('d.consumed_at', 'is', null)
      .where('d.revoked_at', 'is', null)
      .where('d.expires_at', '>', sql<Date>`now()`)
      .where('s.kind', '=', 'guest')
      .whereRef('s.guest_member_id', '=', 'd.member_id')
      .where('s.revoked_at', 'is', null)
      .where('s.idle_expires_at', '>', sql<Date>`now()`)
      .where('s.absolute_expires_at', '>', sql<Date>`now()`)
      .forUpdate('d')
      .executeTakeFirst();
    if (!row || row.pepper_version !== PEPPER_VERSION) return null;
    return { id: row.id, memberId: row.member_id };
  }

  /** Bu cihaza üyeye bağlı yeni misafir oturumu açar ve kodu tüketir (aynı transaction). */
  async complete(trx: Transaction<Database>, link: OpenDeviceLink, tripId: string): Promise<IssuedSession> {
    const session = await this.guests.issue(trx, tripId, link.memberId);
    const done = await trx
      .updateTable('identity.device_link_code')
      .set({ consumed_at: sql<Date>`now()`, consumed_session_id: session.id })
      .where('id', '=', link.id)
      .where('consumed_at', 'is', null)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    // Satır kilitliyken başka tüketim olamaz; olursa transaction geri alınmalı.
    if (done.numUpdatedRows !== 1n) throw new Error('bağlama kodu tüketilemedi');
    return session;
  }

  /** Kaba kuvvet sınırı aşıldı: plandaki bütün açık kodlar iptal (AUT-02). Döner: iptal edilen kod sayısı. */
  async revokeOpenInTrip(tripId: string): Promise<number> {
    const out = await this.db
      .updateTable('identity.device_link_code')
      .set({ revoked_at: sql<Date>`now()` })
      .where('trip_id', '=', tripId)
      .where('consumed_at', 'is', null)
      .where('revoked_at', 'is', null)
      .executeTakeFirst();
    return Number(out.numUpdatedRows);
  }
}
