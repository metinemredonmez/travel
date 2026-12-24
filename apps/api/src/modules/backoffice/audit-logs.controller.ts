// /admin/v1/audit-logs, /admin/v1/audit-logs/{auditLogId}, /admin/v1/me/audit-logs — operationId adminListAuditLogs,
// adminGetAuditLog, adminListMyAuditLogs (A-17 Denetim; ADM-07 AC3). Salt okunur; kayıt değiştirilemez ve silinemez
// (0003 tetikleyicileri, app_admin yalnız SELECT). admin'in sorgusu ve tek kayıt görüntülemesi de denetim kaydına
// aynı transaction'da yazılır (LOG-01). Kendi kaydını okumak (beş rol) yazılmaz: kişi yalnız kendi eylemlerini görür.
// IP maskeli döner (LOG-02); kayıtta e-posta yoktur (yazarken maskelenir).
import { Controller, Get, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder, type Transaction } from 'kysely';
import type { AdminPrincipal } from '../../platform/admin-access.js';
import { AuditRecorder } from '../../platform/audit.js';
import type { CursorCodec } from '../../platform/cursor.js';
import type { Database, Db } from '../../platform/database.js';
import type { FieldError } from '../../platform/problem.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import {
  ADMIN_CURSORS,
  cursorQuery,
  dateTimeQuery,
  fail,
  invalidCursor,
  likePrefix,
  limitQuery,
  maskIp,
  pathId,
  queryError,
  text,
  uuidQuery,
} from './admin-paging.js';

export interface AuditLogEntry {
  id: string;
  occurredAt: string;
  actor: { type: 'admin' | 'user' | 'system'; id: string | null; rolesAtTime: string[] };
  action: string;
  objectType: string;
  objectId: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  outcome: 'success' | 'denied' | 'error';
  requestId: string;
  peerIpMasked: string | null;
}

interface Row {
  id: string;
  occurred_at: string;
  actor_kind: string;
  actor_id: string | null;
  actor_roles: string[] | null;
  action: string;
  object_type: string;
  object_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  outcome: string;
  request_id: string | null;
  peer_ip: string | null;
}

interface Filters {
  actorId?: string;
  action?: string;
  objectType?: string;
  objectId?: string;
  placeId?: string;
  requestId?: string;
  from: Date;
  to: Date;
}

const MAX_RANGE_MS = 31 * 24 * 3600_000;
const COLUMNS = sql`id, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at, actor_kind,
  actor_id, actor_roles, action, object_type, object_id, before, after, reason, outcome, request_id, host(coalesce(declared_ip, peer_ip)) AS peer_ip`;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

export function auditView(r: Row): AuditLogEntry {
  const type = r.actor_kind === 'admin' ? 'admin' : r.actor_kind === 'user' || r.actor_kind === 'guest' ? 'user' : 'system';
  return {
    id: r.id,
    occurredAt: r.occurred_at,
    actor: { type, id: r.actor_id, rolesAtTime: r.actor_roles ?? [] },
    action: r.action,
    objectType: r.object_type,
    objectId: r.object_id,
    before: r.before,
    after: r.after,
    reason: r.reason,
    // Veritabanı `failed` yazar; sözleşme `error` der.
    outcome: r.outcome === 'failed' ? 'error' : r.outcome === 'denied' ? 'denied' : 'success',
    requestId: r.request_id ?? '',
    peerIpMasked: maskIp(r.peer_ip),
  };
}

function parseFilters(raw: Record<string, unknown>, withActor: boolean): { filters: Filters; limit: number; cursor?: string } {
  const errors: FieldError[] = [];
  const actorId = withActor ? uuidQuery(raw, 'actorId', errors) : undefined;
  const action = text(raw, 'action', 80, errors);
  const objectType = text(raw, 'objectType', 40, errors);
  const objectId = text(raw, 'objectId', 64, errors);
  const placeId = uuidQuery(raw, 'placeId', errors);
  const requestId = text(raw, 'requestId', 64, errors);
  const from = dateTimeQuery(raw, 'from', true, errors);
  const to = dateTimeQuery(raw, 'to', true, errors);
  const limit = limitQuery(raw, errors);
  const cursor = cursorQuery(raw, errors);
  if (from !== undefined && to !== undefined) {
    if (to.getTime() <= from.getTime()) errors.push(queryError('to', 'invariant', 'Bitiş başlangıçtan sonra olmalıdır.'));
    else if (to.getTime() - from.getTime() > MAX_RANGE_MS) errors.push(queryError('to', 'max', 'Aralık en fazla 31 gün olabilir.'));
  }
  if (errors.length > 0 || from === undefined || to === undefined) throw fail(errors);
  const filters: Filters = { from, to };
  if (actorId !== undefined) filters.actorId = actorId;
  if (action !== undefined) filters.action = action;
  if (objectType !== undefined) filters.objectType = objectType;
  if (objectId !== undefined) filters.objectId = objectId;
  if (placeId !== undefined) filters.placeId = placeId;
  if (requestId !== undefined) filters.requestId = requestId;
  return { filters, limit, ...(cursor !== undefined ? { cursor } : {}) };
}

