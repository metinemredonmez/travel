// /admin/v1/outbound-domains*, /admin/v1/outbound-domain-requests* — operationId adminListOutboundDomains,
// adminRevokeOutboundDomain, adminListDomainRequests, adminRequestDomain, adminApproveDomainRequest, adminRejectDomainRequest,
// adminWithdrawDomainRequest (A-13 Alan adları; ADM-05).
//
// İzinli listeye giriş dört gözle (AZ-04, BUS-01): isteyen ve onaylayan farklı kişidir; kural 0075 fonksiyonunda ve tablo
// kısıtında. İptal güvenli yöndür, tek kişiyle yapılır; bir alan adı çok bağlantı kapatabildiği için yeniden doğrulama ister.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, reasonText } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { searchQuery } from '../catalog/places.controller.js';
import { ISO_US, runOutbound, UUID } from './outbound-command.js';

type DomainView = Schemas['OutboundDomain'];
type RequestView = Schemas['DomainRequest'];
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

interface DomainRow {
  domain: string;
  purpose: DomainView['purpose'];
  state: DomainView['state'];
  added_by_name: string;
  approved_by_name: string | null;
  created_at: Date;
  revoked_at: Date | null;
  active_links: number;
  partners: DomainView['partners'];
}
interface RequestRow {
  id: string;
  domain: string;
  purpose: RequestView['purpose'];
  status: RequestView['status'];
  partner_id: string | null;
  partner_name: string | null;
  note: string | null;
  requested_by_admin_id: string;
  requested_by_name: string;
  requested_at: Date;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  requested_key: string;
}

const domainView = (r: DomainRow): DomainView => ({
  domain: r.domain,
  purpose: r.purpose,
  state: r.state,
  addedByName: r.added_by_name,
  approvedByName: r.approved_by_name,
  createdAt: r.created_at.toISOString(),
  revokedAt: r.revoked_at?.toISOString() ?? null,
  activeLinkCount: r.active_links,
  partners: r.partners,
});
const requestView = (r: RequestRow): RequestView => ({
  id: r.id,
  domain: r.domain,
  purpose: r.purpose,
  status: r.status,
  partnerId: r.partner_id,
  partnerName: r.partner_name,
  note: r.note,
  requestedBy: r.requested_by_admin_id,
  requestedByName: r.requested_by_name,
  requestedAt: r.requested_at.toISOString(),
  decidedByName: r.decided_by_name,
  decidedAt: r.decided_at?.toISOString() ?? null,
  decisionNote: r.decision_note,
});

