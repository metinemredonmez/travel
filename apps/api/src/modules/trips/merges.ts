// Misafir birleştirme (GRP-14; PRD §6.5; 41 §10.4; 43-openapi proposeMemberMerge, acceptMemberMerge;
// AZ-01, AZ-04, AUT-03, BUS-01, BUS-02, SES-02, SES-04).
//
// Aynı kişi plana iki cihazdan iki kez katıldığında iki yol vardır:
// - `organizer_proposal`: organizatör ya da ortak organizatör önerir (48 saat); veri taşınmaz. Birleştirme ancak
//   önerinin kaynak ya da hedef üyesi kendi oturumuyla onaylayınca yapılır. Öneren onaylayamaz: organizatör bir
//   misafiri kendine tek başına birleştiremez (31 J-15).
// - `self_email`: kaynak misafir, `guest_merge` amaçlı e-posta koduyla kendisi birleştirir. Kod bu transaction'da
//   tüketilir; adres hedefin doğrulanmış misafir adresi ya da hedef hesabın adresiyle eşleşmezse aynı 400 `otp-invalid`.
// Birleştirmenin kendisi veritabanında tek fonksiyonda (`trips.apply_member_merge`). Kaynağın bütün misafir oturumları
// aynı transaction'da kapanır. Onaylayan cihaz kaynak ya da hedef misafirse bu cihaza hedefe bağlı yeni misafir oturumu
// açılır (kimlik yenilenir, SES-02); hedef kayıtlı üyeyse misafir çerezi silinir ve kişi hesabıyla girer. Diğer cihaz
// cihaz bağlama koduyla bağlanır (DeviceLinking).
// Sıra: plan ve üyelik (404) → rol ve nesne koşulu (403) → plan durumu ve öneri durumu (409) → sürüm (409) → alan
// kuralları (422) → yazma. Süresi dolan ya da üyesi ayrılan öneri onay denemesinde kapanır; bu yazma kalıcıdır.
// `Idempotency-Key` isteğe bağlıdır ve yok sayılır: tekrar, durum kuralıyla 409 alır (Varsayım; 43-api GRP-14 notu).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Response } from 'express';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Database, Db } from '../../platform/database.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN } from '../../platform/uuidv7.js';
import { GuestMergeCodes, GuestSessions, type IssuedSession, type MergeCodeOutcome } from '../identity/index.js';
import { checkGate } from './policy.js';
import { auditActor, gateProblem, inTrip, type Me, type TripActor, type Trx } from './scope.js';

type MergeRequest = Schemas['MergeRequest'];
type MergeAcceptResult = Schemas['MergeAcceptResult'];
type MergeInput = Schemas['MergeInput'];
type RequestRow = Database['trips.member_merge_request'];

export type ProposeOutcome = { status: 202; body: MergeRequest } | { status: 200; body: MergeAcceptResult };

interface Applied {
  request: RequestRow;
  /** Bu cihaz kaynak misafirdi ve hedef kayıtlı üye: misafir çerezi silinir, kişi hesabıyla girer. */
  clearGuest: boolean;
  session: IssuedSession | null;
}

type Done<T> = { ok: true; value: T } | { ok: false; error: ProblemException; code?: Exclude<MergeCodeOutcome, { kind: 'ok' }> };

const MANAGERS: readonly string[] = ['organizer', 'co_organizer'];

function invariant(pointer: string, detail: string): ProblemException {
  const error: FieldError = { pointer, code: 'invariant', detail };
  return new ProblemException(Problems.validationFailed([error]));
}

function notFound(): ProblemException {
  return new ProblemException(Problems.notFound());
}

