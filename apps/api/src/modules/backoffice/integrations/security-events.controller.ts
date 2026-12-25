// /admin/v1/security-events, /summary, /{securityEventId} — operationId adminListSecurityEvents, adminGetSecuritySummary,
// adminGetSecurityEvent (A-16 Güvenlik olayları; ADM-12; LOG-01, LOG-02, LOG-03). Yalnız admin; salt okunur. Kaynak maskeli görünümdür
// (0082 `v_admin_security_event`): IP'nin son parçası ve adres özetinin kendisi panel rolüne hiç gelmez. Sorgu ve tek olayın açılması
// denetim kaydına aynı transaction'da yazılır; özet yalnız sayıdır, yazılmaz.
import { Controller, Get, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { AdminPrincipal } from '../../../platform/admin-access.js';
import { AuditRecorder } from '../../../platform/audit.js';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { SECURITY_CATEGORIES, SECURITY_EVENT_TYPES, type SecurityCategory, securityCategory, securityTypesOf } from '../../../platform/security-event-types.js';
import type { ActorKind, Severity } from '../../../platform/security-events.js';
import { DATABASE } from '../../../platform/tokens.js';
import {
  ADMIN_CURSORS, cursorQuery, dateTimeQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, patternQuery, queryError, text, uuidQuery,
} from '../admin-paging.js';

type Category = SecurityCategory | 'other';
type Decision = 'allow' | 'deny' | 'error';

export interface SecurityEventView {
  id: string;
  occurredAt: string;
  type: string;
  category: Category;
  severity: Severity;
  decision: Decision | null;
  reasonCode: string | null;
  actor: { kind: ActorKind | null; id: string | null };
  subjectKey: string | null;
  route: string | null;
  requestId: string | null;
  peerIpMasked: string | null;
  declaredIpMasked: string | null;
  details: Record<string, unknown> | null;
}

interface Row {
  id: string;
  occurred_at: string;
  event_type: string;
  severity: Severity;
  decision: Decision | null;
  reason_code: string | null;
  actor_kind: ActorKind | null;
  actor_id: string | null;
  subject_key: string | null;
  route: string | null;
  request_id: string | null;
  peer_ip_masked: string | null;
  declared_ip_masked: string | null;
  details: Record<string, unknown> | null;
}

interface Filters {
  category?: Category;
  type?: string;
  minSeverity?: Severity;
  decision?: Decision;
  actorId?: string;
  subjectKey?: string;
  requestId?: string;
  from: Date;
  to: Date;
}

const SEVERITIES: readonly Severity[] = ['info', 'low', 'medium', 'high', 'critical'];
const CATEGORIES: readonly Category[] = [...SECURITY_CATEGORIES, 'other'];
const DECISIONS: readonly Decision[] = ['allow', 'deny', 'error'];
const DAYS = ['1', '7', '30'] as const;
const DAY_MS = 86_400_000;
const MAX_RANGE_MS = 31 * DAY_MS;
const TOP_TYPES = 8;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const COLUMNS = sql`id, to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS occurred_at, event_type, severity, decision,
  reason_code, actor_kind, actor_id, subject_key, route, request_id, peer_ip_masked, declared_ip_masked, details`;

function principal(req: Request): AdminPrincipal {
  const p = req.admin ?? null;
  if (p === null) throw new ProblemException(Problems.unauthenticated());
  return p;
}

function view(r: Row): SecurityEventView {
  return {
    id: r.id,
    occurredAt: r.occurred_at,
    type: r.event_type,
    category: securityCategory(r.event_type),
    severity: r.severity,
    decision: r.decision,
    reasonCode: r.reason_code,
    actor: { kind: r.actor_kind, id: r.actor_id },
    subjectKey: r.subject_key,
    route: r.route,
    requestId: r.request_id,
    peerIpMasked: r.peer_ip_masked,
    declaredIpMasked: r.declared_ip_masked,
    details: r.details,
  };
}

function parse(raw: Record<string, unknown>): { filters: Filters; limit: number; cursor: string | undefined } {
  const errors: FieldError[] = [];
  const category = enumQuery(raw, 'category', CATEGORIES, errors);
  const type = patternQuery(raw, 'type', /^(?=.{3,80}$)[a-z_]+(\.[a-z_]+)+$/, errors);
  const minSeverity = enumQuery(raw, 'minSeverity', SEVERITIES, errors);
  const decision = enumQuery(raw, 'decision', DECISIONS, errors);
  const actorId = uuidQuery(raw, 'actorId', errors);
  const subjectKey = patternQuery(raw, 'subjectKey', /^[0-9a-f]{16}$/, errors);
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
  return {
    filters: {
      ...(category === undefined ? {} : { category }),
      ...(type === undefined ? {} : { type }),
      ...(minSeverity === undefined ? {} : { minSeverity }),
      ...(decision === undefined ? {} : { decision }),
      ...(actorId === undefined ? {} : { actorId }),
      ...(subjectKey === undefined ? {} : { subjectKey }),
      ...(requestId === undefined ? {} : { requestId }),
      from,
      to,
    },
    limit,
    cursor,
  };
}

/** Süzgeçlerin sabit sıralı özeti: imleç buna bağlıdır, denetim kaydına da bu yazılır. */
function recorded(f: Filters): Record<string, string | null> {
  return {
    category: f.category ?? null,
    eventType: f.type ?? null,
    minSeverity: f.minSeverity ?? null,
    decision: f.decision ?? null,
    actorId: f.actorId ?? null,
    subjectKey: f.subjectKey ?? null,
    requestId: f.requestId ?? null,
    from: f.from.toISOString(),
    to: f.to.toISOString(),
  };
}

function conditions(f: Filters, after: [string, string] | null): RawBuilder<unknown>[] {
  const c: RawBuilder<unknown>[] = [sql`occurred_at >= ${f.from}`, sql`occurred_at < ${f.to}`];
  if (f.category === 'other') c.push(sql`event_type <> ALL (${Object.keys(SECURITY_EVENT_TYPES)}::text[])`);
  else if (f.category !== undefined) c.push(sql`event_type = ANY (${securityTypesOf(f.category)}::text[])`);
  if (f.type !== undefined) c.push(sql`event_type = ${f.type}`);
  if (f.minSeverity !== undefined) c.push(sql`severity = ANY (${SEVERITIES.slice(SEVERITIES.indexOf(f.minSeverity))}::text[])`);
  if (f.decision !== undefined) c.push(sql`decision = ${f.decision}`);
  if (f.actorId !== undefined) c.push(sql`actor_id = ${f.actorId}::uuid`);
  if (f.subjectKey !== undefined) c.push(sql`subject_key = ${f.subjectKey}`);
  if (f.requestId !== undefined) c.push(sql`request_id = ${f.requestId}`);
  if (after !== null) c.push(sql`(occurred_at, id) < (${after[0]}::timestamptz, ${after[1]}::uuid)`);
  return c;
}

@Controller('admin/v1/security-events')
export class SecurityEventsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly audit: AuditRecorder,
  ) {}

  @Get()
  @AllowedQuery('category', 'type', 'minSeverity', 'decision', 'actorId', 'subjectKey', 'requestId', 'from', 'to', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const { filters, limit, cursor } = parse(raw);
    const scope = 'adminListSecurityEvents';
    const bind = JSON.stringify(Object.values(recorded(filters)));
    let after: [string, string] | null = null;
    if (cursor !== undefined) {
      const keys = this.cursors.decode(scope, bind, cursor);
      const [at, id] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      after = [at, id];
    }
    const out = await this.db.transaction().execute(async (trx) => {
      const r = await sql<Row>`SELECT ${COLUMNS} FROM platform.v_admin_security_event WHERE ${sql.join(conditions(filters, after), sql` AND `)}
        ORDER BY v_admin_security_event.occurred_at DESC, id DESC LIMIT ${limit + 1}`.execute(trx);
      const rows = r.rows.slice(0, limit);
      const last = rows.at(-1);
      const nextCursor = r.rows.length > limit && last !== undefined ? this.cursors.encode(scope, bind, [last.occurred_at, last.id]) : null;
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.security_event.queried',
        object: { type: 'security_event' },
        outcome: 'success',
        after: { ...recorded(filters), returned: rows.length },
      });
      return { items: rows.map(view), page: { nextCursor, limit } };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }

  @Get('summary')
  @AllowedQuery('days')
  async summary(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const days = Number(enumQuery(raw, 'days', DAYS, errors) ?? '7');
    if (errors.length > 0) throw fail(errors);
    const now = new Date();
    // Son `days` İstanbul günü, bugün dahil. "Son 24 saat" gece yarısını aşabilir; tarama en az 24 saat geriye gider.
    const { rows } = await sql<{ day: string; event_type: string; severity: Severity; in_days: boolean; total: number; denied: number; last_24h: number; last_at: Date }>`
      WITH w AS (SELECT ((${now}::timestamptz AT TIME ZONE 'Europe/Istanbul')::date - (${days - 1})::int) AS first_day)
      SELECT to_char(e.occurred_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD') AS day, e.event_type, e.severity,
             (e.occurred_at AT TIME ZONE 'Europe/Istanbul')::date >= w.first_day AS in_days,
             count(*)::int AS total, count(*) FILTER (WHERE e.decision = 'deny')::int AS denied,
             count(*) FILTER (WHERE e.occurred_at > ${now}::timestamptz - interval '24 hours')::int AS last_24h, max(e.occurred_at) AS last_at
        FROM platform.v_admin_security_event e, w
       WHERE e.occurred_at >= least(w.first_day::timestamp AT TIME ZONE 'Europe/Istanbul', ${now}::timestamptz - interval '24 hours') AND e.occurred_at <= ${now}
       GROUP BY 1, 2, 3, 4`.execute(this.db);

    const inDays = rows.filter((r) => r.in_days);
    const sum = (of: readonly { total: number }[]): number => of.reduce((n, r) => n + r.total, 0);
    const types = new Map<string, { total: number; lastAt: Date }>();
    for (const r of inDays) {
      const t = types.get(r.event_type);
      types.set(r.event_type, { total: (t?.total ?? 0) + r.total, lastAt: t === undefined || r.last_at > t.lastAt ? r.last_at : t.lastAt });
    }
    // İstanbul UTC+3, yaz saati yok: gün aritmetiği 24 saatlik adımdır.
    const today = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(now)}T00:00:00Z`);
    const dayList = Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10));
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      generatedAt: now.toISOString(),
      days,
      total: sum(inDays),
      bySeverity: Object.fromEntries(SEVERITIES.map((s) => [s, sum(inDays.filter((r) => r.severity === s))])),
      byCategory: CATEGORIES.map((category) => {
        const own = rows.filter((r) => securityCategory(r.event_type) === category);
        const within = own.filter((r) => r.in_days);
        return { category, total: sum(within), denied: within.reduce((n, r) => n + r.denied, 0), last24h: own.reduce((n, r) => n + r.last_24h, 0) };
      }),
      byDay: dayList.map((day) => {
        const own = inDays.filter((r) => r.day === day);
        return { day, total: sum(own), important: sum(own.filter((r) => r.severity === 'high' || r.severity === 'critical')) };
      }),
      topTypes: [...types]
        .sort(([a, x], [b, y]) => y.total - x.total || a.localeCompare(b))
        .slice(0, TOP_TYPES)
        .map(([type, t]) => ({ type, category: securityCategory(type), total: t.total, lastAt: t.lastAt.toISOString() })),
    };
  }

  @Get(':securityEventId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('securityEventId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const out = await this.db.transaction().execute(async (trx) => {
      const r = await sql<Row>`SELECT ${COLUMNS} FROM platform.v_admin_security_event WHERE id = ${id}::uuid LIMIT 1`.execute(trx);
      const row = r.rows[0];
      if (!row) return null;
      const n = await sql<{ actor: number; subject: number; request: number }>`
        SELECT count(*) FILTER (WHERE actor_id = ${row.actor_id}::uuid)::int AS actor, count(*) FILTER (WHERE subject_key = ${row.subject_key}::text)::int AS subject,
               count(*) FILTER (WHERE request_id = ${row.request_id}::text)::int AS request
          FROM platform.v_admin_security_event
         WHERE occurred_at BETWEEN ${row.occurred_at}::timestamptz - interval '7 days' AND ${row.occurred_at}::timestamptz + interval '7 days' AND id <> ${id}::uuid`.execute(trx);
      const related = n.rows[0];
      await this.audit.record(trx, {
        actor: { kind: 'admin', id: p.adminId, roles: p.roles },
        action: 'backoffice.security_event.viewed',
        object: { type: 'security_event', id },
        outcome: 'success',
      });
      return { event: view(row), related: { sameActor: related?.actor ?? 0, sameSubject: related?.subject ?? 0, sameRequest: related?.request ?? 0 } };
    });
    if (out === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return out;
  }
}
