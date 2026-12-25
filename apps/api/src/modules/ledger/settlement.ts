// Borç durumu ve hesaplaşma önerisi (LED-02 AC1–AC3; 43-openapi getSettlement; 41 §3.7 `v_member_net`, §4.5).
// - Net durum = ödediği − payına düşen + onaylı gönderdiği − onaylı aldığı (41 §3.7 `v_member_net`); yalnız silinmemiş
//   harcamalar ve geçersizleştirilmemiş onaylı transferler (LED-03 AC1: onaylanan transfer borç durumundan düşer).
//   Σ net = 0 değişmezi §4.4 kısıtının ve transferin iki uçlu olmasının sonucudur ve burada yeniden denetlenir:
//   sağlanmazsa yanıt üretilmez (hata).
// - Satırlar: planın etkin üyeleri (net 0 da olsa) ve defterde izi olan, plandan ayrılmış üyeler. Ayrılan üye
//   "Ayrılan üye", hesabını silen üye "Silinmiş üye" adıyla görünür (PRD GRP-14 AC3, ACC-05 AC2); borç hesabı bozulmaz.
// - Öneri settle.ts'te (açgözlü eşleştirme, en çok N−1 transfer, kuruş hassasiyeti); yalnız kalan borç için. Açık
//   (`marked_sent`, `disputed`) transfer öneriyi değiştirmez. Saklanmaz; her okumada hesaplanır.
// - `transfers`: iptal edilmemiş ve geçersizleştirilmemiş transferler, yeni önce.
// - `payoutInfoAvailable` (LED-04): yalnız isteyenin borçlu olduğu öneride ve alacaklı IBAN paylaştıysa; IBAN
//   bayrağı kapalıyken false. `owes` aynı kuralla IBAN ucunun erişim koşulunu verir.
// - Dil (AC3, İL-03): "Borç durumu", "Hesaplaşma"; "bakiye", "cüzdan", "öde" yok. Platform para tutmaz ve aktarmaz.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { DATABASE } from '../../platform/tokens.js';
import { checkGate, gateProblem, inTrip, type Trx } from '../trips/index.js';
import { type Suggestion, suggestTransfers } from './settle.js';
import { transferView } from './transfers.js';

type Settlement = Schemas['Settlement'];

export const SETTLEMENT_NOTICE = 'Transfer kendi bankanız üzerinden yapılır; platform para tutmaz ve aktarmaz.';
export const LEFT_MEMBER_NAME = 'Ayrılan üye';
/** Hesabını silen üye (ACC-05 AC2, PRD §6.5): harcama ve transferler bu adla kalır. */
export const DELETED_MEMBER_NAME = 'Silinmiş üye';

/** Plandan çıkmış üyenin defterdeki adı: ayrılan ya da hesabını silen. */
export function departedName(removalKind: string | null): string {
  return removalKind === 'account_deleted' ? DELETED_MEMBER_NAME : LEFT_MEMBER_NAME;
}

interface BalanceRow {
  member_id: string;
  display_name: string;
  removed: boolean;
  removal_kind: string | null;
  paid: string;
  owed: string;
  sent: string;
  received: string;
}

