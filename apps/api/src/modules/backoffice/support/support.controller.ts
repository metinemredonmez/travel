// /admin/v1/support/* — operationId adminSupportFindUser, adminSupportGetUser, adminSupportUnmask, adminSupportGetTrip,
// adminSupportMergeMembers, adminSupportRequestDeletion (A-08 Destek; ADM-08; 0080).
//
// - Kurallar 0080 fonksiyonlarındadır: rol, yeniden doğrulama, maske ve denetim kaydı orada (AZ-01, AZ-04, API-02, LOG-01). Panelin
//   veritabanı rolü kullanıcı, plan ve masraf tablolarını okuyamaz; her bakış, bulunamayan arama da, kayda girer.
// - E-posta gövdeden alınır, adres satırına yazılmaz (LOG-02). Maskesiz adres yalnız `adminSupportUnmask` yanıtında; tekrar
//   deposuna girmez, saklanmaz.
// - Birleştirmede ad uyuşmazlığı `denied` kaydı bırakır: maskeli adı tahmin denemesi görünür kalır.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { normalizeEmail } from '../../../platform/email-address.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { SecurityEvents } from '../../../platform/security-events.js';
import { DATABASE } from '../../../platform/tokens.js';
import { fail, pathId, reasonText } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { requiredText } from '../catalog/place-document.js';
import { type Command, commandFailure, type PgError, runCommand } from '../run-command.js';

type User = Schemas['SupportUserMasked'];
type Trip = Schemas['SupportTripMasked'];
type Deletion = Schemas['DeletionRequest'];

const REASON = { pointer: '/reason', label: 'Gerekçe', min: 10 };
const EMAIL: FieldError = { pointer: '/email', code: 'format', detail: 'Tam bir e-posta adresi yazın.' };
const STATE: Record<string, string> = {
  trip_closed: 'Bu plan arşivlendi ya da iptal edildi; üyeleri birleştirilemez.',
  user_suspended: 'Bu hesap askıda; silme talebi işlenemez.',
  deletion_pending: 'Bu hesabın silinmesi zaten planlandı.',
};
const NAME_MISMATCH = 'precondition:name_mismatch';
const FIELD: Record<string, FieldError> = {
  same_member: { pointer: '/targetMemberId', code: 'invariant', detail: 'İki farklı kayıt seçin.' },
  source_unknown: { pointer: '/sourceMemberId', code: 'invariant', detail: 'Kaldırılacak kayıt bu planın etkin üyesi değil.' },
  target_unknown: { pointer: '/targetMemberId', code: 'invariant', detail: 'Kalacak kayıt bu planın etkin üyesi değil.' },
  source_not_guest: { pointer: '/sourceMemberId', code: 'invariant', detail: 'Yalnız misafir kaydı başka bir kayda birleştirilir.' },
  name_mismatch: { pointer: '/sourceDisplayName', code: 'invariant', detail: 'Yazdığınız adlar seçilen kayıtlarla uyuşmuyor. Destek kaydındaki adları denetleyin.' },
  user_unknown: { pointer: '/userId', code: 'invariant', detail: 'Kullanıcı bulunamadı.' },
  channel: { pointer: '/channel', code: 'enum', detail: 'Talebin geldiği kanalı seçin.' },
};

