// /admin/v1/licenses, /admin/v1/places/{placeId}/license* — operationId adminListLicenses, adminGetLicense,
// adminPutLicense, adminListLicenseVerifications, adminVerifyLicense (A-05, A-03; ADM-02, İL-01).
//
// Belge bilgisini veri girişi yazar, KTB sorgusunu başka biri kaydeder (dört göz; BUS-01). Doğrulama yalnız 0072
// fonksiyonuyla; kişi, süre ve kanıt kuralı veritabanında. KTB ekranı otomatik sorgulanmaz: sorgu elle yapılır.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { sql, type RawBuilder } from 'kysely';
import { AuditRecorder } from '../../../platform/audit.js';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, likePrefix, limitQuery, pathId } from '../admin-paging.js';
import { CatalogDrafts, catalogFailure, principal, requestMeta } from './catalog-drafts.js';
import { type AdminLicenseView, CatalogReads, LICENSE_DUE_SOON, LICENSE_STATE, licenseView, type LicenseType, PLACE_FROM, PLACE_NAME_KEY, type PlaceRow } from './catalog-reads.js';
import { normalizeLicenseNumber } from '../../../platform/text.js';
import { foldSearch, observedAt, plainText, readDocument, requiredText, same } from './place-document.js';
import { searchQuery } from './places.controller.js';

interface LicenseInput {
  licenseType: LicenseType;
  licenseNumber: string;
  holderName: string;
  version?: number;
}
interface VerificationInput {
  outcome: 'verified' | 'invalid';
  licenseType: LicenseType;
  licenseNumber: string;
  titleMatch: 'exact' | 'partial' | 'mismatch';
  queriedAt: string;
  evidenceMediaId: string;
  notes?: string;
  licenseVersion: number;
}
interface VerificationRow {
  id: string;
  place_id: string;
  verification_status: 'verified' | 'expired' | 'invalid';
  license_type: LicenseType;
  license_number: string;
  title_match: 'exact' | 'partial' | 'mismatch' | null;
  query_performed_at: Date;
  evidence_media_id: string;
  verified_by: string;
  verified_by_name: string;
  notes: string | null;
  next_due_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

const STATUSES = ['missing', 'unverified', 'verified', 'due_soon', 'expired', 'invalid'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_US = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Listedeki durum: süresi yaklaşan doğrulanmış belge ayrı gösterilir. */
const LIST_STATUS = sql<string>`CASE WHEN ${LICENSE_DUE_SOON} THEN 'due_soon' ELSE ${LICENSE_STATE} END`;
/** Sıra: süresi en yakın olan önce; süresi olmayanlar (girilmemiş, doğrulanmamış, geçersiz) sonra. */
const SORT_AT = sql`coalesce(CASE WHEN ${LICENSE_STATE} IN ('verified', 'expired') THEN m.expires_at END, '9999-01-01T00:00:00Z'::timestamptz)`;

@Controller('admin/v1')
export class LicensesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly reads: CatalogReads,
    private readonly drafts: CatalogDrafts,
    private readonly audit: AuditRecorder,
    private readonly outbox: Outbox,
  ) {}

