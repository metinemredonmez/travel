// /admin/v1/outbound-links* — operationId adminListOutboundLinks, adminCreateOutboundLink, adminUpdateOutboundLink,
// adminDeleteOutboundLink (A-13 ve tesis ayrıntısındaki sekme; ADM-05).
//
// Hedef yalnız onaylı alan adına gider (EXT-01); kural fonksiyonda, tablo kısıtında ve yönlendirmede ayrı ayrı aranır.
// Kanal bağlantıları (WhatsApp, Instagram, web sitesi) iletişim bilgisinden gelir ve buradan değişmez.
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { withTracking } from '../../../platform/outbound-target.js';
import { type FieldError } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { versionQuery } from '../catalog/children.controller.js';
import { foldSearch, requiredText } from '../catalog/place-document.js';
import { searchQuery } from '../catalog/places.controller.js';
import { assertTarget, ISO_US, runOutbound, UUID } from './outbound-command.js';

type LinkView = Schemas['AdminOutboundLink'];
const STATES: readonly LinkView['state'][] = [
  'live',
  'disabled',
  'domain_revoked',
  'domain_not_approved',
  'partner_paused',
  'partner_domain',
  'product_inactive',
  'place_hidden',
  'source_hidden',
];

interface LinkRow {
  id: string;
  place_id: string;
  place_name: string;
  experience_id: string | null;
  experience_name: string | null;
  contact_channel_id: string | null;
  channel_type: LinkView['channelType'];
  provider_product_id: string | null;
  kind: LinkView['kind'];
  partner_id: string | null;
  partner_name: string | null;
  tracking_query: string | null;
  label: string | null;
  url: string;
  allowed_domain: string;
  disclosure: string | null;
  status: string;
  state: LinkView['state'];
  clicks_30d: number;
  clicks_total: number;
  created_at: Date;
  updated_at: Date;
  version: number;
  created_key: string;
}

const view = (r: LinkRow): LinkView => ({
  id: r.id,
  placeId: r.place_id,
  placeName: r.place_name,
  experienceId: r.experience_id,
  experienceName: r.experience_name,
  kind: r.kind,
  source: r.contact_channel_id === null ? 'manual' : 'channel',
  channelType: r.channel_type,
  providerProductId: r.provider_product_id,
  partnerId: r.partner_id,
  partnerName: r.partner_name,
  label: r.label,
  url: r.url,
  targetUrl: URL.canParse(r.url) ? withTracking(new URL(r.url), r.tracking_query).href : r.url,
  allowedDomain: r.allowed_domain,
  disclosure: r.disclosure,
  active: r.status === 'active',
  state: r.state,
  clicks30d: r.clicks_30d,
  clicksTotal: r.clicks_total,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  version: r.version,
});

const PLACE_NAME = sql<string>`coalesce(d.document ->> 'name', v.place_name)`;
const SEARCH_KEY = FOLD_SQL(sql`concat_ws(' ', ${PLACE_NAME}, v.experience_name, v.partner_name, v.label, v.url_host)`);