@Injectable()
export class Settlements {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly flags: FeatureFlags,
  ) {}

  /** getSettlement: her durumda okunur; misafir dahil her etkin üye. */
  async get(principal: Principal, tripId: string): Promise<Settlement> {
    const payoutEnabled = await this.flags.enabled('ledger.payout_info.enabled');
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getSettlement', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const { balances, suggestions } = await this.compute(trx, tripId);
      const transfers = await trx
        .selectFrom('ledger.transfer')
        .select(['id', 'from_member_id', 'to_member_id', 'amount_kurus', 'status', 'note', 'created_at', 'updated_at', 'version'])
        .where('trip_id', '=', tripId)
        .where('status', '<>', 'cancelled')
        .where('voided_at', 'is', null)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();
      // IBAN (LED-04): yalnız isteyen borçluysa ve alacaklı IBAN paylaştıysa; bayrak kapalıyken hep false.
      const mine = suggestions.filter((x) => x.fromMemberId === me.memberId).map((x) => x.toMemberId);
      const withPayout = payoutEnabled ? await this.membersWithPayout(trx, tripId, mine) : new Set<string>();
      return {
        currency: 'TRY',
        balances,
        suggestedTransfers: suggestions.map((x) => ({
          ...x,
          payoutInfoAvailable: x.fromMemberId === me.memberId && withPayout.has(x.toMemberId),
        })),
        transfers: transfers.map(transferView),
        computedAt: new Date().toISOString(),
        notice: SETTLEMENT_NOTICE,
      };
    });
  }

  /**
   * `from`, `to`ya borçlu mu (LED-04 AC2): hesaplaşma önerisinde `from → to` transferi ya da `from`dan `to`ya açık
   * ("Gönderdim", "Almadım") transfer varsa. Aynı transaction'da, aktör bağlamıyla okunur.
   */
  async owes(trx: Trx, tripId: string, from: string, to: string): Promise<boolean> {
    const open = await trx
      .selectFrom('ledger.transfer')
      .select('id')
      .where('trip_id', '=', tripId)
      .where('from_member_id', '=', from)
      .where('to_member_id', '=', to)
      .where('status', 'in', ['marked_sent', 'disputed'])
      .executeTakeFirst();
    if (open) return true;
    const { suggestions } = await this.compute(trx, tripId);
    return suggestions.some((x) => x.fromMemberId === from && x.toMemberId === to);
  }

  private async membersWithPayout(trx: Trx, tripId: string, memberIds: string[]): Promise<Set<string>> {
    if (memberIds.length === 0) return new Set();
    const rows = await trx
      .selectFrom('trips.trip_member as m')
      .innerJoin('ledger.payout_info as p', 'p.user_id', 'm.user_id')
      .select('m.id')
      .where('m.trip_id', '=', tripId)
      .where('m.removed_at', 'is', null)
      .where('m.id', 'in', memberIds)
      .execute();
    return new Set(rows.map((r) => r.id));
  }

  /** Borç durumu ve öneri; borç bağlantısı (LED-07) aynı hesabı kullanır. */
  async compute(trx: Trx, tripId: string): Promise<{ balances: Settlement['balances']; suggestions: Suggestion[] }> {
      const { rows } = await sql<BalanceRow>`
        WITH paid AS (
          SELECT p.member_id, sum(p.amount_kurus) AS kurus
            FROM ledger.expense_payer p JOIN ledger.expense e ON e.id = p.expense_id
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL
           GROUP BY 1),
        owed AS (
          SELECT s.member_id, sum(s.amount_kurus) AS kurus
            FROM ledger.expense_share s JOIN ledger.expense e ON e.id = s.expense_id
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL
           GROUP BY 1),
        sent AS (
          SELECT x.from_member_id AS member_id, sum(x.amount_kurus) AS kurus
            FROM ledger.transfer x
           WHERE x.trip_id = ${tripId} AND x.status = 'confirmed' AND x.voided_at IS NULL
           GROUP BY 1),
        received AS (
          SELECT x.to_member_id AS member_id, sum(x.amount_kurus) AS kurus
            FROM ledger.transfer x
           WHERE x.trip_id = ${tripId} AND x.status = 'confirmed' AND x.voided_at IS NULL
           GROUP BY 1)
        SELECT m.id AS member_id, m.display_name, m.removed_at IS NOT NULL AS removed, m.removal_kind,
               coalesce(paid.kurus, 0)::text AS paid, coalesce(owed.kurus, 0)::text AS owed,
               coalesce(sent.kurus, 0)::text AS sent, coalesce(received.kurus, 0)::text AS received
          FROM trips.trip_member m
          LEFT JOIN paid ON paid.member_id = m.id
          LEFT JOIN owed ON owed.member_id = m.id
          LEFT JOIN sent ON sent.member_id = m.id
          LEFT JOIN received ON received.member_id = m.id
         WHERE m.trip_id = ${tripId}
           AND (m.removed_at IS NULL OR coalesce(paid.kurus, 0) <> 0 OR coalesce(owed.kurus, 0) <> 0
                OR coalesce(sent.kurus, 0) <> 0 OR coalesce(received.kurus, 0) <> 0
                OR EXISTS (SELECT 1 FROM ledger.transfer o
                            WHERE o.trip_id = ${tripId} AND o.status IN ('marked_sent', 'disputed')
                              AND (o.from_member_id = m.id OR o.to_member_id = m.id)))`.execute(trx);
      const balances = rows
        .map((r) => {
          const paidKurus = Number(r.paid);
          const owedKurus = Number(r.owed);
          const sentKurus = Number(r.sent);
          const receivedKurus = Number(r.received);
          return {
            memberId: r.member_id,
            displayName: r.removed ? departedName(r.removal_kind) : r.display_name,
            paidKurus,
            owedKurus,
            sentKurus,
            receivedKurus,
            netKurus: paidKurus - owedKurus + sentKurus - receivedKurus,
          };
        })
        // Alacaklılar önce, sonra borçlular; eşitlikte üye kimliği (deterministik).
        .sort((a, b) => b.netKurus - a.netKurus || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
      return { balances, suggestions: suggestTransfers(balances) };
  }
}
