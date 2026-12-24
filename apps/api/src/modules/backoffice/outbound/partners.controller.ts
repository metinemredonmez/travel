// /admin/v1/affiliate-partners* — operationId adminListPartners, adminCreatePartner, adminUpdatePartner (A-13; ADM-05).
//
// Yalnız admin yazar. Yeni alan adı onay bekler (dört göz, AZ-04); takip parametresi (affiliate kimliği) sır değildir ve
// yönlendirmede eklenir. Komisyon ve rezervasyon tutarı partnerin kendi panelindedir: burada yalnız tıklama sayısı var.
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, fail, invalidCursor, limitQuery, pathId } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { foldSearch, requiredText } from '../catalog/place-document.js';
import { runOutbound, UUID } from './outbound-command.js';

interface PartnerRow {
  id: string;
  name: string;
  disclosure_text: string;
  status: string;
  terms_reviewed_at: Date | null;
  tracking_query: string | null;
  version: number;
  domains: Schemas['AffiliatePartner']['domains'];
  active_links: number;
  clicks_30d: number;
  name_key: string;
}

const NAME_KEY = FOLD_SQL(sql`v.name`);
const view = (r: PartnerRow): Schemas['AffiliatePartner'] => ({
  id: r.id,
  name: r.name,
  domains: r.domains,
  disclosure: r.disclosure_text,
  trackingQuery: r.tracking_query,
  active: r.status === 'active',
  termsReviewedAt: r.terms_reviewed_at?.toISOString() ?? null,
  activeLinkCount: r.active_links,
  clicks30d: r.clicks_30d,
  version: r.version,
});

/** Partnerin iç kodu addan türetilir (`GetYourGuide TR` → `getyourguide_tr`); aynı ad ikinci kez eklenemez. */
export function partnerCode(name: string): string {
  return foldSearch(name)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 30)
    .replace(/_+$/, '');
}

@Controller('admin/v1/affiliate-partners')
export class PartnersController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery('cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    let after = sql`TRUE`;
    if (cursor !== undefined) {
      const [key, id, extra] = this.cursors.decode('adminListPartners', '', cursor) ?? [];
      if (typeof key !== 'string' || typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      after = sql`(${NAME_KEY}, v.id) > (${key}, ${id}::uuid)`;
    }
    const { rows } = await sql<PartnerRow>`SELECT v.*, ${NAME_KEY} AS name_key FROM outbound.v_admin_partner v
       WHERE ${after} ORDER BY ${NAME_KEY}, v.id LIMIT ${limit + 1}`.execute(this.db);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListPartners', '', [last.name_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['AffiliatePartnerInput'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const name = requiredText(body.name, '/name', 'Partner adı', 2, 60, errors);
    const disclosure = requiredText(body.disclosure, '/disclosure', 'Açıklama metni', 10, 200, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.partner.create',
        object: { type: 'affiliate_partner' },
        domainPointer: '/allowedDomains',
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT outbound.admin_create_partner(${p.sessionId}::uuid, ${partnerCode(name)}, ${name}, ${disclosure},
                ${body.trackingQuery ?? null}, ${body.allowedDomains}::text[], ${body.active ?? false}::boolean, ${body.termsReviewed ?? false}::boolean,
                ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          return this.required(r.rows[0]?.id ?? '', trx);
        },
      },
      res,
    );
  }

  @Patch(':partnerId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('partnerId') rawId: string, @Body() body: Schemas['AffiliatePartnerPatch'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const name = body.name === undefined ? null : requiredText(body.name, '/name', 'Partner adı', 2, 60, errors);
    const disclosure = body.disclosure === undefined ? null : requiredText(body.disclosure, '/disclosure', 'Açıklama metni', 10, 200, errors);
    if (errors.length > 0) throw fail(errors);
    // null: parametre kaldırılır (boş metin); alan hiç yoksa değişmez.
    const tracking = body.trackingQuery === undefined ? null : (body.trackingQuery ?? '');
    const m = requestMeta();
    return runOutbound(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.partner.update',
        object: { type: 'affiliate_partner', id },
        domainPointer: '/allowedDomains',
        current: () => this.find(id),
        work: async (trx) => {
          await sql`SELECT outbound.admin_update_partner(${p.sessionId}::uuid, ${id}::uuid, ${name}, ${disclosure}, ${tracking},
                ${body.allowedDomains ?? null}::text[], ${body.active ?? null}::boolean, ${body.termsReviewed ?? false}::boolean, ${body.version}::int,
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.required(id, trx);
        },
      },
      res,
    );
  }

  private async find(id: string, db: Db = this.db): Promise<Schemas['AffiliatePartner'] | null> {
    const { rows } = await sql<PartnerRow>`SELECT v.* FROM outbound.v_admin_partner v WHERE v.id = ${id}::uuid`.execute(db);
    return rows[0] === undefined ? null : view(rows[0]);
  }

  private async required(id: string, db: Db): Promise<Schemas['AffiliatePartner']> {
    const found = await this.find(id, db);
    if (found === null) throw new Error('Partner okunamadı');
    return found;
  }
}
