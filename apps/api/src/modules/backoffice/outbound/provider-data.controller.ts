// /admin/v1/provider-requests/{requestId}, /admin/v1/provider-products, /admin/v1/provider-calls, /admin/v1/provider-bookings —
// operationId adminGetProviderRequest, adminListProviderProducts, adminLinkProviderProduct, adminListProviderCalls,
// adminListProviderBookings (A-23; ADM-18; 0077).
//
// Ürünün adresi istekten alınmaz: veritabanı fonksiyonu sağlayıcının saklanan yanıtından okur (EXT-01).
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { OFFER_PROVIDERS } from '../../../platform/offer-providers.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { FOLD_SQL } from '../catalog/catalog-reads.js';
import { foldSearch, requiredText } from '../catalog/place-document.js';
import { searchQuery } from '../catalog/places.controller.js';
import { assertTarget, ISO_US, UUID } from './outbound-command.js';
import { findRequest, PLACE_NAME, productRows, productView, runProvider } from './provider-command.js';

type CallView = Schemas['ProviderCall'];
type BookingView = Schemas['ProviderBooking'];
const OPERATIONS: readonly CallView['operation'][] = ['destinations', 'search', 'product', 'price', 'bookings'];
const OUTCOMES: readonly CallView['outcome'][] = ['ok', 'not_found', 'auth', 'rejected', 'rate_limited', 'unavailable', 'http_error', 'timeout', 'network', 'bad_response', 'too_large'];
const EVENTS: readonly BookingView['event'][] = ['confirmation', 'rejection', 'amendment', 'cancellation', 'customer_cancellation'];
const REF = /^[A-Za-z0-9_-]{1,80}$/;
const SEARCH_KEY = FOLD_SQL(sql`concat_ws(' ', ${PLACE_NAME}, v.experience_name, v.label, v.product_code)`);

interface CallRow {
  id: string;
  provider: CallView['provider'];
  operation: CallView['operation'];
  environment: CallView['environment'];
  started_at: Date;
  duration_ms: number;
  outcome: CallView['outcome'];
  http_status: number | null;
  items: number | null;
  limit_total: number | null;
  limit_remaining: number | null;
  tracking_id: string | null;
  key: string;
}
interface BookingRow {
  provider: BookingView['provider'];
  event_ref: string;
  event: BookingView['event'];
  product_code: string;
  travel_date: string | null;
  place_id: string | null;
  place_name: string | null;
  happened_at: Date;
  key: string;
}

