// Uygulamasız üyenin borç bağlantısı (LED-07 AC1–AC4; 43-openapi listSettlementLinks, createSettlementLink,
// revokeSettlementLink, viewSettlementLink, createSettlementLinkTransfer, actOnSettlementLinkTransfer; 41 §3.7;
// AZ-01, AZ-03, AZ-04, DAT-02, KEY-01, LOG-01, RES-01).
// - Bağlantı bir üyeye ve bir plana bağlıdır: üyenin kendi borç durumunu gösterir ve yalnız onun adına "Gönderdim",
//   "Aldım", "Almadım" ve geri alma yapar. Başka yetki vermez; oturum açmaz.
// - Token 256 bit ve adreste `#` sonrasındadır: sunucu kaydına, yönlendiren adrese ve önizleme botuna gitmez. İstemci onu
//   gövdede gönderir. Kayıtta yalnız SHA-256'sı var; api onu geri okuyamaz (0083).
// - Bağlantıyı organizatörler her üye için, diğer üyeler kendisi ve kendisine borçlu üye için açar. Platform bağlantıyı
//   kimseye göndermez.
// - Geçersizlik nedeni söylenmez: bilinmeyen, süresi geçmiş, kapatılmış bağlantı, ayrılmış üye, silinmiş plan ve kapalı
//   özellik aynı 404.
// - Yazma kuralları transfers.ts'tekilerle aynıdır; o servis üyenin kendi kimliğiyle çağrılır. Ek kural (BUS-01): bağlantıyı
//   açanın gönderdiği transfer o bağlantıdan onaylanamaz; bağlantı onun elinden de geçti, borçlu kendi borcunu kapatamaz.
import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { type Principal } from '../../platform/access.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { FeatureFlags } from '../../platform/feature-flags.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { checkGate, gateProblem, inTrip } from '../trips/index.js';
import { departedName, SETTLEMENT_NOTICE, Settlements } from './settlement.js';
import { type TransferAction, Transfers } from './transfers.js';

type LinkView = Schemas['SettlementLinkView'];
type Party = Schemas['SettlementLinkParty'];

const FLAG = 'ledger.settlement_link.enabled';
export const SETTLEMENT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const MAX_LINKS_PER_MEMBER = 5;
const MANAGERS: readonly string[] = ['organizer', 'co_organizer'];
const COLUMNS = ['id', 'member_id', 'created_by_member_id', 'created_at', 'expires_at', 'last_used_at'] as const;

export const hashSettlementToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

/** Bağlantının açtığı kapsam: tek plan, tek üye. */
interface Grant {
  linkId: string;
  tripId: string;
  memberId: string;
  createdByMemberId: string;
  expiresAt: Date;
  principal: Exclude<Principal, { kind: 'anonymous' }>;
}

interface LinkRow {
  id: string;
  member_id: string;
  created_by_member_id: string;
  created_at: Date;
  expires_at: Date;
  last_used_at: Date | null;
}

const linkView = (r: LinkRow): Schemas['SettlementLink'] => ({
  id: r.id,
  memberId: r.member_id,
  createdByMemberId: r.created_by_member_id,
  createdAt: r.created_at.toISOString(),
  expiresAt: r.expires_at.toISOString(),
  lastUsedAt: r.last_used_at?.toISOString() ?? null,
});

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

