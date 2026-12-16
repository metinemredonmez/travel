// IBAN paylaşımı (LED-04 AC1–AC5; 43-openapi getPayoutInfo, putPayoutInfo, deletePayoutInfo, getMemberPayoutInfo;
// 41 §3.7 `ledger.payout_info`, §13; KEY-02, AZ-04, LOG-01, LOG-02, AUT-05).
// - Yalnız kayıtlı kullanıcı kendi IBAN'ını ekler, değiştirir ve siler. TR IBAN biçimi şemada, mod-97 kontrol basamağı
//   burada denetlenir. Kaydetme son 10 dakikada kodla giriş ister (401 `reauth-required`).
// - IBAN zarf şifrelemeyle saklanır (satır başına veri anahtarı, AES-256-GCM; KEK `PAYOUT_KEK`ten HKDF ile, amaçla
//   ayrılmış). İlişkili veri kullanıcı kimliğidir: şifreli metin başka satıra kopyalansa açılmaz. Sahibine bile tam
//   IBAN geri okunmaz; yalnız maskeli (TR** … son 4).
// - Tam IBAN yalnız alacaklıya borcu olan plan üyesine döner: hesaplaşma önerisinde ondan alacaklıya transfer ya da
//   açık ("Gönderdim", "Almadım") transfer varsa. Aksi, IBAN yoksa ya da alacaklı kayıtlı değilse aynı 404 (AZ-04).
//   Her deneme güvenlik olayıdır (IBAN olaya ve loga girmez; LOG-02). Yanıt saklanmaz. Ödeme başlatan derin
//   bağlantı yok; yalnız kopyalama (AC4).
// - `ledger.payout_info.enabled` bayrağı kapalıyken dört uç da 404 döner ve hesaplaşmada `payoutInfoAvailable` false
//   (S-04 hukuk görüşü kapanana kadar).
// - IBAN LLM'e ve analitiğe gitmez: hiçbir olay yükünde yok (AC5).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { type Principal, requireRecentAuth } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { EnvelopeKey } from '../../platform/envelope.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { checkGate, gateProblem, inTrip } from '../trips/index.js';
import { Settlements } from './settlement.js';

const FLAG = 'ledger.payout_info.enabled';
const KEK_KEY_ID = 'app-hkdf';
const PURPOSE = 'ledger.payout_info.iban';
const IBAN_PATTERN = /^TR[0-9]{2}[0-9]{5}0[0-9A-Z]{16}$/;

