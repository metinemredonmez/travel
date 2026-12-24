// /admin/v1/admin-users*, /admin/v1/role-change-requests* — operationId adminListAdminUsers, adminGetAdminUser,
// adminDeactivateAdminUser, adminRequestRoleChange, adminListRoleChangeRequests, adminApproveRoleChange,
// adminRejectRoleChange (A-18 Yöneticiler; ADM-07 AC1, AC2, AC4).
//
// Yazma yalnız migrator sahipli fonksiyonlarla (0062): kendine talep yok, dört göz, son admin, sürüm ve 72 saat
// kuralı veritabanında. Fonksiyon aktörü oturumdan çözer; bu denetleyici yalnız oturum kimliğini verir (SES-02,
// AZ-05). Rol, Origin/CSRF, yeniden doğrulama, gövde şeması ve hız sınıfı admin kapılarında spec'ten uygulanır.
// Başarılı yazmanın denetim kaydını fonksiyon aynı transaction'da yazar; yetki reddini burada `denied` olarak.
//
// `Idempotency-Key` (talep açma, isteğe bağlı; G-29): anahtarlı tekrar aynı talebi döner. Anahtarsız ikinci talep, aynı
// kişi ve rol için 409 `invalid-state` alır.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { CursorCodec } from '../../platform/cursor.js';
import type { Db } from '../../platform/database.js';
import type { FieldError } from '../../platform/problem.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { currentRequest } from '../../platform/request-context.js';
import { DATABASE } from '../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, fail, invalidCursor, limitQuery, pathId, queryError, reasonText, roleFailure, single } from './admin-paging.js';
import { CatalogDrafts } from './catalog/catalog-drafts.js';

type Role = 'ops_editor' | 'ops_verifier' | 'moderator' | 'support' | 'admin';

export interface AdminUserView {
  id: string;
  email: string;
  displayName: string;
  roles: Role[];
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  version: number;
}

export interface RoleChangeRequestView {
  id: string;
  targetAdminUserId: string;
  role: Role;
  action: 'grant' | 'revoke';
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  /** Kararı verenin notu (G-44); yazılmadıysa null. */
  decisionNote: string | null;
  expiresAt: string;
  version: number;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  status: string;
  last_login_at: Date | null;
  created_at: Date;
  created_key: string;
  version: number;
  roles: string[];
}

interface RequestRow {
  id: string;
  target_admin_id: string;
  role: string;
  action: string;
  reason: string;
  status: string;
  requested_by_admin_id: string;
  decided_by_admin_id: string | null;
  created_at: Date;
  created_key: string;
  decided_at: Date | null;
  decision_note: string | null;
  expires_at: Date;
  version: number;
}

interface RoleChangeRequestInput {
  targetAdminUserId: string;
  role: Role;
  action: 'grant' | 'revoke';
  reason: string;
}

interface RoleDecisionInput {
  note?: string;
  version: number;
}

interface DeactivateInput {
  reason: string;
  version: number;
}

