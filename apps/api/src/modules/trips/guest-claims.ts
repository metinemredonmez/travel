// Misafir üyeliğini hesaba bağlama (ACC-04 AC1–AC2; 43-api §3 Akış 4): operationId claimGuestMembership.
//
// Kullanıcı oturumu ve aynı tarayıcıdaki misafir oturumu birlikte gerekir. Bağlanacak üyelik misafir çerezinden okunur;
// gövdedeki `memberId` yalnız onaydır: misafir çerezi yoksa ya da başka üyeye aitse 422 (AZ-04). Tek transaction'da
// (BUS-02): üye satırı `trips.claim_guest_member` ile koşullu bağlanır (rol `member`), misafir üyenin bütün oturumları
// kapanır, kullanıcı oturumu yenilenir (SES-02, SES-04) ve denetim kaydı yazılır. Oylar, harcamalar ve öğeler üye
// kimliğine bağlı olduğundan korunur. Hesap planda zaten üyeyse 409 `already-member`; kullanıcı `allowMerge: true` ile
// onaylarsa misafir kaydı hesabın mevcut üyeliğine birleşir (GRP-14; `trips.merge_guest_into_account`): rol korunur,
// misafirin oturumları kapanır, kullanıcı oturumu yenilenir.
//
// Idempotency kapsamı kullanıcıdır. Saklanan gövdede CSRF değeri yoktur; tekrar, o anki kullanıcı oturumuna yeni
// CSRF token'ı bağlar ve misafir çerezini yine siler. Yenilenen oturum çerezi yanıtla birlikte kaybolduysa eski oturum
// iptal edildiği için tekrar 401 alır; üyelik bağlı kalır, kişi yeniden giriş yapar (Varsayım; 43-api ACC-04 notu).
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import type { Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { DATABASE } from '../../platform/tokens.js';
import { GuestSessions, type IssuedSession, Sessions } from '../identity/index.js';

type ClaimResult = Schemas['GuestClaimResult'];
type StoredClaim = Omit<ClaimResult, 'csrfToken'>;

const CLAIM_ROUTE = '/v1/me/guest-memberships/claim';

interface ClaimRow {
  outcome: 'linked' | 'already_member' | 'already_claimed' | 'account_inactive' | 'unavailable';
  trip_id: string | null;
  member_id: string | null;
  member_role: string | null;
}

export interface ClaimOutcome {
  result: ClaimResult;
  replayed: boolean;
}

function invalid(pointer: string, code: string, detail: string): ProblemException {
  const error: FieldError = { pointer, code, detail };
  return new ProblemException(Problems.validationFailed([error]));
}

@Injectable()
export class GuestClaims {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly idempotency: Idempotency,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly sessions: Sessions,
    private readonly guests: GuestSessions,
  ) {}

  async claim(
    principal: Principal,
    input: Schemas['GuestClaimInput'],
    idempotencyKey: string,
    req: Request,
    res: Response,
  ): Promise<ClaimOutcome> {
    // Kimlik kapısı (x-identity: kullanıcı) bunu zaten zorunlu kılar; tür daraltması için tekrar bakılır.
    if (principal.kind !== 'user') throw new ProblemException(Problems.unauthenticated());
    const user = principal;
    // Misafir çerezi kullanıcı oturumunun gölgesinde de okunur. Tekrarda çerez artık olmayabilir; sonuç yalnız ilk
    // çalıştırmada kullanılır.
    const guest = await this.sessions.resolveGuest(req);
    let issued: IssuedSession | null = null;

    const out = await this.idempotency.run(
      {
        actorKind: 'user',
        actorId: user.userId,
        key: idempotencyKey,
        method: 'POST',
        routeTemplate: CLAIM_ROUTE,
        pathParams: {},
        body: input,
        // Denetim D-01 (AZ-01): tekrarda hesap plana artık üye değilse saklı yanıt dönmez.
        onReplay: async (trx, stored) => {
          const body = stored.body as StoredClaim;
          await setActorContext(trx, user);
          const active = await trx
            .selectFrom('trips.trip_member')
            .select('id')
            .where('trip_id', '=', body.tripId)
            .where('user_id', '=', user.userId)
            .where('removed_at', 'is', null)
            .executeTakeFirst();
          if (!active) throw invalid('/memberId', 'invariant', 'Bu misafir üyeliği artık etkin değil.');
        },
      },
      async (trx) => {
        if (guest.kind !== 'guest' || guest.memberId !== input.memberId) {
          throw invalid('/memberId', 'invariant', 'Bu tarayıcıda bu misafir üyeliğine bağlı bir oturum yok.');
        }
        await setActorContext(trx, user);
        const { rows } = await sql<ClaimRow>`
          SELECT outcome, trip_id, member_id, member_role FROM trips.claim_guest_member(${guest.memberId}::uuid)`.execute(trx);
        const row = rows[0];
        if (!row || row.outcome === 'unavailable') {
          throw invalid('/memberId', 'invariant', 'Bu misafir üyeliği artık etkin değil.');
        }
        if (row.outcome === 'account_inactive') throw new ProblemException(Problems.accountPendingDeletion());
        if (row.outcome === 'already_claimed') throw new ProblemException(Problems.guestAlreadyClaimed());
        if (row.outcome === 'already_member') {
          if (input.allowMerge !== true) throw new ProblemException(Problems.alreadyMember());
          return this.merge(trx, user, guest.memberId, (fresh) => {
            issued = fresh;
          });
        }
        const tripId = row.trip_id as string;
        const memberId = row.member_id as string;
        // SES-04: misafir kaydı artık hesabın; misafir oturumları (bu ve diğer cihazlar) kapanır.
        await this.guests.revokeAllForMember(memberId, 'rotated', trx);
        // SES-02: yetki değişti, kullanıcı oturum kimliği yenilenir; eski oturum aynı transaction'da kapanır.
        issued = await this.sessions.issue(trx, user.userId, user.sessionId);
        await this.audit.record(trx, {
          actor: { kind: 'user', id: user.userId, roles: ['member'] },
          action: 'trips.member.claim',
          object: { type: 'trip_member', id: memberId },
          tripId,
          outcome: 'success',
          before: { role: 'guest', account: false },
          after: { role: 'member', account: true },
        });
        const body: StoredClaim = {
          outcome: 'linked',
          tripId,
          memberId,
          role: 'member',
          mergedFromMemberId: null,
          session: {
            type: 'user',
            idleExpiresAt: issued.idleExpiresAt.toISOString(),
            absoluteExpiresAt: issued.absoluteExpiresAt.toISOString(),
            authenticatedAt: issued.createdAt.toISOString(),
          },
        };
        return { status: 200, body, resourceType: 'trip_member', resourceId: memberId };
      },
    );

    const stored = out.body as StoredClaim;
    const fresh = issued as IssuedSession | null;
    const csrfToken = fresh !== null ? this.sessions.writeCookies(res, fresh) : this.sessions.writeCsrf(res, user.sessionId);
    this.guests.clearSessionCookie(res);
    if (!out.replayed) {
      void this.security.emit({
        type: stored.outcome === 'merged' ? 'guest.merged' : 'guest.upgraded',
        severity: 'info',
        decision: 'allow',
        actor: { kind: 'user', id: user.userId },
        details: { tripId: stored.tripId, memberId: stored.memberId },
      });
    }
    return { result: { ...stored, csrfToken }, replayed: out.replayed };
  }

  /** ACC-04 AC2 + GRP-14: hesap planda zaten üye; misafir kaydı o üyeliğe birleşir (aynı transaction). */
  private async merge(
    trx: Parameters<Parameters<Idempotency['run']>[1]>[0],
    user: Extract<Principal, { kind: 'user' }>,
    guestMemberId: string,
    onIssued: (s: IssuedSession) => void,
  ): Promise<{ status: number; body: StoredClaim; resourceType: string; resourceId: string }> {
    const { rows } = await sql<{ outcome: string; request_id: string | null; trip_id: string | null; target_member_id: string | null; target_role: string | null }>`
      SELECT outcome, request_id, trip_id, target_member_id, target_role FROM trips.merge_guest_into_account(${guestMemberId}::uuid)`.execute(trx);
    const out = rows[0];
    if (out?.outcome === 'account_inactive') throw new ProblemException(Problems.accountPendingDeletion());
    if (out?.outcome === 'unavailable') throw invalid('/memberId', 'invariant', 'Bu misafir üyeliği artık etkin değil.');
    if (out?.outcome === 'already_claimed') throw new ProblemException(Problems.guestAlreadyClaimed());
    if (out?.outcome !== 'merged' || !out.trip_id || !out.target_member_id || !out.target_role) {
      throw new Error(`hesaba birleştirme yapılamadı: ${out?.outcome}`);
    }
    // SES-04: misafir kaydı kapandı; bütün cihazlarındaki misafir oturumları kapanır.
    await this.guests.revokeAllForMember(guestMemberId, 'member_removed', trx);
    const fresh = await this.sessions.issue(trx, user.userId, user.sessionId);
    onIssued(fresh);
    const role = out.target_role as 'organizer' | 'co_organizer' | 'member';
    await this.audit.record(trx, {
      actor: { kind: 'user', id: user.userId, roles: [role] },
      action: 'trips.member.merge',
      object: { type: 'trip_member', id: guestMemberId },
      tripId: out.trip_id,
      outcome: 'success',
      before: { sourceMemberId: guestMemberId },
      after: { targetMemberId: out.target_member_id, method: 'guest_claim', requestId: out.request_id },
    });
    const body: StoredClaim = {
      outcome: 'merged',
      tripId: out.trip_id,
      memberId: out.target_member_id,
      role,
      mergedFromMemberId: guestMemberId,
      session: {
        type: 'user',
        idleExpiresAt: fresh.idleExpiresAt.toISOString(),
        absoluteExpiresAt: fresh.absoluteExpiresAt.toISOString(),
        authenticatedAt: fresh.createdAt.toISOString(),
      },
    };
    return { status: 200, body, resourceType: 'trip_member', resourceId: out.target_member_id };
  }
}