@Injectable()
export class SettlementLinks {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly flags: FeatureFlags,
    private readonly limiter: RateLimiter,
    private readonly settlements: Settlements,
    private readonly transfers: Transfers,
    private readonly security: SecurityEvents,
  ) {}

  /** listSettlementLinks: açık bağlantılar; görünürlük satır politikasında (organizatör hepsi, üye kendininki). */
  async list(principal: Principal, tripId: string): Promise<{ items: Schemas['SettlementLink'][] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listSettlementLinks', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      await this.assertEnabled();
      const rows = await trx
        .selectFrom('ledger.settlement_link')
        .select(COLUMNS)
        .where('trip_id', '=', tripId)
        .where('revoked_at', 'is', null)
        .where('expires_at', '>', sql<Date>`now()`)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();
      return { items: rows.map(linkView) };
    });
  }

  /** createSettlementLink: adres yalnız bu yanıtta. */
  async create(principal: Principal, tripId: string, memberId: string): Promise<Schemas['SettlementLinkCreated']> {
    const token = randomBytes(32).toString('base64url');
    try {
      const out = await inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
        const gate = checkGate('createSettlementLink', me.role, trip.status);
        if (!gate.ok) throw gateProblem(gate);
        await this.assertEnabled();
        const member = UUID_V7_PATTERN.test(memberId)
          ? await trx
              .selectFrom('trips.trip_member')
              .select('id')
              .where('trip_id', '=', tripId)
              .where('id', '=', memberId)
              .where('removed_at', 'is', null)
              .executeTakeFirst()
          : undefined;
        if (!member) {
          throw new ProblemException(
            Problems.validationFailed([{ pointer: '/memberId', code: 'reference_not_found', detail: 'Üye bu planda bulunamadı.' }]),
          );
        }
        // AC1: organizatörler herkes için; üye kendisi ve kendisine borçlu olan için.
        const allowed = MANAGERS.includes(me.role) || memberId === me.memberId || (await this.settlements.owes(trx, tripId, memberId, me.memberId));
        if (!allowed) throw new ProblemException(Problems.forbidden());
        const id = uuidv7();
        await trx
          .insertInto('ledger.settlement_link')
          .values({ id, trip_id: tripId, member_id: memberId, created_by_member_id: me.memberId, token_hash: hashSettlementToken(token) })
          .execute();
        const row = await trx.selectFrom('ledger.settlement_link').select(COLUMNS).where('id', '=', id).executeTakeFirstOrThrow();
        return { row, me: me.memberId };
      });
      this.event('created', principal, out.me, { tripId, linkId: out.row.id, memberId });
      return { ...linkView(out.row), url: `${this.config.appPublicOrigin}/borc#${token}` };
    } catch (err) {
      if (violates(err, 'settlement_link_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached('settlement_links', `Bir üye için aynı anda en çok ${MAX_LINKS_PER_MEMBER} açık bağlantı olabilir. Kullanılmayanı kapat.`),
        );
      }
      throw err;
    }
  }

  /** revokeSettlementLink: göremediği ya da kapanmış bağlantı aynı 404. Özellik kapalıyken de kapatılabilir. */
  async revoke(principal: Principal, tripId: string, linkId: string): Promise<void> {
    const me = await inTrip(this.db, principal, tripId, false, async (trx, loaded) => {
      const gate = checkGate('revokeSettlementLink', loaded.me.role, loaded.trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (!UUID_V7_PATTERN.test(linkId)) throw new ProblemException(Problems.notFound());
      const done = await trx
        .updateTable('ledger.settlement_link')
        .set({ revoked_at: sql<Date>`now()`, revoked_by_member_id: loaded.me.memberId })
        .where('id', '=', linkId)
        .where('trip_id', '=', tripId)
        .where('revoked_at', 'is', null)
        .where('expires_at', '>', sql<Date>`now()`)
        .executeTakeFirst();
      if (done.numUpdatedRows !== 1n) throw new ProblemException(Problems.notFound());
      return loaded.me.memberId;
    });
    this.event('revoked', principal, me, { tripId, linkId });
  }

  /** viewSettlementLink: yalnız bağlantının üyesine ait bilgi (AC2). */
  async view(token: string): Promise<LinkView> {
    const grant = await this.grant(token);
    return inTrip(this.db, grant.principal, grant.tripId, false, async (trx, { trip, me }) => {
      if (me.memberId !== grant.memberId) throw new ProblemException(Problems.notFound());
      const { balances, suggestions } = await this.settlements.compute(trx, grant.tripId);
      const members = await trx
        .selectFrom('trips.trip_member')
        .select(['id', 'display_name', 'removed_at', 'removal_kind'])
        .where('trip_id', '=', grant.tripId)
        .execute();
      const names = new Map(members.map((m) => [m.id, m.removed_at === null ? m.display_name : departedName(m.removal_kind)]));
      const name = (id: string): string => names.get(id) ?? departedName(null);
      const party = (id: string, amountKurus: number): Party => ({ memberId: id, displayName: name(id), amountKurus });
      const transfers = await trx
        .selectFrom('ledger.transfer')
        .select(['id', 'from_member_id', 'to_member_id', 'amount_kurus', 'status', 'note', 'updated_at', 'version'])
        .where('trip_id', '=', grant.tripId)
        .where('status', '<>', 'cancelled')
        .where('voided_at', 'is', null)
        .where((eb) => eb.or([eb('from_member_id', '=', me.memberId), eb('to_member_id', '=', me.memberId)]))
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();
      return {
        tripTitle: trip.title,
        memberName: name(me.memberId),
        currency: 'TRY',
        netKurus: balances.find((b) => b.memberId === me.memberId)?.netKurus ?? 0,
        toSend: suggestions.filter((s) => s.fromMemberId === me.memberId).map((s) => party(s.toMemberId, s.amountKurus)),
        toReceive: suggestions.filter((s) => s.toMemberId === me.memberId).map((s) => party(s.fromMemberId, s.amountKurus)),
        transfers: transfers.map((x) => {
          const sent = x.from_member_id === me.memberId;
          return {
            id: x.id,
            direction: sent ? ('sent' as const) : ('received' as const),
            otherMemberId: sent ? x.to_member_id : x.from_member_id,
            otherName: name(sent ? x.to_member_id : x.from_member_id),
            amountKurus: Number(x.amount_kurus),
            status: x.status as 'marked_sent' | 'confirmed' | 'disputed',
            note: x.note,
            updatedAt: x.updated_at.toISOString(),
            version: x.version,
            confirmBlocked: !sent && x.from_member_id === grant.createdByMemberId,
          };
        }),
        canAct: checkGate('createTransfer', me.role, trip.status).ok,
        expiresAt: grant.expiresAt.toISOString(),
        notice: SETTLEMENT_NOTICE,
      };
    });
  }

  /** createSettlementLinkTransfer ("Gönderdim"): gönderen bağlantının üyesi. */
  async send(input: Schemas['SettlementLinkTransferInput'], key: string): Promise<{ result: Schemas['Transfer']; replayed: boolean; tripId: string }> {
    const grant = await this.grant(input.token);
    const body = { toMemberId: input.toMemberId, amountKurus: input.amountKurus, ...(input.note === undefined ? {} : { note: input.note }) };
    const out = await this.transfers.create(grant.principal, grant.tripId, body, key);
    this.used(grant, 'send', out.result.id);
    return { ...out, tripId: grant.tripId };
  }

  /** actOnSettlementLinkTransfer: taraf, geçiş ve sürüm kuralları transfers.ts'te. */
  async act(transferId: string, input: Schemas['SettlementLinkActionInput'], key: string): Promise<{ result: Schemas['Transfer']; replayed: boolean; tripId: string }> {
    const grant = await this.grant(input.token);
    const action: TransferAction = input.action;
    if (action === 'confirm') await this.assertNotCreatorsTransfer(grant, transferId);
    const body = { version: input.version, ...(input.note === undefined ? {} : { note: input.note }) };
    const out = await this.transfers.act(grant.principal, grant.tripId, transferId, action, body, key);
    this.used(grant, action, transferId);
    return { ...out, tripId: grant.tripId };
  }

  /** Gönderen değişmez (yalnız birleşmede; o zaman açan üye ayrılmıştır ve bağlantı çalışmaz). */
  private async assertNotCreatorsTransfer(grant: Grant, transferId: string): Promise<void> {
    if (!UUID_V7_PATTERN.test(transferId)) throw new ProblemException(Problems.notFound());
    const own = await inTrip(this.db, grant.principal, grant.tripId, false, (trx) =>
      trx
        .selectFrom('ledger.transfer')
        .select('id')
        .where('id', '=', transferId)
        .where('trip_id', '=', grant.tripId)
        .where('from_member_id', '=', grant.createdByMemberId)
        .executeTakeFirst(),
    );
    if (own === undefined) return;
    void this.security.emit({
      type: 'ledger.settlement_link.used',
      severity: 'medium',
      decision: 'deny',
      reasonCode: 'creator_is_sender',
      actor: this.actor(grant.principal, grant.memberId),
      details: { tripId: grant.tripId, linkId: grant.linkId, action: 'confirm', transferId },
    });
    throw new ProblemException(Problems.forbidden());
  }

  private async assertEnabled(): Promise<void> {
    if (!(await this.flags.enabled(FLAG))) throw new ProblemException(Problems.notFound());
  }

  /** Token → plan ve üye. Her ret aynı 404; token başına ayrı sayaç (tek bağlantıya yöneltilen istek). */
  private async grant(token: string): Promise<Grant> {
    if (!SETTLEMENT_TOKEN_PATTERN.test(token)) return this.denied();
    const hash = hashSettlementToken(token);
    await this.limiter.enforce('settlement-link-token', hash.toString('base64url'), { kind: 'anonymous' });
    await this.assertEnabled();
    const { rows } = await sql<{ link_id: string; trip_id: string; member_id: string; user_id: string | null; created_by_member_id: string; expires_at: Date }>`
      SELECT link_id, trip_id, member_id, user_id, created_by_member_id, expires_at FROM ledger.use_settlement_link(${hash})`.execute(this.db);
    const row = rows[0];
    if (!row) return this.denied();
    // Doğrulama anı bu kapsamda kullanılmaz; oturum kimliği yoktur (yalnız defter servislerine verilir).
    const principal: Grant['principal'] =
      row.user_id === null
        ? { kind: 'guest', tripId: row.trip_id, memberId: row.member_id, sessionId: 'settlement-link' }
        : { kind: 'user', userId: row.user_id, sessionId: 'settlement-link', authenticatedAt: new Date(0) };
    return { linkId: row.link_id, tripId: row.trip_id, memberId: row.member_id, createdByMemberId: row.created_by_member_id, expiresAt: row.expires_at, principal };
  }

  private denied(): never {
    void this.security.emit({ type: 'ledger.settlement_link.used', severity: 'low', decision: 'deny', reasonCode: 'invalid_link' });
    throw new ProblemException(Problems.notFound());
  }

  private used(grant: Grant, action: string, transferId: string): void {
    void this.security.emit({
      type: 'ledger.settlement_link.used',
      severity: 'info',
      decision: 'allow',
      actor: this.actor(grant.principal, grant.memberId),
      details: { tripId: grant.tripId, linkId: grant.linkId, action, transferId },
    });
  }

  private event(kind: 'created' | 'revoked', principal: Principal, memberId: string, details: Record<string, string>): void {
    void this.security.emit({ type: `ledger.settlement_link.${kind}`, severity: 'info', decision: 'allow', actor: this.actor(principal, memberId), details });
  }

  private actor(principal: Principal, memberId: string): { kind: 'user' | 'guest'; id: string } {
    return principal.kind === 'user' ? { kind: 'user', id: principal.userId } : { kind: 'guest', id: memberId };
  }
}