@Injectable()
export class MemberMerges {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly guests: GuestSessions,
    private readonly codes: GuestMergeCodes,
    private readonly audit: AuditRecorder,
    private readonly outbox: Outbox,
  ) {}

  async propose(principal: Principal, tripId: string, input: MergeInput, res: Response): Promise<ProposeOutcome> {
    if (input.method === 'organizer_proposal') return { status: 202, body: await this.proposal(principal, tripId, input) };
    const done = await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }): Promise<Done<Applied>> => {
      const gate = checkGate('proposeMemberMerge', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      // Nesne koşulu: yalnız kaynak misafirin kendi oturumu (x-trip-roles-condition).
      if (principal.kind !== 'guest') throw new ProblemException(Problems.forbidden());
      const target = await this.member(trx, tripId, input.targetMemberId);
      if (target.id === me.memberId) throw invariant('/targetMemberId', 'Bir kaydı kendisiyle birleştiremezsin.');
      const code = await this.codes.consume(trx, input.challengeId, input.code, me.memberId);
      if (code.kind !== 'ok') return { ok: false, error: new ProblemException(Problems.otpInvalid()), code };
      const { rows } = await sql<{ outcome: string; request_id: string | null }>`
        SELECT outcome, request_id FROM trips.merge_self_email(${target.id}::uuid, ${input.challengeId}::uuid)`.execute(trx);
      const out = rows[0];
      // Adres hedefle eşleşmedi: kod tüketilmiş kalır, yanıt yanlış kodla aynı (ayırt edilmez).
      if (out?.outcome === 'email_mismatch' || out?.outcome === 'code_invalid') {
        return { ok: false, error: new ProblemException(Problems.otpInvalid()) };
      }
      if (out?.outcome !== 'merged' || out.request_id === null) throw new Error(`birleştirme yapılamadı: ${out?.outcome}`);
      // Kaynak üyelik kapandı: bu transaction'da artık satırı göremez (RLS); görünüm fonksiyonun yazdığı değerlerden kurulur.
      const at = await this.now(trx);
      const request: RequestRow = {
        id: out.request_id,
        trip_id: tripId,
        source_member_id: me.memberId,
        target_member_id: target.id,
        method: 'self_email',
        proposed_by_member_id: me.memberId,
        status: 'accepted',
        accepted_by_member_id: me.memberId,
        email_verified_at: at,
        decided_at: at,
        expires_at: at,
        applied_at: at,
        created_at: at,
        version: 1,
      };
      return { ok: true, value: await this.applied(trx, principal, me, tripId, request, target.role) };
    });
    if (!done.ok) {
      if (done.code) this.codes.reportFailure(done.code, (principal as TripActor & { kind: 'guest' }).memberId);
      throw done.error;
    }
    return { status: 200, body: this.result(done.value, res) };
  }

  async accept(principal: Principal, tripId: string, requestId: string, version: number, res: Response): Promise<MergeAcceptResult> {
    const done = await inTrip(this.db, principal, tripId, true, async (trx, { trip, me }): Promise<Done<Applied>> => {
      const gate = checkGate('acceptMemberMerge', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const request = await this.request(trx, tripId, requestId);
      // Yalnız birleşen kişi onaylar; öneren (hedef olsa da) onaylayamaz.
      if (![request.source_member_id, request.target_member_id].includes(me.memberId) || me.memberId === request.proposed_by_member_id) {
        throw new ProblemException(Problems.forbidden());
      }
      if (request.status !== 'pending') throw new ProblemException(Problems.invalidState('Bu birleştirme önerisi artık açık değil.'));
      // Hedefin rolü birleştirmeden önce okunur: kaynak onaylarsa üyeliği kapanır ve plan satırlarını artık göremez.
      const targetRole = await this.roleOf(trx, tripId, request.target_member_id);
      const { rows } = await sql<{ outcome: string }>`
        SELECT outcome FROM trips.accept_member_merge(${request.id}::uuid, ${version}::int)`.execute(trx);
      const outcome = rows[0]?.outcome;
      if (outcome === 'expired' || outcome === 'cancelled') {
        // Kapanış kalıcı: transaction geri alınmadan 409 döner.
        const detail =
          outcome === 'expired'
            ? 'Birleştirme önerisinin süresi doldu; organizatörden yeni öneri iste.'
            : 'Birleştirilecek üyelerden biri plandan ayrıldı; öneri kapandı.';
        return { ok: false, error: new ProblemException(Problems.invalidState(detail)) };
      }
      if (outcome === 'version_conflict') throw new ProblemException(Problems.versionConflict(request.version, this.view(request)));
      if (outcome === 'not_pending') throw new ProblemException(Problems.invalidState('Bu birleştirme önerisi artık açık değil.'));
      if (outcome === 'forbidden') throw new ProblemException(Problems.forbidden());
      if (outcome !== 'accepted' || targetRole === null) throw notFound();
      const at = await this.now(trx);
      const accepted: RequestRow = {
        ...request,
        status: 'accepted',
        accepted_by_member_id: me.memberId,
        decided_at: at,
        applied_at: at,
        version: request.version + 1,
      };
      return { ok: true, value: await this.applied(trx, principal, me, tripId, accepted, targetRole) };
    });
    if (!done.ok) throw done.error;
    return this.result(done.value, res);
  }

  private async proposal(principal: Principal, tripId: string, input: Extract<MergeInput, { method: 'organizer_proposal' }>): Promise<MergeRequest> {
    return inTrip(this.db, principal, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('proposeMemberMerge', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const source = await this.member(trx, tripId, input.sourceMemberId);
      const target = await this.member(trx, tripId, input.targetMemberId);
      if (!MANAGERS.includes(me.role)) throw new ProblemException(Problems.forbidden());
      const errors: FieldError[] = [];
      if (source.id === target.id) errors.push({ pointer: '/targetMemberId', code: 'invariant', detail: 'Kaynak ve hedef aynı üye olamaz.' });
      if (source.role !== 'guest') {
        errors.push({ pointer: '/sourceMemberId', code: 'invariant', detail: 'Yalnız misafir kaydı başka bir kayda birleştirilebilir.' });
      }
      if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
      const { rows } = await sql<{ outcome: string; request_id: string | null }>`
        SELECT outcome, request_id FROM trips.propose_member_merge(${source.id}::uuid, ${target.id}::uuid)`.execute(trx);
      const out = rows[0];
      if (out?.outcome === 'pending_exists') {
        throw new ProblemException(Problems.invalidState('Bu kayıt için bekleyen bir birleştirme önerisi var.'));
      }
      if (out?.outcome !== 'created' || out.request_id === null) throw new Error(`öneri oluşturulamadı: ${out?.outcome}`);
      await this.audit.record(trx, {
        actor: auditActor(principal as TripActor, me.role),
        action: 'trips.member.merge_propose',
        object: { type: 'member_merge_request', id: out.request_id },
        tripId,
        outcome: 'success',
        after: { sourceMemberId: source.id, targetMemberId: target.id },
      });
      // NOT-01: onay yalnız bu iki kayıttan gelebilir; ikisine de bildirim gider (öneren hariç).
      await this.outbox.add(trx, 'member.merge_requested', tripId, { tripId, requestId: out.request_id });
      return this.view(await this.request(trx, tripId, out.request_id));
    });
  }

  /** Birleştirme yapıldı: kaynak oturumlar kapanır; onaylayan cihaz misafirse hedefe bağlı yeni oturum. */
  private async applied(trx: Trx, principal: Principal, me: Me, tripId: string, request: RequestRow, targetRole: string): Promise<Applied> {
    const target = { id: request.target_member_id, role: targetRole };
    // SES-04: kaynak kaydın bütün cihazları çıkar (bu cihaz dahil).
    await this.guests.revokeAllForMember(request.source_member_id, 'member_removed', trx);
    let session: IssuedSession | null = null;
    if (principal.kind === 'guest' && target.role === 'guest') {
      // Hedef bu cihazdaysa oturum kimliği yenilenir; kaynak cihazdaysa bu cihaz hedefe bağlanır.
      if (me.memberId === target.id) await this.guests.revoke(principal.sessionId, 'rotated', trx);
      session = await this.guests.issue(trx, tripId, target.id);
    }
    await this.audit.record(trx, {
      actor: auditActor(principal as TripActor, me.role),
      action: 'trips.member.merge',
      object: { type: 'trip_member', id: request.source_member_id },
      tripId,
      outcome: 'success',
      before: { sourceMemberId: request.source_member_id, proposedByMemberId: request.proposed_by_member_id },
      after: {
        targetMemberId: request.target_member_id,
        acceptedByMemberId: request.accepted_by_member_id,
        method: request.method,
        requestId: request.id,
      },
    });
    return { request, clearGuest: principal.kind === 'guest' && target.role !== 'guest', session };
  }

  private result(applied: Applied, res: Response): MergeAcceptResult {
    let csrfToken: string | null = null;
    if (applied.session !== null) csrfToken = this.guests.writeCookies(res, applied.session);
    else if (applied.clearGuest) this.guests.clearCookies(res);
    return {
      mergeRequest: this.view(applied.request),
      targetMemberId: applied.request.target_member_id,
      session:
        applied.session === null
          ? null
          : {
              type: 'guest',
              idleExpiresAt: applied.session.idleExpiresAt.toISOString(),
              absoluteExpiresAt: applied.session.absoluteExpiresAt.toISOString(),
              authenticatedAt: applied.session.createdAt.toISOString(),
            },
      csrfToken,
    };
  }

  /** Transaction zamanı: veritabanı fonksiyonlarının `now()` değeriyle aynı. */
  private async now(trx: Trx): Promise<Date> {
    const { rows } = await sql<{ at: Date }>`SELECT now() AS at`.execute(trx);
    const at = rows[0]?.at;
    if (!at) throw new Error('zaman okunamadı');
    return at;
  }

  /** Üyenin rolü (ayrılmış olsa da); bulunmazsa null. */
  private async roleOf(trx: Trx, tripId: string, memberId: string): Promise<string | null> {
    const row = await trx
      .selectFrom('trips.trip_member')
      .select('role')
      .where('id', '=', memberId)
      .where('trip_id', '=', tripId)
      .executeTakeFirst();
    return row?.role ?? null;
  }

  /** Bu planın etkin üyesi; bilinmeyen, bozuk ya da başka planın kimliği aynı 404 (AZ-04). */
  private async member(trx: Trx, tripId: string, memberId: string): Promise<{ id: string; role: string }> {
    if (!UUID_V7_PATTERN.test(memberId)) throw notFound();
    const row = await trx
      .selectFrom('trips.trip_member')
      .select(['id', 'role'])
      .where('id', '=', memberId)
      .where('trip_id', '=', tripId)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  private async request(trx: Trx, tripId: string, requestId: string): Promise<RequestRow> {
    if (!UUID_V7_PATTERN.test(requestId)) throw notFound();
    const row = await trx
      .selectFrom('trips.member_merge_request')
      .selectAll()
      .where('id', '=', requestId)
      .where('trip_id', '=', tripId)
      // Hesaba bağlarken yapılan birleştirme (claim) bu uçların nesnesi değildir.
      .where('method', '!=', 'guest_claim')
      .executeTakeFirst();
    if (!row) throw notFound();
    return row;
  }

  private view(row: RequestRow): MergeRequest {
    return {
      id: row.id,
      tripId: row.trip_id,
      sourceMemberId: row.source_member_id,
      targetMemberId: row.target_member_id,
      method: row.method === 'self_email' ? 'self_email' : 'organizer_proposal',
      status: row.status,
      requestedByMemberId: row.proposed_by_member_id,
      acceptedByMemberId: row.accepted_by_member_id,
      createdAt: row.created_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      decidedAt: row.decided_at === null ? null : row.decided_at.toISOString(),
      version: row.version,
    };
  }
}
