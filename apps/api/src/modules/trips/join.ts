// Davete katılım (GRP-03; GRP-02 AC4–AC6): operationId joinInvite.
//
// Sıra: token biçimi → token sayacı → davet (geçersizse tek tip 404) → IP + plan sayacı → oturum çakışması →
// alan kuralları → idempotency → tek transaction'da katılım. Token, kullanım sayacı, üye satırı, aydınlatma kaydı
// ve misafir oturumu aynı transaction'dadır (BUS-02); sayaç ve üye satırı yalnız `trips.join_trip` fonksiyonuyla
// yazılır (0016). Kayıtlı kullanıcı üye olur; oturumsuz kişi görünen adla misafir olur ve yalnız bu plana bağlı
// misafir oturumu alır (AC2–AC3). Aynı tarayıcıdan tekrar katılım yeni üye açmaz (AC4).
//
// Idempotency kapsamı davettir (41 §9.1; aktör `invite`, kimlik davet kimliği). Parmak izi aktörü de içerir: aynı
// anahtarla başka bir aktör yanıtı alamaz. Oturum çerezi saklanmaz: misafir yanıtının tekrarı aynı üyeye YENİ bir
// misafir oturumu açar (üye başına en çok 3; en eskisi kapanır). Saklanan gövdede CSRF değeri yoktur.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import { type ActorRef, ANONYMOUS, actorOf, type Principal } from '../../platform/access.js';
import { setActorContext } from '../../platform/actor-context.js';
import { AuditRecorder } from '../../platform/audit.js';
import { CaptchaGate } from '../../platform/captcha.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { Outbox } from '../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { normalizeIp } from '../../platform/request-context.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { uuidv7 } from '../../platform/uuidv7.js';
import { AccountNames, GuestSessions, normalizeEmail } from '../identity/index.js';
import { hashInviteToken, INVITE_TOKEN_PATTERN } from './invite-token.js';
import { normalizeText, type TextRule } from './text.js';

type JoinResult = Schemas['JoinResult'];
type JoinRole = JoinResult['role'];

const JOIN_ROUTE = '/v1/invites/{token}/join';
/** Hesabın görünen adı yoksa ve gövdede ad da yoksa (kayıtlı kullanıcı). */
export const DEFAULT_MEMBER_NAME = 'Katılımcı';
export const DISPLAY_NAME: TextRule = { pointer: '/displayName', label: 'Görünen ad', min: 2, max: 40, multiline: false };

interface JoinRow {
  outcome: 'joined' | 'already_member' | 'full' | 'unavailable';
  trip_id: string | null;
  member_id: string | null;
  member_role: JoinRole | null;
}

export interface JoinOutcome {
  result: JoinResult;
  replayed: boolean;
}

