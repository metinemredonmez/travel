// Davet linki: üretme, listeleme, iptal, önizleme (GRP-02 AC1–AC6; PRD §6.2–6.3; 43-openapi createInvite,
// listInvites, revokeInvite, previewInvite; 40 §6.2; AUT-03, AZ-02, AZ-04, RES-01, LOG-01, LOG-02).
// - Token 256 bit; düz metni yalnız üretme yanıtında bir kez döner. Veritabanında SHA-256'sı durur; idempotency
//   kaydında yanıt zarf şifrelidir (41 §9.2). api token hash'ini okuyamaz (sütun yetkisi).
// - Üretme, listeleme ve iptal yalnız organizatör ve ortak organizatör (403); üye olmayan ve olmayan plan 404.
//   Satır politikası aynı rolleri ikinci bariyer olarak ister (0015).
// - İlk davet planı taslaktan planlamaya geçirir (PRD §6.3); geçiş kaydı aynı transaction'da.
// - Önizleme hiçbir durumu değiştirmez (botlar linki "tüketemez"). Geçersiz, iptal edilmiş, süresi ya da kullanım
//   sınırı dolmuş, hiç olmamış token ve kapanmış plan aynı 404 `invite-unavailable` yanıtını alır; tek sorgu
//   (`trips.invite_preview`). Üye adı ve sayısı dönmez.
// - Loglarda ve olaylarda token yok: istek logu rota şablonunu yazar (`/v1/invites/{token}`), güvenlik olayı
//   yalnız sabit kod taşır.
import { Inject, Injectable } from '@nestjs/common';
import type { Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { type ActorRef, actorOf, type Principal } from '../../platform/access.js';
import { setActorContext, withActor } from '../../platform/actor-context.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { Idempotency } from '../../platform/idempotency.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { RateLimiter } from '../../platform/rate-limit.js';
import { SecurityEvents } from '../../platform/security-events.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { UUID_V7_PATTERN, uuidv7 } from '../../platform/uuidv7.js';
import { hashInviteToken, INVITE_TOKEN_PATTERN, inviteOgUrl, inviteUrl, issueInviteToken } from './invite-token.js';
import { checkGate } from './policy.js';
import { auditActor, gateProblem, idempotencyActor, inTrip, loadTrip, replayAccess, type Trx } from './scope.js';

type TripInvite = Schemas['TripInvite'];
type TripInviteCreated = Schemas['TripInviteCreated'];
type InvitePreview = Schemas['InvitePreview'];

/** Varsayılan geçerlilik (GRP-02 AC2). */
export const DEFAULT_INVITE_DAYS = 14;
/** Bir planda aynı anda etkin (iptal edilmemiş, süresi dolmamış) en çok davet (RES-01, Varsayım; 0015 tetikleyici). */
export const ACTIVE_INVITE_LIMIT = 10;
/** Liste sayfasızdır; en yeni 50 kayıt (43-openapi listInvites "küçük ve sınırlı küme"). */
export const INVITE_LIST_LIMIT = 50;
const CREATE_ROUTE = '/v1/trips/{tripId}/invites';

function violates(err: unknown, constraint: string): boolean {
  return typeof err === 'object' && err !== null && (err as { constraint?: unknown }).constraint === constraint;
}

@Injectable()
export class TripInvites {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    private readonly idempotency: Idempotency,
    private readonly limiter: RateLimiter,
    private readonly security: SecurityEvents,
    private readonly audit: AuditRecorder,
  ) {}

  /** GRP-02 AC1–AC2. Süre 1–60 gün (varsayılan 14), kullanım sınırı 1–30 ya da sınırsız (şema kapıda). */
  async create(
    principal: Principal,
    tripId: string,
    input: Schemas['InviteCreateInput'],
    idempotencyKey: string,
  ): Promise<{ invite: TripInviteCreated; replayed: boolean }> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    if (!UUID_V7_PATTERN.test(tripId)) throw new ProblemException(Problems.notFound());
    const days = input.expiresInDays ?? DEFAULT_INVITE_DAYS;
    const maxUses = input.maxUses ?? null;
    try {
      const out = await this.idempotency.run(
        {
          // Misafir rol kapısında 403 alır (GRP-02 AC1); kapsam yine aktörüne bağlı kalır.
          ...idempotencyActor(principal),
          key: idempotencyKey,
          method: 'POST',
          routeTemplate: CREATE_ROUTE,
          pathParams: { tripId },
          body: input,
          sensitive: true,
          onReplay: replayAccess(principal, 'createInvite', tripId),
        },
        async (trx) => {
          await setActorContext(trx, principal);
          const { trip, me } = await loadTrip(trx, principal, tripId, true);
          const gate = checkGate('createInvite', me.role, trip.status);
          if (!gate.ok) throw gateProblem(gate);
          const issued = issueInviteToken();
          const id = uuidv7();
          // Süre veritabanı saatiyle: `created_at` ile aynı transaction zamanı, CHECK 60 günü aynı saatle ölçer.
          await trx
            .insertInto('trips.trip_invite')
            .values({
              id,
              trip_id: tripId,
              token_hash: issued.hash,
              created_by_member_id: me.memberId,
              expires_at: sql<Date>`now() + make_interval(days => ${days}::integer)`,
              max_uses: maxUses,
            })
            .execute();
          if (trip.status === 'draft') {
            // PRD §6.3: "İlk davet linki üretildi" → planlama. Kural veritabanı tetikleyicisinde de denetlenir.
            await trx
              .updateTable('trips.trip')
              .set({ status: 'planning', version: sql<number>`version + 1` })
              .where('id', '=', tripId)
              .execute();
            await trx
              .insertInto('trips.trip_status_transition')
              .values({
                trip_id: tripId,
                from_status: 'draft',
                to_status: 'planning',
                actor_kind: 'member',
                actor_member_id: me.memberId,
                reason: null,
              })
              .execute();
          }
          const row = await this.inviteRow(trx, tripId, id);
          if (!row) throw new Error('Üretilen davet okunamadı');
          // Davet kartı adresi (BE-A G-03): imza önizlemeyle aynı kapıdan, bu transaction'ın plan sürümüyle. Plan
          // sonra değişirse bu adres 404 olur; güncel adres önizleme yanıtında (`GET /v1/invites/{token}`).
          const { rows: sigRows } = await sql<{ sig: string | null }>`SELECT trips.invite_card_sig(${issued.hash}) AS sig`.execute(trx);
          const sig = sigRows[0]?.sig;
          if (!sig) throw new Error('Davet kartı imzası üretilemedi');
          const origin = this.config.appPublicOrigin;
          const body: TripInviteCreated = {
            ...row,
            token: issued.token,
            url: inviteUrl(origin, issued.token),
            ogImageUrl: inviteOgUrl(origin, id, sig),
          };
          return { status: 201, body, resourceType: 'trip_invite', resourceId: id };
        },
      );
      const invite = out.body as TripInviteCreated;
      if (!out.replayed) {
        void this.security.emit({
          type: 'invite.created',
          severity: 'info',
          decision: 'allow',
          actor: actorOf(principal),
          details: { tripId, inviteId: invite.id },
        });
      }
      return { invite, replayed: out.replayed };
    } catch (err) {
      if (violates(err, 'trip_invite_active_limit_ck')) {
        throw new ProblemException(
          Problems.resourceLimitReached(
            'trip_invites',
            `Bir planda aynı anda en çok ${ACTIVE_INVITE_LIMIT} etkin davet linki olabilir. Kullanılmayan bir linki iptal edin.`,
          ),
        );
      }
      throw err;
    }
  }

  /** Token değeri ve hash'i dönmez; iptal edilmişler ve süresi dolmuşlar da listede (en yeni önce). */
  async list(principal: Principal, tripId: string): Promise<{ items: TripInvite[] }> {
    return inTrip(this.db, principal, tripId, false, async (trx, { trip, me }) => {
      const gate = checkGate('listInvites', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      const rows = await this.inviteQuery(trx, tripId).orderBy('created_at', 'desc').orderBy('id', 'desc').limit(INVITE_LIST_LIMIT).execute();
      return { items: rows.map(toInvite) };
    });
  }

  /**
   * GRP-02 AC2: iptal anında geçerli; mevcut üyeler etkilenmez. Zaten iptal edilmiş davet yine 204 (tekrar güvenli).
   * Başka planın daveti ve biçimsiz kimlik aynı 404 (AZ-04).
   */
  async revoke(principal: Principal, tripId: string, inviteId: string): Promise<void> {
    if (principal.kind === 'anonymous') throw new ProblemException(Problems.unauthenticated());
    const actor = principal;
    const revoked = await inTrip(this.db, actor, tripId, true, async (trx, { trip, me }) => {
      const gate = checkGate('revokeInvite', me.role, trip.status);
      if (!gate.ok) throw gateProblem(gate);
      if (!UUID_V7_PATTERN.test(inviteId)) throw new ProblemException(Problems.notFound());
      const updated = await trx
        .updateTable('trips.trip_invite')
        // Zamanı tetikleyici veritabanı saatine çeker; burada yalnız "iptal" işareti verilir.
        .set({ revoked_at: sql<Date>`now()`, revoked_by_member_id: me.memberId })
        .where('id', '=', inviteId)
        .where('trip_id', '=', tripId)
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (Number(updated.numUpdatedRows) === 0) {
        const exists = await trx
          .selectFrom('trips.trip_invite')
          .select('id')
          .where('id', '=', inviteId)
          .where('trip_id', '=', tripId)
          .executeTakeFirst();
        if (!exists) throw new ProblemException(Problems.notFound());
        return false;
      }
      await this.audit.record(trx, {
        actor: auditActor(actor, me.role),
        action: 'trips.invite.revoke',
        object: { type: 'trip_invite', id: inviteId },
        tripId,
        outcome: 'success',
      });
      return true;
    });
    if (revoked) {
      void this.security.emit({
        type: 'invite.revoked',
        severity: 'info',
        decision: 'allow',
        actor: actorOf(actor),
        details: { tripId, inviteId },
      });
    }
  }

  /**
   * GRP-02 AC4–AC6. Anonim de çağırabilir. Kapıdaki IP (ya da kullanıcı) sınırına ek olarak token başına sayılır;
   * token boyutunun başlıkları yanıta yazılmaz (bir linkin kaç kez açıldığı sızmasın).
   */
  async preview(principal: Principal, token: string): Promise<InvitePreview> {
    const actor = actorOf(principal);
    if (!INVITE_TOKEN_PATTERN.test(token)) return this.unavailable(actor, 'format');
    const hash = hashInviteToken(token);
    await this.limiter.enforce('invite-preview-token', hash.toString('base64url'), actor);
    const { rows } = await sql<{
      invite_id: string;
      trip_id: string;
      title: string;
      region_name: string | null;
      window_start: string | null;
      window_end: string | null;
      status: 'draft' | 'planning' | 'decided';
      is_full: boolean;
      og_sig: string;
    }>`SELECT invite_id, trip_id, title, region_name, window_start::text, window_end::text, status, is_full,
              trips.invite_card_sig(${hash}) AS og_sig
         FROM trips.invite_preview(${hash})`.execute(this.db);
    const row = rows[0];
    if (!row) return this.unavailable(actor, 'unavailable');
    // Misafir oturumu yalnız etkin üyelikle çözülür (Sessions); aynı plandaysa zaten üyedir.
    let alreadyMember = principal.kind === 'guest' && principal.tripId === row.trip_id;
    if (principal.kind === 'user') {
      const userId = principal.userId;
      const member = await withActor(this.db, principal, (trx) =>
        trx
          .selectFrom('trips.trip_member')
          .select('id')
          .where('trip_id', '=', row.trip_id)
          .where('user_id', '=', userId)
          .where('removed_at', 'is', null)
          .executeTakeFirst(),
      );
      alreadyMember = member !== undefined;
    }
    const origin = this.config.appPublicOrigin;
    return {
      trip: {
        title: row.title,
        regionName: row.region_name,
        dateRange: row.window_start !== null && row.window_end !== null ? { start: row.window_start, end: row.window_end } : null,
        status: row.status,
      },
      full: row.is_full,
      alreadyMember,
      privacyNotice: { version: this.config.privacyNoticeVersion, url: `${origin}/aydinlatma` },
      ogImageUrl: inviteOgUrl(origin, row.invite_id, row.og_sig),
    };
  }

  /** Tek yanıt (AC6). Olay neden ayrımını yalnız sabit kodla tutar; token ve hash yazılmaz (LOG-02). */
  private unavailable(actor: ActorRef, reason: 'format' | 'unavailable'): never {
    void this.security.emit({ type: 'invite.preview.denied', severity: 'low', decision: 'deny', reasonCode: reason, actor });
    throw new ProblemException(Problems.inviteUnavailable());
  }

  private inviteQuery(trx: Trx, tripId: string) {
    return trx
      .selectFrom('trips.trip_invite')
      .select(['id', 'expires_at', 'max_uses', 'use_count', 'revoked_at', 'created_at', 'created_by_member_id'])
      .where('trip_id', '=', tripId);
  }

  private async inviteRow(trx: Trx, tripId: string, id: string): Promise<TripInvite | undefined> {
    const row = await this.inviteQuery(trx, tripId).where('id', '=', id).executeTakeFirst();
    return row ? toInvite(row) : undefined;
  }
}

function toInvite(r: {
  id: string;
  expires_at: Date;
  max_uses: number | null;
  use_count: number;
  revoked_at: Date | null;
  created_at: Date;
  created_by_member_id: string;
}): TripInvite {
  return {
    id: r.id,
    expiresAt: r.expires_at.toISOString(),
    maxUses: r.max_uses,
    useCount: r.use_count,
    revokedAt: r.revoked_at === null ? null : r.revoked_at.toISOString(),
    createdAt: r.created_at.toISOString(),
    createdByMemberId: r.created_by_member_id,
  };
}
