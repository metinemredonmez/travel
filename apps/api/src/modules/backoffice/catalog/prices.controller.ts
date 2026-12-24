// /admin/v1/places/{placeId}/price-observations*, /admin/v1/price-observations/{id} — operationId
// adminListPriceObservations, adminCreatePriceObservation, adminRetractPriceObservation (A-03; ADM-01 AC2).
//
// Fiyat gözlemi taslağın parçası değildir: tarihli ve kaynaklı kayıttır, değiştirilmez; hata geri çekilip yeni kayıtla
// düzeltilir. Yayımlanmamış ünitenin fiyatı, ünite yayımlanana kadar sitede görünmez (0072 `v_current_price`).
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, fail, invalidCursor, limitQuery, pathId } from '../admin-paging.js';
import { CatalogDrafts, catalogFailure, principal, requestMeta } from './catalog-drafts.js';
import { isoDate, observedAt, type ObservationSource, type SubjectType } from './place-document.js';

interface PriceInput {
  subjectType: SubjectType;
  subjectId: string;
  amountKurus: number;
  basis: 'per_unit_night' | 'per_person' | 'per_person_night' | 'per_group';
  dayType: 'weekday' | 'weekend' | 'holiday' | 'any';
  validFrom: string;
  validTo: string;
  minNights?: number | null;
  observedAt: string;
  source: ObservationSource;
}

interface PriceRow {
  id: string;
  subject_type: SubjectType;
  subject_id: string;
  subject_name: string | null;
  amount_kurus: string;
  basis: PriceInput['basis'];
  day_type: PriceInput['dayType'];
  valid_from: string;
  valid_to: string;
  min_nights: number | null;
  observed_at: Date;
  source: ObservationSource;
  observed_by: string;
  observed_by_name: string;
  retracted_at: Date | null;
  created_at: Date;
  created_key: string;
}

const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller('admin/v1')
export class PricesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('places/:placeId/price-observations')
  @AllowedQuery('cursor', 'limit')
  async list(@Param('placeId') rawId: string, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    if ((await this.drafts.view(id)) === null) throw new ProblemException(Problems.notFound());
    let where: RawBuilder<unknown> = sql`o.root_place_id = ${id}::uuid`;
    if (cursor !== undefined) {
      const keys = this.cursors.decode('adminListPriceObservations', id, cursor);
      const [at, last] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof last !== 'string' || !UUID.test(last)) throw invalidCursor();
      where = sql`${where} AND (o.created_at, o.id) < (${at}::timestamptz, ${last}::uuid)`;
    }
    const rows = await this.rows(where, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? this.cursors.encode('adminListPriceObservations', id, [last.created_key, last.id]) : null;
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(view), page: { nextCursor, limit } };
  }

  @Post('places/:placeId/price-observations')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: PriceInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const from = isoDate(body.validFrom, '/validFrom', errors);
    const to = isoDate(body.validTo, '/validTo', errors);
    const at = observedAt(body.observedAt, '/observedAt', errors);
    if (errors.length === 0) {
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (days < 0) errors.push({ pointer: '/validTo', code: 'invariant', detail: 'Bitiş, başlangıçtan önce olamaz.' });
      else if (days > 730) errors.push({ pointer: '/validTo', code: 'max', detail: 'Bir fiyat en fazla iki yıl için girilir.' });
    }
    if (body.basis === 'per_unit_night' && body.subjectType !== 'unit') {
      errors.push({ pointer: '/basis', code: 'invariant', detail: 'Birim başına gecelik fiyat yalnız birim için girilir.' });
    }
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    try {
      const price = await this.db.transaction().execute(async (trx) => {
        const r = await sql<{ id: string }>`SELECT catalog.admin_add_price(${p.sessionId}::uuid, ${id}::uuid, ${body.subjectType}, ${body.subjectId}::uuid,
              ${body.amountKurus}::bigint, ${body.basis}, ${body.dayType}, ${from}::date, ${to}::date, ${body.minNights ?? null}::smallint,
              ${at}::timestamptz, ${body.source}, ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
        return (await this.rows(sql`o.id = ${r.rows[0]?.id ?? null}::uuid`, 1, trx))[0];
      });
      if (price === undefined) throw new Error('Fiyat gözlemi okunamadı');
      res.setHeader('Cache-Control', 'private, no-store');
      return view(price);
    } catch (err) {
      throw await this.failure(err, req, 'catalog.price.create', { type: 'place', id });
    }
  }

  @Delete('price-observations/:priceObservationId')
  @HttpCode(204)
  @AllowedQuery()
  async retract(@Req() req: Request, @Param('priceObservationId') rawId: string): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    try {
      await this.db.transaction().execute((trx) =>
        sql`SELECT catalog.admin_retract_price(${p.sessionId}::uuid, ${id}::uuid, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx),
      );
    } catch (err) {
      throw await this.failure(err, req, 'catalog.price.retract', { type: 'price_observation', id });
    }
  }

  private async failure(err: unknown, req: Request, action: string, object: { type: string; id: string }): Promise<unknown> {
    const f = catalogFailure(err);
    if (f.kind !== 'problem') return err;
    if (f.denied) await this.drafts.denied(principal(req), action, object, f.init.code);
    return new ProblemException(f.init);
  }

  /** Öğe adı taslaktan (yeni ad henüz yayımlanmamış olabilir); taslaktan çıkmışsa kayıttaki ad. */
  private async rows(where: RawBuilder<unknown>, limit: number, db: Db = this.db): Promise<PriceRow[]> {
    const r = await sql<PriceRow>`
      SELECT o.id, o.subject_type, coalesce(o.unit_id, o.experience_id, o.place_id) AS subject_id,
             coalesce((SELECT x ->> 'name' FROM catalog.place_draft d,
                         jsonb_array_elements(d.document -> CASE o.subject_type WHEN 'unit' THEN 'units' ELSE 'experiences' END) x
                        WHERE d.place_id = o.root_place_id AND o.subject_type <> 'place'
                          AND x ->> 'id' = coalesce(o.unit_id, o.experience_id)::text),
                      (SELECT u.name FROM catalog.unit u WHERE u.id = o.unit_id),
                      (SELECT e.name FROM catalog.experience e WHERE e.id = o.experience_id)) AS subject_name,
             o.amount_kurus, o.basis, o.day_type, o.valid_from::text AS valid_from, o.valid_to::text AS valid_to, o.min_nights,
             o.observed_at, o.source, o.observed_by_admin_id AS observed_by,
             (SELECT a.display_name FROM identity.admin_user a WHERE a.id = o.observed_by_admin_id) AS observed_by_name,
             o.superseded_at AS retracted_at, o.created_at,
             to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_key
        FROM catalog.price_observation o WHERE ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT ${limit}`.execute(db);
    return r.rows;
  }
}

function view(r: PriceRow) {
  return {
    id: r.id,
    subjectType: r.subject_type,
    subjectId: r.subject_id,
    amountKurus: Number(r.amount_kurus),
    basis: r.basis,
    dayType: r.day_type,
    validFrom: r.valid_from,
    validTo: r.valid_to,
    minNights: r.min_nights,
    observedAt: r.observed_at.toISOString(),
    source: r.source,
    observedBy: r.observed_by,
    observedByName: r.observed_by_name,
    subjectName: r.subject_name,
    retractedAt: r.retracted_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
  };
}