@Injectable()
export class TripJoins {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly idempotency: Idempotency,
    private readonly limiter: RateLimiter,
    private readonly captcha: CaptchaGate,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
    private readonly names: AccountNames,
    private readonly guests: GuestSessions,
    private readonly outbox: Outbox,
  ) {}

  async join(
    principal: Principal,
    token: string,
    input: Schemas['JoinInput'],
    idempotencyKey: string,
    req: Request,
    res: Response,
  ): Promise<JoinOutcome> {
    const actor = actorOf(principal);
    // NET-02/03: istemcinin X-Forwarded-For'u kullanılmaz; güvenilir vekil zinciri tanımlanana kadar soket ucu.
    const ip = normalizeIp(req.socket.remoteAddress) ?? 'unknown';
    if (!INVITE_TOKEN_PATTERN.test(token)) return this.denied(actor, 'format');
    const hash = hashInviteToken(token);
    // Token boyutu: tek linke yöneltilen deneme (başlıklar yazılmaz; linkin kaç kez denendiği sızmasın).
    await this.limiter.enforce('invite-join-token', hash.toString('base64url'), actor);
    const { rows } = await sql<{ invite_id: string; trip_id: string }>`
      SELECT invite_id, trip_id FROM trips.invite_preview(${hash})`.execute(this.db);
    const invite = rows[0];
    if (!invite) return this.denied(actor, 'unavailable');
    // AC5: IP ve plan başına saatte 10 deneme. Aşımda CAPTCHA istenir: geçerli `captchaToken` geçirir (AUT-02; ortak
    // NAT'taki meşru katılımcı), sağlayıcı kapalıysa pencere sonuna dek ret.
    await this.limiter.enforce('invite-join-trip', `${ip}:${invite.trip_id}`, actor, res, {
      run: (action) => this.captcha.check(req, input.captchaToken, action),
    });

    if (principal.kind === 'guest') {
      // AC4: aynı tarayıcı aynı plana döndüğünde mevcut üyelik; yeni üye, yeni oturum ve sayaç tüketimi yok.
      if (principal.tripId === invite.trip_id) {
        return {
          replayed: false,
          result: { tripId: invite.trip_id, memberId: principal.memberId, role: 'guest', sessionType: 'guest', alreadyMember: true, csrfToken: null },
        };
      }
      if (input.replaceGuestSession !== true) throw new ProblemException(Problems.guestSessionConflict());
    }

    const fields = this.fields(principal, input);
    const asUser = principal.kind === 'user' ? principal : null;
    const displayName = asUser
      ? ((await this.names.displayName(asUser.userId)) ?? fields.displayName ?? DEFAULT_MEMBER_NAME)
      : (fields.displayName as string);
    const replacedSessionId = principal.kind === 'guest' ? principal.sessionId : null;
    let issued: Awaited<ReturnType<GuestSessions['issue']>> | null = null;

    const out = await this.idempotency.run(
      {
        actorKind: 'invite',
        actorId: invite.invite_id,
        key: idempotencyKey,
        method: 'POST',
        routeTemplate: JOIN_ROUTE,
        pathParams: { inviteId: invite.invite_id },
        // CAPTCHA token'ı parmak izine girmez: aynı katılımın tekrarı yeni token'la da aynı istektir.
        body: { actor: actor.kind === 'anonymous' ? 'anonymous' : `${actor.kind}:${actor.id}`, input: { ...input, captchaToken: undefined } },
        // Denetim D-01 (AZ-01): hesapla katılımın tekrarında üyelik artık etkin değilse saklı yanıt dönmez. Misafir
        // tekrarı aşağıda yeni oturum açılırken aynı kuralla denetlenir.
        onReplay: async (trx, stored) => {
          const body = stored.body as JoinResult;
          if (body.sessionType !== 'user' || asUser === null) return;
          await setActorContext(trx, asUser);
          const active = await trx
            .selectFrom('trips.trip_member')
            .select('id')
            .where('id', '=', body.memberId)
            .where('trip_id', '=', body.tripId)
            .where('user_id', '=', asUser.userId)
            .where('removed_at', 'is', null)
            .executeTakeFirst();
          if (!active) this.denied(actor, 'unavailable');
        },
      },
      async (trx) => {
        // Misafir ve oturumsuz kişi misafir olur; değiştirilen misafir oturumu yeni üyelik değildir.
        await setActorContext(trx, asUser ?? ANONYMOUS);
        const { rows: joined } = await sql<JoinRow>`
          SELECT outcome, trip_id, member_id, member_role
            FROM trips.join_trip(${hash}, ${uuidv7()}::uuid, ${displayName}, ${asUser ? null : fields.email})`.execute(trx);
        const row = joined[0];
        if (!row || row.outcome === 'unavailable' || row.trip_id === null) {
          throw new ProblemException(Problems.inviteUnavailable());
        }
        if (row.outcome === 'full') {
          throw new ProblemException(
            Problems.resourceLimitReached('trip_members', 'Plan dolu; katılmak için organizatörden yer açmasını isteyin.'),
          );
        }
        const memberId = row.member_id as string;
        const role = row.member_role as JoinRole;
        const alreadyMember = row.outcome === 'already_member';
        if (!alreadyMember) {
          if (!asUser) {
            // AC1: katılım ekranında gösterilen aydınlatma metni misafir üye için kaydedilir (KVKK m.10).
            await trx
              .insertInto('identity.consent_record')
              .values({
                subject_type: 'guest_member',
                subject_id: memberId,
                purpose: 'privacy_notice',
                action: 'shown',
                document_code: 'aydinlatma',
                document_version: this.config.privacyNoticeVersion,
                channel: 'web',
                iys_status: null,
                iys_synced_at: null,
              })
              .execute();
          }
          // NOT-01: organizatörlere "plana katıldı" bildirimi (dağıtımda alıcılar hesaplanır; katılan hariç).
          await this.outbox.add(trx, 'member.joined', memberId, { tripId: row.trip_id, memberId });
          await this.audit.record(trx, {
            actor: asUser ? { kind: 'user', id: asUser.userId, roles: [role] } : { kind: 'guest', id: memberId, roles: [role] },
            action: 'trips.member.join',
            object: { type: 'trip_member', id: memberId },
            tripId: row.trip_id,
            outcome: 'success',
          });
        }
        if (!asUser) {
          if (replacedSessionId !== null) await this.guests.revoke(replacedSessionId, 'rotated', trx);
          issued = await this.guests.issue(trx, row.trip_id, memberId);
        }
        const body: JoinResult = {
          tripId: row.trip_id,
          memberId,
          role,
          sessionType: asUser ? 'user' : 'guest',
          alreadyMember,
          csrfToken: null,
        };
        return { status: 201, body, resourceType: 'trip_member', resourceId: memberId };
      },
    );

    const stored = out.body as JoinResult;
    if (out.replayed && stored.sessionType === 'guest') {
      // Tekrar: yanıt kaybolmuş olabilir; aynı üyeye yeni oturum. Üyelik artık etkin değilse tek tip 404.
      try {
        issued = await this.db.transaction().execute(async (trx) => {
          if (replacedSessionId !== null) await this.guests.revoke(replacedSessionId, 'rotated', trx);
          return this.guests.issue(trx, stored.tripId, stored.memberId);
        });
      } catch (err) {
        if (violates(err, 'session_guest_member_ck')) return this.denied(actor, 'unavailable');
        throw err;
      }
    }
    const result: JoinResult = { ...stored, csrfToken: null };
    if (issued !== null) result.csrfToken = this.guests.writeCookies(res, issued);
    if (!out.replayed && !stored.alreadyMember) {
      void this.security.emit({
        type: 'invite.joined',
        severity: 'info',
        decision: 'allow',
        actor: stored.sessionType === 'guest' ? { kind: 'guest', id: stored.memberId } : actor,
        details: { tripId: stored.tripId, memberId: stored.memberId },
      });
    }
    return { result, replayed: out.replayed };
  }

  /**
   * Misafir: görünen ad zorunlu (AC1), e-posta isteğe bağlı. Herkes için aydınlatma sürümü güncel olmalı: eski
   * sürüm gösterilmişse katılım reddedilir ve istemci güncel metni yeniden gösterir. Kullanıcının adı profilden.
   */
  private fields(principal: Principal, input: Schemas['JoinInput']): { displayName: string | null; email: string | null } {
    const errors: FieldError[] = [];
    const name = normalizeText(input.displayName, DISPLAY_NAME);
    if (!name.ok) errors.push(name.error);
    else if (name.value === null && principal.kind !== 'user') {
      errors.push({ pointer: '/displayName', code: 'required', detail: 'Görünen ad gerekli.' });
    }
    let email: string | null = null;
    if (input.email !== undefined && principal.kind !== 'user') {
      email = normalizeEmail(input.email) ?? null;
      if (email === null) errors.push({ pointer: '/email', code: 'format', detail: 'E-posta adresi geçersiz.' });
    }
    if (input.privacyNoticeVersion !== this.config.privacyNoticeVersion) {
      errors.push({
        pointer: '/privacyNoticeVersion',
        code: 'invariant',
        detail: 'Aydınlatma metninin güncel sürümü gösterilmedi; sayfayı yenileyip metni yeniden okuyun.',
      });
    }
    if (errors.length > 0) throw new ProblemException(Problems.validationFailed(errors));
    return { displayName: name.ok ? name.value : null, email };
  }

  /** Tek yanıt (GRP-02 AC6). Olay neden ayrımını yalnız sabit kodla tutar; token ve hash yazılmaz (LOG-02). */
  private denied(actor: ActorRef, reason: 'format' | 'unavailable'): never {
    void this.security.emit({ type: 'invite.join.denied', severity: 'medium', decision: 'deny', reasonCode: reason, actor });
    throw new ProblemException(Problems.inviteUnavailable());
  }
}

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}