const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Sütun adı metne eklenmez, kimlik olarak kaçışlanır (`sql.ref`; INP-01): imleç anahtarı mikrosaniyeli UTC metni.
const KEY = (col: 'u.created_at' | 'r.created_at') => sql`to_char(${sql.ref(col)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const STATUSES = ['pending', 'approved', 'rejected', 'expired'] as const;
// Süresi geçen bekleyen talep, ilk yazma dokunuşuna kadar `pending` kalır; okumada `expired` görünür.
const EFFECTIVE_STATUS = sql`CASE WHEN r.status = 'pending' AND r.expires_at <= now() THEN 'expired' ELSE r.status END`;

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

function userView(r: UserRow): AdminUserView {
  return {
    id: r.id,
    email: r.email,
    displayName: r.display_name,
    roles: r.roles as Role[],
    active: r.status === 'active',
    lastLoginAt: r.last_login_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    version: r.version,
  };
}

function requestView(r: RequestRow): RoleChangeRequestView {
  return {
    id: r.id,
    targetAdminUserId: r.target_admin_id,
    role: r.role as Role,
    action: r.action as 'grant' | 'revoke',
    reason: r.reason,
    status: r.status as RoleChangeRequestView['status'],
    requestedBy: r.requested_by_admin_id,
    requestedAt: r.created_at.toISOString(),
    decidedBy: r.decided_by_admin_id,
    decidedAt: r.decided_at?.toISOString() ?? null,
    decisionNote: r.decision_note,
    expiresAt: r.expires_at.toISOString(),
    version: r.version,
  };
}

function pageQuery(raw: Record<string, unknown>, errors: FieldError[]): { limit: number; cursor?: string } {
  const limit = limitQuery(raw, errors);
  const cursor = cursorQuery(raw, errors);
  return { limit, ...(cursor !== undefined ? { cursor } : {}) };
}

function meta(): { requestId: string | null; peerIp: string | null } {
  const m = currentRequest();
  return { requestId: m?.requestId ?? null, peerIp: m?.peerIp ?? null };
}

@Controller('admin/v1')
export class AdminRolesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly audit: AuditRecorder,
    private readonly drafts: CatalogDrafts,
  ) {}

  // ---- Yöneticiler ----

  @Get('admin-users')
  @AllowedQuery('cursor', 'limit')
  async listUsers(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const q = pageQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const after = this.after('adminListAdminUsers', '[]', q.cursor);
    const where = after === null ? sql`TRUE` : sql`(u.created_at, u.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`;
    const rows = await this.users(where, q.limit + 1);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListAdminUsers', '[]', rows, q.limit, userView);
  }

  @Get('admin-users/:adminUserId')
  @AllowedQuery()
  async getUser(@Param('adminUserId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<AdminUserView> {
    const user = await this.user(pathId(rawId));
    if (user === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }

  @Post('admin-users/:adminUserId/deactivate')
  @HttpCode(200)
  @AllowedQuery()
  async deactivate(
    @Req() req: Request,
    @Param('adminUserId') rawId: string,
    @Body() body: DeactivateInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminUserView> {
    const p = principal(req);
    const id = pathId(rawId);
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 10 });
    const m = meta();
    try {
      await this.db.transaction().execute((trx) =>
        sql`SELECT identity.admin_deactivate(${p.sessionId}::uuid, ${id}::uuid, ${body.version}::int, ${reason},
              ${m.requestId}, ${m.peerIp}::inet)`.execute(trx),
      );
    } catch (err) {
      throw await this.mapFailure(err, p, 'admin.user.deactivated', 'admin_user', id, async () => {
        const current = await this.user(id);
        return current === null ? null : { version: current.version, current };
      });
    }
    const user = await this.user(id);
    if (user === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return user;
  }

  // ---- Rol talepleri ----

  @Post('role-change-requests')
  @HttpCode(201)
  @AllowedQuery()
  async requestChange(
    @Req() req: Request,
    @Body() body: RoleChangeRequestInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RoleChangeRequestView> {
    const p = principal(req);
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 10 });
    const m = meta();
    try {
      const out = await this.drafts.once(req, { method: 'POST', template: '/admin/v1/role-change-requests', params: {}, body }, async (trx) => {
        const r = await sql<{ id: string }>`SELECT identity.admin_role_request(${p.sessionId}::uuid, ${body.targetAdminUserId}::uuid, ${body.role},
              ${body.action}, ${reason}, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
        const id = r.rows[0]?.id ?? '';
        const view = await this.request(id, trx);
        if (view === null) throw new Error('Rol talebi okunamadı');
        return { status: 201, body: view, resourceType: 'admin_role_change_request', resourceId: id };
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return out.body as RoleChangeRequestView;
    } catch (err) {
      throw await this.mapFailure(err, p, 'admin.role.requested', 'admin_user', body.targetAdminUserId, null);
    }
  }

  @Get('role-change-requests')
  @AllowedQuery('status', 'cursor', 'limit')
  async listRequests(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = single(raw, 'status', errors);
    if (status !== undefined && !(STATUSES as readonly string[]).includes(status)) {
      errors.push(queryError('status', 'enum', 'pending, approved, rejected ya da expired olmalıdır.'));
    }
    const q = pageQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status ?? null]);
    const after = this.after('adminListRoleChangeRequests', bind, q.cursor);
    const conds: RawBuilder<unknown>[] = [];
    if (status !== undefined) conds.push(sql`${EFFECTIVE_STATUS} = ${status}`);
    if (after !== null) conds.push(sql`(r.created_at, r.id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
    const rows = await this.requests(conds.length === 0 ? sql`TRUE` : sql.join(conds, sql` AND `), q.limit + 1);
    res.setHeader('Cache-Control', 'private, no-store');
    return this.paged('adminListRoleChangeRequests', bind, rows, q.limit, requestView);
  }

  @Post('role-change-requests/:requestId/approve')
  @HttpCode(200)
  @AllowedQuery()
  approve(@Req() req: Request, @Param('requestId') rawId: string, @Body() body: RoleDecisionInput, @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, pathId(rawId), true, body);
  }

  @Post('role-change-requests/:requestId/reject')
  @HttpCode(200)
  @AllowedQuery()
  reject(@Req() req: Request, @Param('requestId') rawId: string, @Body() body: RoleDecisionInput, @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, pathId(rawId), false, body);
  }

  private async decide(req: Request, res: Response, id: string, approve: boolean, body: RoleDecisionInput): Promise<RoleChangeRequestView> {
    const p = principal(req);
    const m = meta();
    const note = reasonText(body.note, { pointer: '/note', label: 'Not', min: 0 });
    try {
      await this.db.transaction().execute((trx) =>
        sql`SELECT identity.admin_role_decide(${p.sessionId}::uuid, ${id}::uuid, ${approve}, ${body.version}::int, ${note},
              ${m.requestId}, ${m.peerIp}::inet)`.execute(trx),
      );
    } catch (err) {
      throw await this.mapFailure(err, p, approve ? 'admin.role.approved' : 'admin.role.rejected', 'admin_role_change_request', id, async () => {
        const current = await this.request(id);
        return current === null ? null : { version: current.version, current };
      });
    }
    const view = await this.request(id);
    if (view === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  // ---- Ortak ----

  private after(scope: string, bind: string, cursor: string | undefined): [string, string] | null {
    if (cursor === undefined) return null;
    const keys = this.cursors.decode(scope, bind, cursor);
    const [at, id] = keys ?? [];
    if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
    return [at, id];
  }

  private paged<R extends { id: string; created_key: string }, V>(scope: string, bind: string, rows: R[], limit: number, view: (r: R) => V) {
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode(scope, bind, [last.created_key, last.id]) : null;
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  private async users(where: RawBuilder<unknown>, limit: number): Promise<UserRow[]> {
    const r = await sql<UserRow>`
      SELECT u.id, u.email, u.display_name, u.status, u.last_login_at, u.created_at, ${KEY('u.created_at')} AS created_key, u.version,
             coalesce((SELECT array_agg(a.role ORDER BY a.role) FROM identity.admin_role_assignment a
                        WHERE a.admin_user_id = u.id AND a.revoked_at IS NULL), ARRAY[]::text[]) AS roles
        FROM identity.admin_user u WHERE ${where} ORDER BY u.created_at DESC, u.id DESC LIMIT ${limit}`.execute(this.db);
    return r.rows;
  }

  private async user(id: string): Promise<AdminUserView | null> {
    const rows = await this.users(sql`u.id = ${id}::uuid`, 1);
    const row = rows[0];
    return row === undefined ? null : userView(row);
  }

  private async requests(where: RawBuilder<unknown>, limit: number, db: Db = this.db): Promise<RequestRow[]> {
    const r = await sql<RequestRow>`
      SELECT r.id, r.target_admin_id, r.role, r.action, r.reason, ${EFFECTIVE_STATUS} AS status, r.requested_by_admin_id,
             r.decided_by_admin_id, r.created_at, ${KEY('r.created_at')} AS created_key,
             coalesce(r.decided_at, CASE WHEN r.status = 'pending' AND r.expires_at <= now() THEN r.expires_at END) AS decided_at,
             r.decision_note, r.expires_at, r.version
        FROM identity.admin_role_change_request r WHERE ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ${limit}`.execute(db);
    return r.rows;
  }

  private async request(id: string, db: Db = this.db): Promise<RoleChangeRequestView | null> {
    const rows = await this.requests(sql`r.id = ${id}::uuid`, 1, db);
    const row = rows[0];
    return row === undefined ? null : requestView(row);
  }

  /** Fonksiyon hatasını probleme çevirir; yetki reddini ayrı transaction'da `denied` olarak denetim kaydına yazar. */
  private async mapFailure(
    err: unknown,
    p: AdminPrincipal,
    action: string,
    objectType: string,
    objectId: string,
    current: (() => Promise<{ version: number; current: object } | null>) | null,
  ): Promise<ProblemException> {
    const f = roleFailure(err);
    if (f.kind === 'unknown') return err as ProblemException;
    if (f.kind === 'version') {
      const c = current === null ? null : await current();
      return new ProblemException(c === null ? Problems.notFound() : Problems.versionConflict(c.version, c.current));
    }
    if (f.denied) {
      await this.db.transaction().execute((trx) =>
        this.audit.record(trx, {
          actor: { kind: 'admin', id: p.adminId, roles: p.roles },
          action,
          object: UUID.test(objectId) ? { type: objectType, id: objectId } : { type: objectType },
          outcome: 'denied',
          reason: f.init.code,
        }),
      );
    }
    return new ProblemException(f.init);
  }
}