  @Get('licenses')
  @AllowedQuery('status', 'q', 'cursor', 'limit')
  async list(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', STATUSES, errors);
    const q = searchQuery(raw, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status ?? null, q ?? null]);
    const conds: RawBuilder<unknown>[] = [sql`p.category = 'accommodation' AND p.status <> 'archived'`];
    if (status !== undefined) conds.push(sql`${LIST_STATUS} = ${status}`);
    if (q !== undefined) {
      const number = normalizeLicenseNumber(q);
      const name = sql`${PLACE_NAME_KEY} LIKE ${`%${likePrefix(foldSearch(q))}`}`;
      conds.push(number === '' ? name : sql`(${name} OR d.license ->> 'normalized' LIKE ${`%${likePrefix(number)}`})`);
    }
    if (cursor !== undefined) {
      const keys = this.cursors.decode('adminListLicenses', bind, cursor);
      const [at, id] = keys ?? [];
      if (keys?.length !== 2 || typeof at !== 'string' || !ISO_US.test(at) || typeof id !== 'string' || !UUID.test(id)) throw invalidCursor();
      conds.push(sql`(${SORT_AT}, p.id) > (${at}::timestamptz, ${id}::uuid)`);
    }
    const rows = await this.reads.placeRows(sql.join(conds, sql` AND `), sql`${SORT_AT} ASC, p.id ASC`, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    let nextCursor: string | null = null;
    if (rows.length > limit && last !== undefined) nextCursor = this.cursors.encode('adminListLicenses', bind, [await this.sortKey(last.id), last.id]);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: page.map(listItem), page: { nextCursor, limit } };
  }

  @Get('places/:placeId/license')
  @AllowedQuery()
  async get(@Param('placeId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<AdminLicenseView> {
    const view = await this.view(pathId(rawId));
    if (view === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  @Put('places/:placeId/license')
  @AllowedQuery()
  async put(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: LicenseInput, @Res({ passthrough: true }) res: Response): Promise<AdminLicenseView> {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const licenseNumber = requiredText(body.licenseNumber, '/licenseNumber', 'Belge no', 1, 60, errors);
    const holderName = requiredText(body.holderName, '/holderName', 'Belge sahibi unvanı', 1, 200, errors);
    const normalized = normalizeLicenseNumber(licenseNumber);
    if (errors.length === 0 && normalized === '') errors.push({ pointer: '/licenseNumber', code: 'pattern', detail: 'Belge no harf ya da rakam içermelidir.' });
    if (errors.length > 0) throw fail(errors);
    const next = { licenseType: body.licenseType, licenseNumber, normalized, holderName };
    const view = await this.db.transaction().execute(async (trx) => {
      await sql`SELECT catalog.ensure_place_draft(${id}::uuid)`.execute(trx);
      const r = await sql<{ category: string; status: string; license: typeof next | null; license_version: number }>`
        SELECT p.category, p.status, d.license, d.license_version
          FROM catalog.place_draft d JOIN catalog.place p ON p.id = d.place_id
         WHERE d.place_id = ${id}::uuid FOR UPDATE OF d`.execute(trx);
      const row = r.rows[0];
      if (row === undefined) throw new ProblemException(Problems.notFound());
      if (row.category !== 'accommodation') throw new ProblemException(Problems.invalidState('Belge yalnız konaklama tesisine girilir.'));
      if (row.status === 'archived') throw new ProblemException(Problems.invalidState('Arşivlenen tesis değiştirilemez.'));
      const old = row.license === null ? null : { licenseType: row.license.licenseType, licenseNumber: row.license.licenseNumber, normalized: row.license.normalized, holderName: row.license.holderName };
      // Var olan bilgi sürümsüz değiştirilemez; aynı bilgi yeniden kaydedilirse giren kişi değişmez (dört göz).
      if (old !== null && body.version !== row.license_version) {
        throw new ProblemException(Problems.versionConflict(row.license_version, (await this.view(id, trx)) ?? {}));
      }
      if (!same(old, next)) {
        await sql`UPDATE catalog.place_draft SET license = ${JSON.stringify(next)}::jsonb, license_version = license_version + 1,
              license_entered_by_admin_id = ${p.adminId}::uuid, updated_by_admin_id = ${p.adminId}::uuid, updated_at = now()
            WHERE place_id = ${id}::uuid`.execute(trx);
        await this.audit.record(trx, {
          actor: { kind: 'admin', id: p.adminId, roles: p.roles },
          action: 'catalog.license.update',
          object: { type: 'place', id },
          outcome: 'success',
          ...(old === null ? {} : { before: { licenseType: old.licenseType, licenseNumber: old.licenseNumber, holderName: old.holderName } }),
          after: { licenseType: next.licenseType, licenseNumber, holderName, version: row.license_version + 1 },
        });
      }
      return this.view(id, trx);
    });
    if (view === null) throw new Error('Belge okunamadı');
    res.setHeader('Cache-Control', 'private, no-store');
    return view;
  }

  @Get('places/:placeId/license/verifications')
  @AllowedQuery()
  async verifications(@Param('placeId') rawId: string, @Res({ passthrough: true }) res: Response) {
    const id = pathId(rawId);
    if ((await this.drafts.view(id)) === null) throw new ProblemException(Problems.notFound());
    const rows = await this.verificationRows(sql`l.place_id = ${id}::uuid`);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows.map(verificationView) };
  }

  @Post('places/:placeId/license/verifications')
  @HttpCode(201)
  @AllowedQuery()
  async verify(@Req() req: Request, @Param('placeId') rawId: string, @Body() body: VerificationInput, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const at = observedAt(body.queriedAt, '/queriedAt', errors);
    const notes = plainText(body.notes, '/notes', 'Not', 0, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    try {
      const row = await this.db.transaction().execute(async (trx) => {
        const r = await sql<{ r: { id: string; unpublished: boolean } }>`SELECT catalog.admin_verify_license(${p.sessionId}::uuid, ${id}::uuid,
              ${body.licenseVersion}::int, ${body.outcome}, ${body.licenseType}, ${normalizeLicenseNumber(body.licenseNumber)}, ${body.titleMatch},
              ${at}::timestamptz, ${body.evidenceMediaId}::uuid, ${notes}, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
        const out = r.rows[0]?.r;
        if (out === undefined) throw new Error('Doğrulama sonucu okunamadı');
        if (out.unpublished) await this.outbox.add(trx, 'place.unpublished', id, { placeId: id, reason: 'license_invalid' });
        return (await this.verificationRows(sql`l.id = ${out.id}::uuid`, trx))[0];
      });
      if (row === undefined) throw new Error('Doğrulama okunamadı');
      res.setHeader('Cache-Control', 'private, no-store');
      return verificationView(row);
    } catch (err) {
      const f = catalogFailure(err);
      if (f.kind === 'unknown') throw err;
      if (f.kind === 'version') {
        const current = await this.view(id);
        throw new ProblemException(current === null ? Problems.notFound() : Problems.versionConflict(current.version, current));
      }
      if (f.denied) await this.drafts.denied(p, 'catalog.license.verify', { type: 'place', id }, f.init.code);
      throw new ProblemException(f.init);
    }
  }

  private async view(id: string, db: Db = this.db): Promise<AdminLicenseView | null> {
    const row = await this.reads.placeRow(id, db);
    return row === null ? null : licenseView(row);
  }

  private async sortKey(id: string): Promise<string> {
    const r = await sql<{ k: string }>`SELECT to_char(${SORT_AT} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS k
        FROM ${PLACE_FROM} WHERE p.id = ${id}::uuid`.execute(this.db);
    return r.rows[0]?.k ?? '';
  }

  /** Yalnız yapılmış sorgular; belge bilgisi girişi doğrulama değildir. */
  private async verificationRows(where: RawBuilder<unknown>, db: Db = this.db): Promise<VerificationRow[]> {
    const r = await sql<VerificationRow>`
      SELECT l.id, l.place_id, l.verification_status, l.license_type, l.license_number, l.title_match, l.query_performed_at, l.evidence_media_id,
             l.verified_by_admin_id AS verified_by, (SELECT a.display_name FROM identity.admin_user a WHERE a.id = l.verified_by_admin_id) AS verified_by_name,
             l.notes, l.next_due_at, l.expires_at, l.created_at
        FROM catalog.license l
       WHERE ${where} AND l.verified_by_admin_id IS NOT NULL AND l.query_performed_at IS NOT NULL AND l.evidence_media_id IS NOT NULL
       ORDER BY l.created_at DESC, l.id DESC LIMIT 100`.execute(db);
    return r.rows;
  }
}

function listItem(r: PlaceRow) {
  return {
    placeId: r.id,
    placeName: readDocument(r.document).name,
    placeStatus: r.status,
    regionName: r.region_name,
    status: r.license_due_soon ? 'due_soon' : r.license_state,
    license: licenseView(r),
  };
}

function verificationView(r: VerificationRow) {
  return {
    id: r.id,
    placeId: r.place_id,
    // Süresi dolan doğrulama da olumlu bir sorgudur.
    outcome: r.verification_status === 'invalid' ? 'invalid' : 'verified',
    licenseType: r.license_type,
    licenseNumber: r.license_number,
    ...(r.title_match === null ? {} : { titleMatch: r.title_match }),
    queriedAt: r.query_performed_at.toISOString(),
    evidenceMediaId: r.evidence_media_id,
    verifiedBy: r.verified_by,
    verifiedByName: r.verified_by_name,
    notes: r.notes,
    nextDueAt: r.next_due_at?.toISOString() ?? null,
    expiresAt: r.expires_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
  };
}
