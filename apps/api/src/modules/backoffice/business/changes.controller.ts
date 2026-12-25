// /admin/v1/business-changes* — operationId adminListBusinessChanges, adminGetBusinessChange, adminDecideBusinessChange (G-107;
// docs/58, 0096; AZ-01, AZ-05, ADM-02, BUS-02, LOG-01).
//
// - Rol, durum, sürüm ve denetim kaydı 0096 fonksiyonlarındadır; panelin veritabanı rolü öneri tablosunu okuyamaz.
// - Kabul yayımlamaz: alanlar ve fotoğraf tesisin taslağına girer (`CatalogDrafts.change`), kişi düzenleyen sayılır ve yayını başka
//   biri onaylar. Taslak, karar ve haberin olayı aynı transaction'dadır; kilit sırası taslak → öneri → dosya.
// - Dosya burada yoktur; `media.controller` içindeki 60 saniyelik kişiye bağlı biletle açılır (FIL-04).
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { AdminSchemas as Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { Outbox } from '../../../platform/outbox.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { append } from '../catalog/media.controller.js';
import { MAX_CHILDREN, plainText, requiredText } from '../catalog/place-document.js';
import { commandFailure, runCommand } from '../run-command.js';
import { applyInfo } from './change-apply.js';

type Change = Schemas['AdminBusinessChange'];
type Summary = Schemas['BusinessChangeSummary'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATE: Record<string, string> = {
  change_accepted: 'Bu öneri kabul edildi.',
  change_rejected: 'Bu öneri reddedildi.',
  change_withdrawn: 'İşletme bu öneriyi geri çekti.',
};
const FIELD: Record<string, FieldError> = {
  reason_required: { pointer: '/rejectCode', code: 'required', detail: 'Ret nedenini seçin.' },
  fields: { pointer: '/fields', code: 'required', detail: 'Kabul edilecek en az bir alan seçin; önerilmeyen alan seçilemez.' },
  file_missing: { pointer: '/action', code: 'invariant', detail: 'Dosya silinmiş; öneri kabul edilemez.' },
};
const failure = (err: unknown) => commandFailure(err, { state: STATE, field: FIELD });
const iso = (v: string): string => new Date(v).toISOString();
const isoOrNull = (v: string | null): string | null => (v === null ? null : iso(v));

@Controller('admin/v1')
export class BusinessChangesController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
  ) {}

  @Get('business-changes')
  @AllowedQuery('status', 'kind', 'placeId', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['pending', 'accepted', 'rejected'] as const, errors) ?? null;
    const kind = enumQuery(raw, 'kind', ['info', 'photo', 'document'] as const, errors) ?? null;
    const placeId = uuidQuery(raw, 'placeId', errors) ?? null;
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status, kind, placeId]);
    let before: string | null = null;
    if (cursor !== undefined) {
      const [id, extra] = this.cursors.decode('adminListBusinessChanges', bind, cursor) ?? [];
      if (typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      before = id;
    }
    // Kayıtlar kimliğe göre yeniden eskiye (UUIDv7): imleç son kaydın kimliğidir.
    const { rows } = await sql<{ r: Summary }>`SELECT catalog.admin_business_changes(${p.sessionId}::uuid, ${status}, ${kind}, ${placeId}::uuid, ${before}::uuid,
          ${limit + 1}::int) AS r`.execute(this.db);
    const items = rows.slice(0, limit).map((x) => ({ ...x.r, createdAt: iso(x.r.createdAt), closedAt: isoOrNull(x.r.closedAt) }));
    const last = items.at(-1);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items, page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode('adminListBusinessChanges', bind, [last.id]) : null, limit } };
  }

  @Get('business-changes/:changeId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('changeId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<Change> {
    const change = await this.change(principal(req).sessionId, pathId(rawId));
    if (change === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return change;
  }

  @Post('business-changes/:changeId/decision')
  @HttpCode(200)
  @AllowedQuery()
  decide(@Req() req: Request, @Param('changeId') rawId: string, @Body() body: Schemas['BusinessChangeDecisionInput'], @Res({ passthrough: true }) res: Response): Promise<Change> {
    const p = principal(req);
    const id = pathId(rawId);
    const errors: FieldError[] = [];
    const note = requiredText(body.note, '/note', 'İç not', 5, 500, errors);
    const message = plainText(body.message, '/message', 'İşletmeye açıklama', 0, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const accept = body.action === 'accept';
    const m = requestMeta();
    return runCommand<Change>(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `catalog.business_change.${body.action}`,
        object: { type: 'business_change', id },
        failure,
        current: () => this.change(p.sessionId, id),
        work: async (trx) => {
          if (accept) {
            const c = await this.change(p.sessionId, id, trx);
            // Karar verilemeyecek öneride taslağa dokunulmaz; asıl hatayı aşağıdaki fonksiyon söyler.
            if (c !== null && c.canDecide && c.version === body.version) await this.apply(p, c, body.fields ?? [], trx);
          }
          await sql`SELECT catalog.admin_decide_business_change(${p.sessionId}::uuid, ${id}::uuid, ${body.version}::int, ${body.action}, ${body.fields ?? null}::text[],
                ${body.rejectCode ?? null}, ${message}, ${note}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          await this.outbox.add(trx, 'business.change_decided', id, { changeId: id, outcome: accept ? 'accepted' : 'rejected' });
          return (await this.change(p.sessionId, id, trx)) as Change;
        },
      },
      res,
    );
  }

  /** Taslağa işler. Belge önerisi taslağı değiştirmez: doğrulayıcı belge kaydını kendi sorgusuyla girer (ADM-02). */
  private async apply(p: ReturnType<typeof principal>, c: Change, fields: NonNullable<Schemas['BusinessChangeDecisionInput']['fields']>, trx: Parameters<Parameters<CatalogDrafts['change']>[3]>[2]): Promise<void> {
    if (c.kind === 'document') return;
    await this.drafts.change(
      p,
      c.placeId,
      c.kind === 'photo' ? 'catalog.photo.add' : 'catalog.place.update',
      (draft, errors) => {
        if (c.kind === 'photo') {
          const media = c.media;
          if (draft.document.photos.length >= MAX_CHILDREN.photos) {
            errors.push({ pointer: '/action', code: 'max_items', detail: `Bir tesiste en çok ${MAX_CHILDREN.photos} fotoğraf olabilir.` });
          }
          if (media === null || !media.available || draft.document.photos.some((x) => x.mediaId === media.id)) return { document: draft.document, result: null };
          const photos = append(draft.document.photos, { id: media.id, rights_note: null }).map((x) => (x.mediaId === media.id ? { ...x, alt: c.alt } : x));
          return { document: { ...draft.document, photos }, result: null };
        }
        const proposed = c.fields ?? {};
        return { document: applyInfo(draft.document, c.placeId, proposed, fields.filter((f) => f in proposed), c.createdAt), result: null };
      },
      trx,
    );
  }

  private async change(session: string, id: string, db: Db = this.db): Promise<Change | null> {
    const { rows } = await sql<{ r: Change | null }>`SELECT catalog.admin_business_change(${session}::uuid, ${id}::uuid) AS r`.execute(db);
    const c = rows[0]?.r ?? null;
    if (c === null) return null;
    return {
      ...c,
      license: c.license === null ? null : { ...c.license, expiresAt: isoOrNull(c.license.expiresAt) },
      createdAt: iso(c.createdAt),
      closedAt: isoOrNull(c.closedAt),
    };
  }
}