@Controller('admin/v1/support')
export class SupportController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly drafts: CatalogDrafts,
    private readonly security: SecurityEvents,
  ) {}

  @Post('users/search')
  @HttpCode(200)
  @AllowedQuery()
  find(@Req() req: Request, @Body() body: Schemas['SupportUserSearchInput'], @Res({ passthrough: true }) res: Response): Promise<{ items: User[] }> {
    const email = normalizeEmail(body.email.trim());
    if (email === undefined) throw fail([EMAIL]);
    const { sessionId } = principal(req);
    const m = requestMeta();
    return this.run(req, res, 'identity.user.support_search', { type: 'user' }, async (trx) => {
      const { rows } = await sql<{ r: User | null }>`SELECT identity.admin_support_find_user(${sessionId}::uuid, ${email}, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
      const user = rows[0]?.r ?? null;
      return { items: user === null ? [] : [userView(user)] };
    });
  }

  @Get('users/:userId')
  @AllowedQuery()
  user(@Req() req: Request, @Param('userId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<Schemas['SupportUser']> {
    const { sessionId } = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    return this.run(req, res, 'identity.user.support_view', { type: 'user', id }, async (trx) => {
      const { rows } = await sql<{ r: Schemas['SupportUser'] }>`SELECT identity.admin_support_get_user(${sessionId}::uuid, ${id}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
      const row = found(rows[0]).r;
      return { ...userView(row), trips: row.trips.map((t) => ({ ...t, joinedAt: iso(t.joinedAt) })) };
    });
  }

  @Post('users/:userId/unmask')
  @HttpCode(200)
  @AllowedQuery()
  async unmask(@Req() req: Request, @Param('userId') rawId: string, @Body() body: Schemas['UnmaskInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['UnmaskResult']> {
    const p = principal(req);
    const id = pathId(rawId);
    const reason = reasonText(body.reason, REASON);
    const m = requestMeta();
    const out = await this.run(req, res, 'identity.user.support_unmask', { type: 'user', id }, async (trx) => {
      const { rows } = await sql<{ email: string | null; audit_log_id: string }>`
        SELECT * FROM identity.admin_support_unmask(${p.sessionId}::uuid, ${id}::uuid, ${reason}, ${body.ticketRef}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
      const row = found(rows[0]);
      return { userId: id, email: row.email, auditLogId: row.audit_log_id };
    });
    void this.security.emit({ type: 'support.user.unmasked', severity: 'medium', decision: 'allow', actor: { kind: 'admin', id: p.adminId }, details: { userId: id, auditLogId: out.auditLogId } });
    return out;
  }

  @Get('trips/:tripId')
  @AllowedQuery()
  trip(@Req() req: Request, @Param('tripId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<Trip> {
    const id = pathId(rawId);
    return this.run(req, res, 'trips.trip.support_view', { type: 'trip', id }, (trx) => this.readTrip(trx, principal(req).sessionId, id));
  }

  @Post('trips/:tripId/member-merges')
  @HttpCode(204)
  @AllowedQuery()
  async merge(@Req() req: Request, @Param('tripId') rawId: string, @Body() body: Schemas['SupportMergeInput'], @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const source = requiredText(body.sourceDisplayName, '/sourceDisplayName', 'Kaldırılacak kaydın adı', 1, 60, errors);
    const target = requiredText(body.targetDisplayName, '/targetDisplayName', 'Kalacak kaydın adı', 1, 60, errors);
    if (errors.length > 0) throw fail(errors);
    const reason = reasonText(body.reason, REASON);
    const m = requestMeta();
    await this.run<unknown>(
      req,
      res,
      'trips.member.support_merge',
      { type: 'trip', id },
      async (trx) => {
        await sql`SELECT trips.admin_support_merge_members(${p.sessionId}::uuid, ${id}::uuid, ${body.sourceMemberId}::uuid, ${body.targetMemberId}::uuid, ${source}, ${target},
              ${body.tripVersion}::int, ${reason}, ${body.ticketRef}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
        return null;
      },
      {
        transact: (work) => this.once(req, { template: '/admin/v1/support/trips/{tripId}/member-merges', params: { tripId: id }, body }, { status: 204, type: 'trip', id: () => id }, work),
        // Çakışmada güncel (yine maskeli) plan döner; bu bakış da kayda girer.
        current: () => this.db.transaction().execute((trx) => this.readTrip(trx, p.sessionId, id)).catch((err: unknown) => {
          if ((err as PgError).code === 'P0002') return null;
          throw err;
        }),
      },
    );
  }

  @Post('deletion-requests')
  @HttpCode(202)
  @AllowedQuery()
  async requestDeletion(@Req() req: Request, @Body() body: Schemas['DeletionRequestInput'], @Res({ passthrough: true }) res: Response): Promise<Deletion> {
    const p = principal(req);
    const userId = body.userId.toLowerCase();
    const reason = reasonText(body.reason, REASON);
    const m = requestMeta();
    let done = false;
    const out = await this.run<Deletion>(
      req,
      res,
      'identity.user.support_delete_request',
      { type: 'user', id: userId },
      async (trx) => {
        const { rows } = await sql<{ id: string; scheduled_at: Date; requested_by: string; created_at: Date }>`
          SELECT * FROM identity.admin_support_request_deletion(${p.sessionId}::uuid, ${userId}::uuid, ${body.channel}, ${reason}, ${body.ticketRef},
                 ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
        const row = found(rows[0]);
        done = true;
        return { id: row.id, userId, status: 'scheduled' as const, deletionScheduledAt: row.scheduled_at.toISOString(), requestedBy: row.requested_by, createdAt: row.created_at.toISOString() };
      },
      {
        transact: (work) => this.once(req, { template: '/admin/v1/support/deletion-requests', params: {}, body }, { status: 202, type: 'deletion_request', id: (r) => r.id }, work),
      },
    );
    // Yinelenen istek (aynı anahtar) işi ikinci kez yapmaz; olay da bir kez yazılır.
    if (done) void this.security.emit({ type: 'support.user.deletion_requested', severity: 'medium', decision: 'allow', actor: { kind: 'admin', id: p.adminId }, details: { userId, deletionRequestId: out.id } });
    return out;
  }

  private async readTrip(trx: Trx, sessionId: string, id: string): Promise<Trip> {
    const m = requestMeta();
    const { rows } = await sql<{ r: Trip }>`SELECT trips.admin_support_trip(${sessionId}::uuid, ${id}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
    const trip = found(rows[0]).r;
    return { ...trip, createdAt: iso(trip.createdAt), members: trip.members.map((x) => ({ ...x, joinedAt: iso(x.joinedAt) })) };
  }

  private run<T>(
    req: Request,
    res: Response,
    action: string,
    object: { type: string; id?: string },
    work: (trx: Trx) => Promise<T>,
    extra: Pick<Command<T>, 'transact' | 'current'> = {},
  ): Promise<T> {
    return runCommand<T>(
      {
        db: this.db,
        drafts: this.drafts,
        principal: principal(req),
        action,
        object,
        failure: (err) => {
          const f = commandFailure(err, { state: STATE, field: FIELD });
          return f.kind === 'problem' && (err as PgError).message === NAME_MISMATCH ? { ...f, denied: true } : f;
        },
        work,
        ...extra,
      },
      res,
    );
  }

  /** Aynı `Idempotency-Key` ile yinelenen istek ilk yanıtı alır; iş ikinci kez yapılmaz (BUS-04). */
  private async once<T>(
    req: Request,
    route: { template: string; params: Record<string, string>; body: unknown },
    result: { status: number; type: string; id: (out: T) => string },
    work: (trx: Trx) => Promise<T>,
  ): Promise<T> {
    const out = await this.drafts.once(req, { method: 'POST', ...route }, async (trx) => {
      const body = await work(trx);
      return { status: result.status, body, resourceType: result.type, resourceId: result.id(body) };
    });
    return out.body as T;
  }
}

/** jsonb içindeki an, sözleşmedeki UTC biçimine çevrilir (`2026-12-25T09:30:00.000Z`). */
const iso = (at: string): string => new Date(at).toISOString();
const isoOrNull = (at: string | null): string | null => (at === null ? null : iso(at));

function userView(u: User): User {
  return {
    id: u.id,
    emailMasked: u.emailMasked,
    displayName: u.displayName,
    status: u.status,
    authMethods: u.authMethods,
    hasPayoutInfo: u.hasPayoutInfo,
    activeTripCount: u.activeTripCount,
    createdAt: iso(u.createdAt),
    lastLoginAt: isoOrNull(u.lastLoginAt),
    deletionScheduledAt: isoOrNull(u.deletionScheduledAt),
  };
}

function found<T>(row: T | undefined): T {
  if (row === undefined) throw new ProblemException(Problems.notFound());
  return row;
}
