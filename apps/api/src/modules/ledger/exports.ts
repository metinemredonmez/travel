// Defterin CSV dışa aktarımı (LED-05 AC1; 43-openapi createLedgerExport, downloadLedgerExport; 40 §12.2 `csv-export`;
// DAT-02, FIL-04, AZ-01, AZ-03, LOG-01).
// - Yalnız organizatör ve ortak organizatör bağlantı ister. Bağlantı 256 bit rastgele token taşır; kayıtta yalnız
//   SHA-256'sı var. 15 dakika geçerli ve tek kullanımlık; plan başına en çok 10 geçerli bağlantı.
// - İndirme kimliksizdir: bağlantı yetkidir. Token veritabanında tek seferde tüketilir (`ledger.consume_ledger_export`)
//   ve isteyen o anda hâlâ organizatör değilse dosya verilmez. Bilinmeyen, biçimsiz, süresi geçmiş ve tüketilmiş
//   bağlantı aynı 404'ü alır (ayırt edici bilgi yok).
// - Dosya indirme anında, isteyenin aktör bağlamıyla ve satır politikası altında üretilir (saklanmaz; nesne deposu
//   yok). İçerik: silinmemiş harcamalar ve onaylı transferler, üye başına etki ve toplam net. IBAN ve transfer notu yok.
// - Bağlantı isteme ve indirme güvenlik olayıdır (token ve içerik olaya girmez).
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { withActor } from '../../platform/actor-context.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { checkGate, gateProblem, inTrip, istanbulDate, loadTrip, type Trx } from '../trips/index.js';
import { type CsvExpense, type CsvMember, type CsvTransfer, ledgerCsv } from './csv.js';
import { type Payer, sortPayers } from './payers.js';
import { departedName } from './settlement.js';

export const EXPORT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const EXPORT_TTL_MINUTES = 15;

export const hashExportToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