@Controller('admin/v1')
export class OutboundDomainsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('outbound-domains')
  @AllowedQuery('q', 'purpose', 'state', 'cursor', 'limit')
  async domains(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const q = searchQuery(raw, errors)?.toLowerCase();
    const purpose = enumQuery(raw, 'purpose', ['direct', 'affiliate', 'both', 'channel'] as const, errors);
    const state = enumQuery(raw, 'state', ['approved', 'revoked', 'not_approved'] as const, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([q ?? null, purpose ?? null, state ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (q !== undefined) conds.push(sql`v.domain LIKE ${`%${likePrefix(q)}`}`);
    if (purpose !== undefined) conds.push(sql`v.purpose = ${purpose}`);
    if (state !== undefined) conds.push(sql`v.state = ${state}`);
    if (cursor !== undefined) {
      const [after, extra] = this.cursors.decode('adminListOutboundDomains', bind, cursor) ?? [];
      if (typeof after !== 'string' || !DOMAIN.test(after) || extra !== undefined) throw invalidCursor();
      conds.push(sql`v.domain > ${after}`);
    }
    const rows = await this.domainRows(sql.join(conds, sql` AND `), limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListOutboundDomains', bind, [last.domain]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(domainView), page: { nextCursor, limit } };
  }

  @Post('outbound-domains/:domain/revoke')
  @HttpCode(200)
  @AllowedQuery()
  async revoke(@Req() req: Request, @Param('domain') domain: string, @Body() body: Schemas['DomainReasonInput'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    if (domain.length > 253 || !DOMAIN.test(domain)) throw new ProblemException(Problems.notFound());
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 1 });
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.allowed_domain.revoke',
        object: { type: 'allowed_domain' },
        work: async (trx) => {
          await sql`SELECT outbound.admin_revoke_domain(${p.sessionId}::uuid, ${domain}, ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          const [row] = await this.domainRows(sql`v.domain = ${domain}`, 1, trx);
          if (row === undefined) throw new Error('Alan adı okunamadı');
          return domainView(row);
        },
      },
      res,
    );
  }

  @Get('outbound-domain-requests')
  @AllowedQuery('status', 'cursor', 'limit')
  async requests(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['pending', 'approved', 'rejected', 'withdrawn'] as const, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (status !== undefined) conds.push(sql`r.status = ${status}`);
    if (cursor !== undefined) {
      const [at, id, extra] = this.cursors.decode('adminListDomainRequests', bind, cursor) ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      conds.push(sql`(r.requested_at, r.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.requestRows(sql.join(conds, sql` AND `), limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListDomainRequests', bind, [last.requested_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(requestView), page: { nextCursor, limit } };
  }

  @Post('outbound-domain-requests')
  @HttpCode(201)
  @AllowedQuery()
  async request(@Req() req: Request, @Body() body: Schemas['DomainRequestInput'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const note = reasonText(body.note, { pointer: '/note', label: 'Not', min: 0 });
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.allowed_domain.request',
        object: { type: 'domain_request' },
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT outbound.admin_request_domain(${p.sessionId}::uuid, ${body.domain}, ${body.purpose}, ${note},
                ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          return this.requestById(r.rows[0]?.id ?? '', trx);
        },
      },
      res,
    );
  }

  @Post('outbound-domain-requests/:requestId/approve')
  @HttpCode(200)
  @AllowedQuery()
  approve(@Req() req: Request, @Param('requestId') rawId: string, @Body() body: Schemas['DomainNoteInput'], @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'approve', reasonText(body.note, { pointer: '/note', label: 'Not', min: 0 }));
  }

  @Post('outbound-domain-requests/:requestId/reject')
  @HttpCode(200)
  @AllowedQuery()
  reject(@Req() req: Request, @Param('requestId') rawId: string, @Body() body: Schemas['DomainReasonInput'], @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'reject', reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 1 }));
  }

  @Post('outbound-domain-requests/:requestId/withdraw')
  @HttpCode(200)
  @AllowedQuery()
  withdraw(@Req() req: Request, @Param('requestId') rawId: string, @Body() body: Schemas['DomainNoteInput'], @Res({ passthrough: true }) res: Response) {
    return this.decide(req, res, rawId, 'withdraw', reasonText(body.note, { pointer: '/note', label: 'Not', min: 0 }));
  }

  private decide(req: Request, res: Response, rawId: string, action: 'approve' | 'reject' | 'withdraw', note: string | null): Promise<RequestView> {
    const p = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `outbound.allowed_domain.${action === 'approve' ? 'add' : action}`,
        object: { type: 'domain_request', id },
        work: async (trx) => {
          await sql`SELECT outbound.admin_decide_domain(${p.sessionId}::uuid, ${id}::uuid, ${action}, ${note}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.requestById(id, trx);
        },
      },
      res,
    );
  }

  private async domainRows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<DomainRow[]> {
    const { rows } = await sql<DomainRow>`
      SELECT v.domain, v.purpose, v.state, a.display_name AS added_by_name, b.display_name AS approved_by_name, v.created_at, v.revoked_at,
             v.active_links, v.partners
        FROM outbound.v_admin_domain v
        JOIN identity.admin_user a ON a.id = v.added_by_admin_id
        LEFT JOIN identity.admin_user b ON b.id = v.approved_by_admin_id
       WHERE ${where} ORDER BY v.domain LIMIT ${limit}`.execute(db);
    return rows;
  }

  private async requestRows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<RequestRow[]> {
    const { rows } = await sql<RequestRow>`
      SELECT r.id, r.domain, r.purpose, r.status, r.partner_id, pa.name AS partner_name, r.note, r.requested_by_admin_id,
             a.display_name AS requested_by_name, r.requested_at, b.display_name AS decided_by_name, r.decided_at, r.decision_note,
             to_char(r.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS requested_key
        FROM outbound.domain_request r
        JOIN identity.admin_user a ON a.id = r.requested_by_admin_id
        LEFT JOIN identity.admin_user b ON b.id = r.decided_by_admin_id
        LEFT JOIN outbound.v_admin_partner pa ON pa.id = r.partner_id
       WHERE ${where} ORDER BY r.requested_at DESC, r.id DESC LIMIT ${limit}`.execute(db);
    return rows;
  }

  private async requestById(id: string, db: Db): Promise<RequestView> {
    const [row] = await this.requestRows(sql`r.id = ${id}::uuid`, 1, db);
    if (row === undefined) throw new Error('İstek okunamadı');
    return requestView(row);
  }
}