@Controller('admin/v1')
export class ProviderDataController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('provider-requests/:requestId')
  @AllowedQuery()
  async request(@Param('requestId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<Schemas['ProviderRequest']> {
    const r = await findRequest(this.db, pathId(rawId));
    if (r === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return r;
  }

  @Get('provider-products')
  @AllowedQuery('provider', 'status', 'placeId', 'q', 'cursor', 'limit')
  async products(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const provider = enumQuery(raw, 'provider', OFFER_PROVIDERS, errors);
    const status = enumQuery(raw, 'status', ['active', 'inactive'] as const, errors);
    const placeId = uuidQuery(raw, 'placeId', errors);
    const q = searchQuery(raw, errors);
    const conds: RawBuilder<unknown>[] = [];
    if (provider !== undefined) conds.push(sql`v.provider = ${provider}`);
    if (status !== undefined) conds.push(sql`v.status = ${status}`);
    if (placeId !== undefined) conds.push(sql`v.place_id = ${placeId}::uuid`);
    if (q !== undefined) conds.push(sql`${SEARCH_KEY} LIKE ${`%${likePrefix(foldSearch(q))}`}`);
    return this.page(res, raw, errors, 'adminListProviderProducts', [provider, status, placeId, q], conds, (at, id) => sql`(v.created_at, v.id) < (${at}::timestamptz, ${id}::uuid)`, UUID, async (where, limit) =>
      (await productRows(this.db, where, limit)).map((r) => ({ view: productView(r), key: r.created_key, id: r.id })),
    );
  }

  @Post('provider-products')
  @HttpCode(201)
  @AllowedQuery()
  async link(@Req() req: Request, @Body() body: Schemas['ProviderProductInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['ProviderProduct']> {
    const p = principal(req);
    const errors: FieldError[] = [];
    const label = requiredText(body.label, '/label', 'Bağlantı adı', 1, 60, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    return runProvider(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.provider.link',
        object: { type: 'provider_product' },
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT outbound.admin_link_product(${p.sessionId}::uuid, ${body.requestId}::uuid, ${body.code}, ${body.experienceId ?? null}::uuid,
                ${label}, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          const [row] = await productRows(trx, sql`v.id = ${r.rows[0]?.id ?? ''}::uuid`, 1);
          if (row === undefined) throw new Error('Bağlı ürün okunamadı');
          // Adres sağlayıcının yanıtından gelse de yönlendirmenin ayrıştırıcısından geçmeyen kaydedilmez.
          assertTarget(row.url, new URL(row.url).hostname);
          return productView(row);
        },
      },
      res,
    );
  }

  @Get('provider-calls')
  @AllowedQuery('provider', 'operation', 'outcome', 'cursor', 'limit')
  async calls(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const provider = enumQuery(raw, 'provider', OFFER_PROVIDERS, errors);
    const operation = enumQuery(raw, 'operation', OPERATIONS, errors);
    const outcome = enumQuery(raw, 'outcome', OUTCOMES, errors);
    const conds: RawBuilder<unknown>[] = [];
    if (provider !== undefined) conds.push(sql`c.provider = ${provider}`);
    if (operation !== undefined) conds.push(sql`c.operation = ${operation}`);
    if (outcome !== undefined) conds.push(sql`c.outcome = ${outcome}`);
    return this.page(res, raw, errors, 'adminListProviderCalls', [provider, operation, outcome], conds, (at, id) => sql`(c.started_at, c.id) < (${at}::timestamptz, ${id}::uuid)`, UUID, async (where, limit) => {
      const { rows } = await sql<CallRow>`
        SELECT c.*, to_char(c.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS key
          FROM outbound.provider_call c WHERE ${where} ORDER BY c.started_at DESC, c.id DESC LIMIT ${limit}`.execute(this.db);
      return rows.map((r): { view: CallView; key: string; id: string } => ({
        view: {
          id: r.id,
          provider: r.provider,
          operation: r.operation,
          environment: r.environment,
          startedAt: r.started_at.toISOString(),
          durationMs: r.duration_ms,
          outcome: r.outcome,
          httpStatus: r.http_status,
          items: r.items,
          limitTotal: r.limit_total,
          limitRemaining: r.limit_remaining,
          trackingId: r.tracking_id,
        },
        key: r.key,
        id: r.id,
      }));
    });
  }

  @Get('provider-bookings')
  @AllowedQuery('provider', 'event', 'placeId', 'cursor', 'limit')
  async bookings(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const provider = enumQuery(raw, 'provider', OFFER_PROVIDERS, errors);
    const event = enumQuery(raw, 'event', EVENTS, errors);
    const placeId = uuidQuery(raw, 'placeId', errors);
    const conds: RawBuilder<unknown>[] = [];
    if (provider !== undefined) conds.push(sql`b.provider = ${provider}`);
    if (event !== undefined) conds.push(sql`b.event = ${event}`);
    if (placeId !== undefined) conds.push(sql`b.place_id = ${placeId}::uuid`);
    return this.page(res, raw, errors, 'adminListProviderBookings', [provider, event, placeId], conds, (at, id) => sql`(b.happened_at, b.event_ref) < (${at}::timestamptz, ${id})`, REF, async (where, limit) => {
      const { rows } = await sql<BookingRow>`
        SELECT b.provider, b.event_ref, b.event, b.product_code, b.travel_date::text AS travel_date, b.place_id, coalesce(d.document ->> 'name', p.name) AS place_name, b.happened_at,
               to_char(b.happened_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS key
          FROM outbound.provider_booking b LEFT JOIN catalog.place p ON p.id = b.place_id LEFT JOIN catalog.place_draft d ON d.place_id = b.place_id
         WHERE ${where} ORDER BY b.happened_at DESC, b.event_ref DESC LIMIT ${limit}`.execute(this.db);
      return rows.map((r): { view: BookingView; key: string; id: string } => ({
        view: {
          provider: r.provider,
          eventRef: r.event_ref,
          event: r.event,
          productCode: r.product_code,
          travelDate: r.travel_date,
          placeId: r.place_id,
          placeName: r.place_name,
          happenedAt: r.happened_at.toISOString(),
        },
        key: r.key,
        id: r.event_ref,
      }));
    });
  }

  /** Zaman ve kimlik sıralı ortak sayfalama; imleç uca ve süzgeçlere bağlıdır. */
  private async page<T>(
    res: Response,
    raw: Record<string, unknown>,
    errors: FieldError[],
    op: string,
    filters: (string | undefined)[],
    conds: RawBuilder<unknown>[],
    after: (at: string, id: string) => RawBuilder<unknown>,
    idPattern: RegExp,
    read: (where: RawBuilder<unknown>, limit: number) => Promise<{ view: T; key: string; id: string }[]>,
  ): Promise<{ items: T[]; page: { nextCursor: string | null; limit: number } }> {
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify(filters.map((f) => f ?? null));
    const all = [sql`TRUE`, ...conds];
    if (cursor !== undefined) {
      const [at, id, extra] = this.cursors.decode(op, bind, cursor) ?? [];
      if (typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !idPattern.test(id) || extra !== undefined) throw invalidCursor();
      all.push(after(at, id));
    }
    const rows = await read(sql.join(all, sql` AND `), limit + 1);
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: shown.map((r) => r.view), page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode(op, bind, [last.key, last.id]) : null, limit } };
  }
}