@Injectable()
export class LedgerExports {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly security: SecurityEvents,
  ) {}

  /** createLedgerExport: 15 dakikalık, tek kullanımlık indirme bağlantısı. */
  async create(principal: Principal, tripId: string): Promise<{ downloadUrl: string; expiresAt: string }> {
    const token = randomBytes(32).toString('base64url');
    try {
      const out = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
        const gate = checkGate('createLedgerExport', me.role, trip.status);
        if (!gate.ok) throw gateProblem(gate);
        await trx
          .insertInto('ledger.ledger_export')
          .values({ trip_id: tripId, requested_by_member_id: me.memberId, token_hash: hashExportToken(token) })
          .execute();
        // Süre veritabanı saatinden (satır okunamaz; aynı hesap: now() + 15 dk, aynı transaction'da).
        const { rows } = await sql<{ expires_at: Date }>`SELECT now() + make_interval(mins => ${EXPORT_TTL_MINUTES}) AS expires_at`.execute(trx);
        return { memberId: me.memberId, expiresAt: (rows[0]?.expires_at ?? new Date()).toISOString() };
      });
      void this.security.emit({
        type: 'ledger.export.created',
        severity: 'info',
        decision: 'allow',
        actor: principal.kind === 'user' ? { kind: 'user', id: principal.userId } : { kind: 'guest', id: out.memberId },
        details: { tripId },
      });
      return { downloadUrl: `${this.config.appPublicOrigin}/v1/ledger-exports/${token}`, expiresAt: out.expiresAt };
    } catch (err) {
      if (violates(err, 'ledger_export_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached('ledger_exports', 'Bir plan için aynı anda en çok 10 geçerli indirme bağlantısı olabilir.'),
        );
      }
      throw err;
    }
  }

  /** downloadLedgerExport: bağlantıyı tüketir ve dosyayı üretir; her ret aynı 404. */
  async download(token: string): Promise<{ csv: string; filename: string }> {
    if (!EXPORT_TOKEN_PATTERN.test(token)) throw new ProblemException(Problems.notFound());
    const [grant] = (
      await sql<{ trip_id: string; member_id: string; user_id: string }>`
        SELECT trip_id, member_id, user_id FROM ledger.consume_ledger_export(${hashExportToken(token)})`.execute(this.db)
    ).rows;
    if (!grant) {
      void this.security.emit({ type: 'ledger.export.downloaded', severity: 'low', decision: 'deny', reasonCode: 'invalid_link' });
      throw new ProblemException(Problems.notFound());
    }
    // Bağlantıyı isteyen organizatör adına, satır politikası altında okunur. Doğrulama anı bu işlemde kullanılmaz.
    const requester: Principal = { kind: 'user', userId: grant.user_id, sessionId: 'ledger-export', authenticatedAt: new Date(0) };
    const csv = await withActor(this.db, requester, async (trx) => {
      const { trip, me } = await loadTrip(trx, requester, grant.trip_id, false);
      const gate = checkGate('createLedgerExport', me.role, trip.status);
      if (!gate.ok || me.memberId !== grant.member_id) throw new ProblemException(Problems.notFound());
      return ledgerCsv(...(await this.contents(trx, grant.trip_id)));
    });
    void this.security.emit({
      type: 'ledger.export.downloaded',
      severity: 'info',
      decision: 'allow',
      actor: { kind: 'user', id: grant.user_id },
      details: { tripId: grant.trip_id },
    });
    return { csv, filename: `defter-${istanbulDate(Date.now())}.csv` };
  }

  private async contents(trx: Trx, tripId: string): Promise<[CsvMember[], CsvExpense[], CsvTransfer[]]> {
    const expenses = await trx
      .selectFrom('ledger.expense')
      .select(['id', 'spent_on', 'description', 'category', 'amount_kurus'])
      .where('trip_id', '=', tripId)
      .where('deleted_at', 'is', null)
      .orderBy('spent_on')
      .orderBy('id')
      .execute();
    const shares = expenses.length
      ? await trx
          .selectFrom('ledger.expense_share')
          .select(['expense_id', 'member_id', 'amount_kurus'])
          .where('expense_id', 'in', expenses.map((e) => e.id))
          .execute()
      : [];
    const payers = expenses.length
      ? await trx
          .selectFrom('ledger.expense_payer')
          .select(['expense_id', 'member_id', 'amount_kurus'])
          .where('expense_id', 'in', expenses.map((e) => e.id))
          .execute()
      : [];
    const transfers = await trx
      .selectFrom('ledger.transfer')
      .select(['from_member_id', 'to_member_id', 'amount_kurus', sql<string>`(confirmed_at AT TIME ZONE 'Europe/Istanbul')::date::text`.as('confirmed_on')])
      .where('trip_id', '=', tripId)
      .where('status', '=', 'confirmed')
      .where('voided_at', 'is', null)
      .orderBy('confirmed_at')
      .orderBy('id')
      .execute();
    // Sütunlar: etkin üyeler ve defterde izi olan ayrılmış üyeler, katılım sırasıyla (kimlik UUIDv7).
    const involved = new Set<string>([
      ...payers.map((p) => p.member_id),
      ...shares.map((s) => s.member_id),
      ...transfers.flatMap((t) => [t.from_member_id, t.to_member_id]),
    ]);
    const members = (
      await trx
        .selectFrom('trips.trip_member')
        .select(['id', 'display_name', 'removed_at', 'removal_kind'])
        .where('trip_id', '=', tripId)
        .orderBy('id')
        .execute()
    )
      .filter((m) => m.removed_at === null || involved.has(m.id))
      .map((m) => ({ memberId: m.id, name: m.removed_at === null ? m.display_name : departedName(m.removal_kind) }));
    const byExpense = new Map<string, { memberId: string; amountKurus: number }[]>();
    for (const s of shares) {
      const list = byExpense.get(s.expense_id) ?? [];
      list.push({ memberId: s.member_id, amountKurus: Number(s.amount_kurus) });
      byExpense.set(s.expense_id, list);
    }
    const paidBy = new Map<string, Payer[]>();
    for (const p of payers) {
      const list = paidBy.get(p.expense_id) ?? [];
      list.push({ memberId: p.member_id, amountKurus: Number(p.amount_kurus) });
      paidBy.set(p.expense_id, list);
    }
    return [
      members,
      expenses.map((e) => ({
        spentOn: e.spent_on,
        description: e.description,
        category: e.category,
        amountKurus: Number(e.amount_kurus),
        payers: sortPayers(paidBy.get(e.id) ?? []),
        shares: byExpense.get(e.id) ?? [],
      })),
      transfers.map((t) => ({ confirmedOn: t.confirmed_on, amountKurus: Number(t.amount_kurus), fromMemberId: t.from_member_id, toMemberId: t.to_member_id })),
    ];
  }
}