@Controller('admin/v1/outbound-links')
export class OutboundLinksController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery('placeId', 'kind', 'partnerId', 'state', 'source', 'q', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const placeId = uuidQuery(raw, 'placeId', errors);
    const kind = enumQuery(raw, 'kind', ['direct', 'affiliate'] as const, errors);
    const partnerId = uuidQuery(raw, 'partnerId', errors);
    const state = enumQuery(raw, 'state', STATES, errors);
    const source = enumQuery(raw, 'source', ['channel', 'manual'] as const, errors);
    const q = searchQuery(raw, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);

    const bind = JSON.stringify([placeId ?? null, kind ?? null, partnerId ?? null, state ?? null, source ?? null, q ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (placeId !== undefined) conds.push(sql`v.place_id = ${placeId}::uuid`);
    if (kind !== undefined) conds.push(sql`v.kind = ${kind}`);
    if (partnerId !== undefined) conds.push(sql`v.partner_id = ${partnerId}::uuid`);
    if (state !== undefined) conds.push(sql`v.state = ${state}`);
    if (source !== undefined) conds.push(source === 'channel' ? sql`v.contact_channel_id IS NOT NULL` : sql`v.contact_channel_id IS NULL`);
    if (q !== undefined) conds.push(sql`${SEARCH_KEY} LIKE ${`%${likePrefix(foldSearch(q))}`}`);
    if (cursor !== undefined) {
      const [at, id, extra] = this.cursors.decode('adminListOutboundLinks', bind, cursor) ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      conds.push(sql`(v.created_at, v.id) < (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.rows(sql.join(conds, sql` AND `), limit + 1, this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListOutboundLinks', bind, [last.created_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['OutboundLinkInput'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const label = requiredText(body.label, '/label', 'Bağlantı adı', 1, 60, errors);
    if ((body.placeId === undefined) === (body.experienceId === undefined)) {
      errors.push({ pointer: '/placeId', code: 'invariant', detail: 'Tesis ya da aktiviteden tam biri seçilmelidir.' });
    }
    if (body.kind === 'affiliate' && body.partnerId === undefined) errors.push({ pointer: '/partnerId', code: 'required', detail: 'Affiliate bağlantıda partner zorunludur.' });
    if (body.kind === 'direct' && body.partnerId !== undefined) errors.push({ pointer: '/partnerId', code: 'invariant', detail: 'Doğrudan bağlantının partneri olmaz.' });
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.link.create',
        object: { type: 'outbound_link' },
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT outbound.admin_create_link(${p.sessionId}::uuid, ${body.placeId ?? null}::uuid, ${body.experienceId ?? null}::uuid,
                ${body.kind}, ${body.partnerId ?? null}::uuid, ${label}, ${body.url}, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          return this.checked(r.rows[0]?.id ?? '', trx);
        },
      },
      res,
    );
  }

  @Patch(':linkId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('linkId') rawId: string, @Body() body: Schemas['OutboundLinkPatch'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const label = body.label === undefined ? null : requiredText(body.label, '/label', 'Bağlantı adı', 1, 60, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.link.update',
        object: { type: 'outbound_link', id },
        current: () => this.find(id, this.db),
        work: async (trx) => {
          await sql`SELECT outbound.admin_update_link(${p.sessionId}::uuid, ${id}::uuid, ${label}, ${body.url ?? null}, ${body.active ?? null}::boolean,
                ${body.version}::int, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.checked(id, trx);
        },
      },
      res,
    );
  }

  @Delete(':linkId')
  @HttpCode(204)
  @AllowedQuery('version')
  async remove(@Req() req: Request, @Param('linkId') rawId: string, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const version = versionQuery(raw);
    const m = requestMeta();
    await runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.link.delete',
        object: { type: 'outbound_link', id },
        current: () => this.find(id, this.db),
        work: async (trx) => {
          await sql`SELECT outbound.admin_delete_link(${p.sessionId}::uuid, ${id}::uuid, ${version}::int, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
        },
      },
      res,
    );
  }

  private async rows(where: RawBuilder<unknown>, limit: number, db: Db): Promise<LinkRow[]> {
    const { rows } = await sql<LinkRow>`
      SELECT v.id, v.place_id, ${PLACE_NAME} AS place_name, v.experience_id, v.experience_name, v.contact_channel_id, v.channel_type, v.provider_product_id, v.kind,
             v.partner_id, v.partner_name, v.tracking_query, v.label, v.url, v.allowed_domain, v.disclosure, v.status, v.state, v.clicks_30d,
             v.clicks_total, v.created_at, v.updated_at, v.version, to_char(v.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
        FROM outbound.v_admin_link v LEFT JOIN catalog.place_draft d ON d.place_id = v.place_id
       WHERE ${where} ORDER BY v.created_at DESC, v.id DESC LIMIT ${limit}`.execute(db);
    return rows;
  }

  private async find(id: string, db: Db): Promise<LinkView | null> {
    const [row] = await this.rows(sql`v.id = ${id}::uuid`, 1, db);
    return row === undefined ? null : view(row);
  }

  private async checked(id: string, db: Db): Promise<LinkView> {
    const link = await this.find(id, db);
    if (link === null) throw new Error('Bağlantı okunamadı');
    assertTarget(link.url, link.allowedDomain);
    return link;
  }
}