/** İmleç sorgunun bütün süzgeçlerine bağlı (sıralı, limit hariç): başka süzgeçle kullanılamaz. */
function binding(f: Filters, scopeActor: string | null): string {
  return JSON.stringify([scopeActor, f.actorId ?? null, f.action ?? null, f.objectType ?? null, f.objectId ?? null,
    f.placeId ?? null, f.requestId ?? null, f.from.toISOString(), f.to.toISOString()]);
}

function conditions(f: Filters, after: [string, string] | null): RawBuilder<unknown>[] {
  const c: RawBuilder<unknown>[] = [sql`occurred_at >= ${f.from}`, sql`occurred_at < ${f.to}`];
  if (f.actorId !== undefined) c.push(sql`actor_id = ${f.actorId}::uuid`);
  if (f.action !== undefined) c.push(sql`action LIKE ${likePrefix(f.action)}`);
  if (f.objectType !== undefined) c.push(sql`object_type = ${f.objectType}`);
  if (f.objectId !== undefined) c.push(sql`object_id::text = ${f.objectId}`);
  // Revizyon, belge, fiyat ve medya işlemi kendi nesnesine yazılır; tesisi `after.placeId` söyler (0072).
  if (f.placeId !== undefined) c.push(sql`((object_type = 'place' AND object_id = ${f.placeId}::uuid) OR after ->> 'placeId' = ${f.placeId})`);
  if (f.requestId !== undefined) c.push(sql`request_id = ${f.requestId}`);
  if (after !== null) c.push(sql`(occurred_at, id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
  return c;
}

@Controller('admin/v1')
export class AuditLogsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly audit: AuditRecorder,
  ) {}

  @Get('audit-logs')
  @AllowedQuery('actorId', 'action', 'objectType', 'objectId', 'placeId', 'requestId', 'from', 'to', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const q = parseFilters(raw, true);
    const out = await this.page('adminListAuditLogs', q, null, async (trx, count) => {
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.audit_log.queried',
        object: { type: 'audit_log' },
        outcome: 'success',
        after: {
          actorId: q.filters.actorId ?? null,
          action: q.filters.action ?? null,
          objectType: q.filters.objectType ?? null,
          objectId: q.filters.objectId ?? null,
          placeId: q.filters.placeId ?? null,
          requestId: q.filters.requestId ?? null,
          from: q.filters.from.toISOString(),
          to: q.filters.to.toISOString(),
          returned: count,
        },
      });
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  /** Karar 17 (20.12.2026): her rol kendi denetim kaydını görür (A-17 "kendi kaydı"). Aktör oturumdan; istemci veremez. */
  @Get('me/audit-logs')
  @AllowedQuery('action', 'objectType', 'objectId', 'placeId', 'requestId', 'from', 'to', 'cursor', 'limit')
  async mine(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const q = parseFilters(raw, false);
    q.filters.actorId = p.adminId;
    const out = await this.page('adminListMyAuditLogs', q, p.adminId, null);
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Get('audit-logs/:auditLogId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('auditLogId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<AuditLogEntry> {
    const p = principal(req);
    const id = pathId(rawId);
    const entry = await this.db.transaction().execute(async (trx) => {
      const r = await sql<Row>`SELECT ${COLUMNS} FROM platform.audit_log WHERE id = ${id}::uuid LIMIT 1`.execute(trx);
      const row = r.rows[0];
      if (!row) return null;
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.audit_log.viewed',
        object: { type: 'audit_log', id },
        outcome: 'success',
      });
      return auditView(row);
    });
    if (entry === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return entry;
  }

  private async page(
    scope: string,
    q: { filters: Filters; limit: number; cursor?: string },
    scopeActor: string | null,
    record: ((trx: Transaction<Database>, count: number) => Promise<void>) | null,
  ): Promise<{ items: AuditLogEntry[]; page: { nextCursor: string | null; limit: number } }> {
    const bind = binding(q.filters, scopeActor);
    let after: [string, string] | null = null;
    if (q.cursor !== undefined) {
      const keys = this.cursors.decode(scope, bind, q.cursor);
      const [at, id] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      after = [at, id];
    }
    return this.db.transaction().execute(async (trx) => {
      const r = await sql<Row>`SELECT ${COLUMNS} FROM platform.audit_log WHERE ${sql.join(conditions(q.filters, after), sql` AND `)}
        ORDER BY occurred_at DESC, id DESC LIMIT ${q.limit + 1}`.execute(trx);
      const rows = r.rows.slice(0, q.limit);
      const last = rows.at(-1);
      const nextCursor = r.rows.length > q.limit && last !== undefined ? this.cursors.encode(scope, bind, [last.occurred_at, last.id]) : null;
      if (record !== null) await record(trx, rows.length);
      return { items: rows.map(auditView), page: { nextCursor, limit: q.limit } };
    });
  }
}
