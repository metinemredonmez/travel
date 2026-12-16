// Borç durumu ve hesaplaşma önerisi (LED-02 AC1–AC3; 43-openapi getSettlement; 41 §3.7 `v_member_net`, §4.5).
// - Net durum = ödediği − payına düşen; yalnız silinmemiş harcamalar. Σ net = 0 değişmezi §4.4 kısıtının sonucudur ve
//   burada yeniden denetlenir: sağlanmazsa yanıt üretilmez (hata).
// - Satırlar: planın etkin üyeleri (net 0 da olsa) ve ödediği ya da payı olan, plandan ayrılmış üyeler. Ayrılan üye
//   "Ayrılan üye" adıyla görünür (PRD GRP-14 AC3); borç hesabı bozulmaz.
// - Öneri settle.ts'te (açgözlü eşleştirme, en çok N−1 transfer, kuruş hassasiyeti). Saklanmaz; her okumada hesaplanır.
// - İşaretlenmiş transferler (LED-03) ve IBAN paylaşımı (LED-04) sonraki dilimlerde: `transfers` boş,
//   `payoutInfoAvailable` false.
// - Dil (AC3, İL-03): "Borç durumu", "Hesaplaşma"; "bakiye", "cüzdan", "öde" yok. Platform para tutmaz ve aktarmaz.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import type { Db } from '../../platform/database.js';
import { DATABASE } from '../../platform/tokens.js';
import { checkGate, gateProblem, inTrip } from '../trips/index.js';
import { suggestTransfers } from './settle.js';

type Settlement = Schemas['Settlement'];

export const SETTLEMENT_NOTICE = 'Transfer kendi bankanız üzerinden yapılır; platform para tutmaz ve aktarmaz.';
export const LEFT_MEMBER_NAME = 'Ayrılan üye';

interface BalanceRow {
  member_id: string;
  display_name: string;
  removed: boolean;
  paid: string;
  owed: string;
}

@Injectable()
export class Settlements {
  constructor(@Inject(DATABASE) private readonly db: Db) {}

  /** getSettlement: her durumda okunur; misafir dahil her etkin üye. */
  async get(principal: Principal, tripId: string): Promise<Settlement> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('getSettlement', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const { rows } = await sql<BalanceRow>`
        WITH paid AS (
          SELECT e.payer_member_id AS member_id, sum(e.amount_kurus) AS kurus
            FROM ledger.expense e
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL
           GROUP BY 1),
        owed AS (
          SELECT s.member_id, sum(s.amount_kurus) AS kurus
            FROM ledger.expense_share s JOIN ledger.expense e ON e.id = s.expense_id
           WHERE e.trip_id = ${tripId} AND e.deleted_at IS NULL
           GROUP BY 1)
        SELECT m.id AS member_id, m.display_name, m.removed_at IS NOT NULL AS removed,
               coalesce(paid.kurus, 0)::text AS paid, coalesce(owed.kurus, 0)::text AS owed
          FROM trips.trip_member m
          LEFT JOIN paid ON paid.member_id = m.id
          LEFT JOIN owed ON owed.member_id = m.id
         WHERE m.trip_id = ${tripId}
           AND (m.removed_at IS NULL OR coalesce(paid.kurus, 0) <> 0 OR coalesce(owed.kurus, 0) <> 0)`.execute(trx);
      const balances = rows
        .map((r) => {
          const paidKurus = Number(r.paid);
          const owedKurus = Number(r.owed);
          return {
            memberId: r.member_id,
            displayName: r.removed ? LEFT_MEMBER_NAME : r.display_name,
            paidKurus,
            owedKurus,
            netKurus: paidKurus - owedKurus,
          };
        })
        // Alacaklılar önce, sonra borçlular; eşitlikte üye kimliği (deterministik).
        .sort((a, b) => b.netKurus - a.netKurus || (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
      const suggestions = suggestTransfers(balances);
      return {
        currency: 'TRY',
        balances,
        suggestedTransfers: suggestions.map((s) => ({ ...s, payoutInfoAvailable: false })),
        transfers: [],
        computedAt: new Date().toISOString(),
        notice: SETTLEMENT_NOTICE,
      };
    });
  }
}