/** ISO 13616 mod-97: ilk dört karakter sona alınır, harfler sayıya çevrilir, kalan 1 olmalı. */
export function ibanChecksumOk(iban: string): boolean {
  if (!IBAN_PATTERN.test(iban)) return false;
  const rearranged = `${iban.slice(4)}${iban.slice(0, 4)}`;
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/** 4'lü gruplar: `TR33 0006 1005 1978 6457 8413 26`. */
export function formatIban(iban: string): string {
  return (iban.match(/.{1,4}/g) ?? []).join(' ');
}

/** Yalnız ülke kodu ve son 4 hane görünür: `TR** **** **** **** **** **13 26`. */
export function maskIban(last4: string): string {
  return formatIban(`TR${'*'.repeat(20)}${last4}`);
}

const aad = (userId: string): string => `ledger.payout_info|${userId}`;

@Injectable()
export class Payouts {
  private readonly key: EnvelopeKey;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) config: ApiConfig,
    private readonly flags: FeatureFlags,
    private readonly security: SecurityEvents,
    private readonly settlements: Settlements,
  ) {
    this.key = new EnvelopeKey(config.payoutKeys.kek, PURPOSE, config.payoutKeys.kekVersion);
  }

  /** getPayoutInfo: kendi IBAN'ı, yalnız maskeli. */
  async mine(principal: Principal): Promise<Schemas['PayoutInfo']> {
    const userId = await this.enabledUser(principal);
    const row = await withActor(this.db, principal, (trx) =>
      trx.selectFrom('ledger.payout_info').select(['iban_last4', 'updated_at']).where('user_id', '=', userId).executeTakeFirst(),
    );
    if (!row) throw new ProblemException(Problems.notFound());
    return { ibanMasked: maskIban(row.iban_last4), last4: row.iban_last4, updatedAt: row.updated_at.toISOString() };
  }

  /** putPayoutInfo: son 10 dakikada giriş; mod-97; şifreli kayıt (varsa yerine). */
  async save(principal: Principal, input: Schemas['PayoutInfoInput']): Promise<Schemas['PayoutInfo']> {
    const userId = await this.enabledUser(principal);
    requireRecentAuth(principal);
    if (!ibanChecksumOk(input.iban)) {
      throw new ProblemException(
        Problems.validationFailed([{ pointer: '/iban', code: 'invariant', detail: 'IBAN kontrol basamağı geçersiz; numarayı kontrol edin.' }]),
      );
    }
    const sealed = this.key.seal(Buffer.from(input.iban, 'ascii'), aad(userId));
    const last4 = input.iban.slice(-4);
    const row = await withActor(this.db, principal, (trx) =>
      trx
        .insertInto('ledger.payout_info')
        .values({
          user_id: userId,
          iban_ciphertext: sealed.ciphertext,
          wrapped_dek: sealed.wrappedDek,
          kek_key_id: KEK_KEY_ID,
          key_version: sealed.keyVersion,
          iban_last4: last4,
        })
        .onConflict((oc) =>
          oc.column('user_id').doUpdateSet({
            iban_ciphertext: sealed.ciphertext,
            wrapped_dek: sealed.wrappedDek,
            kek_key_id: KEK_KEY_ID,
            key_version: sealed.keyVersion,
            iban_last4: last4,
            version: sql<number>`ledger.payout_info.version + 1`,
          }),
        )
        .returning(['iban_last4', 'updated_at'])
        .executeTakeFirstOrThrow(),
    );
    void this.security.emit({ type: 'ledger.payout_info.saved', severity: 'info', decision: 'allow', actor: { kind: 'user', id: userId } });
    return { ibanMasked: maskIban(row.iban_last4), last4: row.iban_last4, updatedAt: row.updated_at.toISOString() };
  }

  /** deletePayoutInfo: kesin silme; tüm planlarda anında görünmez (AC3). Kayıt yoksa da 204. */
  async remove(principal: Principal): Promise<void> {
    const userId = await this.enabledUser(principal);
    await withActor(this.db, principal, (trx) => trx.deleteFrom('ledger.payout_info').where('user_id', '=', userId).execute());
    void this.security.emit({ type: 'ledger.payout_info.deleted', severity: 'info', decision: 'allow', actor: { kind: 'user', id: userId } });
  }

  /** getMemberPayoutInfo: alacaklının tam IBAN'ı, yalnız ona borcu olan üyeye. */
  async ofMember(principal: Principal, tripId: string, memberId: string): Promise<Schemas['MemberPayoutInfo']> {
    if (!(await this.flags.enabled(FLAG))) throw new ProblemException(Problems.notFound());
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getMemberPayoutInfo', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const actor = principal.kind === 'user' ? { kind: 'user' as const, id: principal.userId } : { kind: 'guest' as const, id: me.memberId };
      const deny = (reasonCode: string): ProblemException => {
        void this.security.emit({ type: 'ledger.payout_info.viewed', severity: 'low', decision: 'deny', reasonCode, actor, details: { tripId, memberId } });
        return new ProblemException(Problems.notFound());
      };
      if (!UUID_V7_PATTERN.test(memberId) || memberId === me.memberId) throw deny('not_creditor');
      const row = await trx
        .selectFrom('trips.trip_member as m')
        .innerJoin('ledger.payout_info as p', 'p.user_id', 'm.user_id')
        .select(['m.user_id', 'p.iban_ciphertext', 'p.wrapped_dek', 'p.key_version'])
        .where('m.trip_id', '=', tripId)
        .where('m.id', '=', memberId)
        .where('m.removed_at', 'is', null)
        .executeTakeFirst();
      if (!row?.user_id) throw deny('no_payout_info');
      if (!(await this.settlements.owes(trx, tripId, me.memberId, memberId))) throw deny('not_debtor');
      const iban = this.key
        .open({ ciphertext: row.iban_ciphertext, wrappedDek: row.wrapped_dek, keyVersion: row.key_version }, aad(row.user_id))
        .toString('ascii');
      void this.security.emit({ type: 'ledger.payout_info.viewed', severity: 'info', decision: 'allow', actor, details: { tripId, memberId } });
      return { memberId, iban, ibanFormatted: formatIban(iban) };
    });
  }

  /** Bayrak açık ve kayıtlı kullanıcı; misafir ve kimliksiz 401, bayrak kapalıysa 404. */
  private async enabledUser(principal: Principal): Promise<string> {
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    if (!(await this.flags.enabled(FLAG))) throw new ProblemException(Problems.notFound());
    return principal.userId;
  }
}
