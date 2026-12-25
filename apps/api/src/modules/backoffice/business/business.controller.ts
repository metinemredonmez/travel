// /admin/v1/business-claims*, /admin/v1/business-members* — operationId adminListBusinessClaims, adminGetBusinessClaim,
// adminCheckBusinessClaimPhone, adminDecideBusinessClaim, adminListBusinessMembers, adminRevokeBusinessMember (G-107; docs/58,
// 0095; AZ-01, AZ-05, AUT-05, BUS-02, LOG-01).
//
// - Kurallar 0095 fonksiyonlarındadır: rol, yeniden doğrulama, iki bağımsız kanıt, 7 günlük bekleme, itirazda başka kişi ve denetim
//   kaydı orada. Panelin veritabanı rolü başvuru ve üyelik tablolarını okuyamaz.
// - Karar ile haberin olayı aynı transaction'dadır: başvuran, çıkarılan ekip ve bekleyen öbür başvurular için yeni sahip.
// - Belgenin dosyası burada yoktur; `media.controller` içindeki 60 saniyelik kişiye bağlı biletle açılır (FIL-04).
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
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId, reasonText, uuidQuery } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { plainText, requiredText } from '../catalog/place-document.js';
import { commandFailure, runCommand } from '../run-command.js';

type Claim = Schemas['AdminBusinessClaim'];
type Summary = Schemas['BusinessClaimSummary'];
type Member = Schemas['AdminBusinessMember'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const STATE: Record<string, string> = {
  claim_draft: 'Bu başvuru henüz gönderilmedi.',
  claim_info_requested: 'Başvurandan bilgi bekleniyor; yeniden göndermeden karar verilmez.',
  claim_approved: 'Bu başvuru onaylandı.',
  claim_rejected: 'Bu başvuru reddedildi.',
  claim_withdrawn: 'Başvuran başvurusunu geri çekti.',
  already_owner: 'Başvuran bu tesisin sahibi zaten.',
  applicant_inactive: 'Başvuranın hesabı etkin değil; başvuru onaylanamaz.',
  member_revoked: 'Bu üyelik zaten bitti.',
};
const FIELD: Record<string, FieldError> = {
  message_required: { pointer: '/message', code: 'required', detail: 'Başvurandan ne istediğinizi yazın.' },
  reason_required: { pointer: '/rejectCode', code: 'required', detail: 'Ret nedenini seçin.' },
  place_required: { pointer: '/placeId', code: 'required', detail: 'Önce tesisi katalogda açın, sonra başvuruyu o tesise bağlayın.' },
  place_mismatch: { pointer: '/placeId', code: 'invariant', detail: 'Başvuru başka bir tesis için; tesis değiştirilemez.' },
  place_missing: { pointer: '/placeId', code: 'invariant', detail: 'Tesis bulunamadı ya da arşivlendi.' },
  proofs: { pointer: '/proofs', code: 'invariant', detail: 'İki bağımsız kanıt gerekir: biri belgeden, biri iletişimden. Sistemin göremediği kanıt seçilemez.' },
  owner_wait: { pointer: '/action', code: 'invariant', detail: 'Tesisin bir sahibi var. Ona haber gittikten 7 gün sonra karar verilir.' },
};
const FOUR_EYES = 'İtiraza, ilk kararı veren kişiden başka biri bakar.';
const failure = (err: unknown) => commandFailure(err, { state: STATE, field: FIELD, fourEyes: FOUR_EYES });
/** Üyelikte düzenlenecek alan yoktur: sürüm tutmuyorsa kişi listeyi yeniler (BUS-02). */
const memberFailure = (err: unknown) => {
  const f = failure(err);
  return f.kind === 'version' ? { kind: 'problem' as const, init: Problems.invalidState('Bu üyelik bu arada değişti; listeyi yenileyin.'), denied: false } : f;
};

interface Decision {
  placeId: string | null;
  replacedUserId: string | null;
  disputes: string[];
}

@Controller('admin/v1')
export class BusinessController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
    private readonly outbox: Outbox,
  ) {}

  @Get('business-claims')
  @AllowedQuery('status', 'cursor', 'limit')
  async list(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['submitted', 'info_requested', 'approved', 'rejected', 'withdrawn'] as const, errors) ?? null;
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([status]);
    const rows = await this.page<Summary>(
      'adminListBusinessClaims', bind, cursor, limit,
      (before) => sql<{ r: Summary }>`SELECT catalog.admin_business_claims(${p.sessionId}::uuid, ${status}, ${before}::uuid, ${limit + 1}::int) AS r`.execute(this.db),
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return { ...rows, items: rows.items.map((c) => ({ ...c, submittedAt: isoOrNull(c.submittedAt), decidedAt: isoOrNull(c.decidedAt), createdAt: iso(c.createdAt) })) };
  }

  @Get('business-claims/:claimId')
  @AllowedQuery()
  async get(@Req() req: Request, @Param('claimId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const claim = await this.claim(principal(req).sessionId, pathId(rawId));
    if (claim === null) throw new ProblemException(Problems.notFound());
    res.setHeader('Cache-Control', 'private, no-store');
    return claim;
  }

  @Post('business-claims/:claimId/phone-check')
  @HttpCode(200)
  @AllowedQuery()
  checkPhone(@Req() req: Request, @Param('claimId') rawId: string, @Body() body: Schemas['BusinessPhoneCheckInput'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const errors: FieldError[] = [];
    const note = requiredText(body.note, '/note', 'Görüşme notu', 5, 500, errors);
    if (errors.length > 0) throw fail(errors);
    return this.command(req, res, pathId(rawId), 'phone_check', async (trx, id, session) => {
      const m = requestMeta();
      await sql`SELECT catalog.admin_check_claim_phone(${session}::uuid, ${id}::uuid, ${body.version}::int, ${body.result}, ${body.source}, ${note},
            ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
    });
  }

  @Post('business-claims/:claimId/decision')
  @HttpCode(200)
  @AllowedQuery()
  decide(@Req() req: Request, @Param('claimId') rawId: string, @Body() body: Schemas['BusinessDecisionInput'], @Res({ passthrough: true }) res: Response): Promise<Claim> {
    const errors: FieldError[] = [];
    const note = requiredText(body.note, '/note', 'İç not', 5, 500, errors);
    const message = plainText(body.message, '/message', 'Başvurana açıklama', 0, 1000, true, errors);
    if (errors.length > 0) throw fail(errors);
    const outcome = ({ approve: 'approved', reject: 'rejected', request_info: 'info_requested' } as const)[body.action];
    return this.command(req, res, pathId(rawId), body.action, async (trx, id, session) => {
      const m = requestMeta();
      const { rows } = await sql<{ r: Decision }>`
        SELECT catalog.admin_decide_business_claim(${session}::uuid, ${id}::uuid, ${body.version}::int, ${body.action}, ${body.proofs ?? null}::text[],
               ${body.rejectCode ?? null}, ${message}, ${note}, ${body.placeId ?? null}::uuid, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
      const d = (rows[0] as { r: Decision }).r;
      await this.outbox.add(trx, 'business.claim_decided', id, { claimId: id, outcome });
      if (d.replacedUserId !== null && d.placeId !== null) {
        await this.outbox.add(trx, 'business.access_ended', d.placeId, { placeId: d.placeId, userId: d.replacedUserId, reason: 'replaced' });
      }
      for (const claimId of d.disputes) await this.outbox.add(trx, 'business.claim_disputed', claimId, { claimId });
    });
  }

  @Get('business-members')
  @AllowedQuery('placeId', 'state', 'cursor', 'limit')
  async members(@Req() req: Request, @Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const errors: FieldError[] = [];
    const placeId = uuidQuery(raw, 'placeId', errors) ?? null;
    const state = enumQuery(raw, 'state', ['active', 'ended'] as const, errors) ?? null;
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const rows = await this.page<Member>(
      'adminListBusinessMembers', JSON.stringify([placeId, state]), cursor, limit,
      (before) => sql<{ r: Member }>`SELECT catalog.admin_place_members(${p.sessionId}::uuid, ${placeId}::uuid, ${state}, ${before}::uuid, ${limit + 1}::int) AS r`.execute(this.db),
    );
    res.setHeader('Cache-Control', 'private, no-store');
    return { ...rows, items: rows.items.map((x) => ({ ...x, joinedAt: iso(x.joinedAt), revokedAt: isoOrNull(x.revokedAt) })) };
  }

  @Post('business-members/:memberId/revoke')
  @HttpCode(204)
  @AllowedQuery()
  async revoke(@Req() req: Request, @Param('memberId') rawId: string, @Body() body: Schemas['BusinessMemberRevokeInput'], @Res({ passthrough: true }) res: Response): Promise<void> {
    const p = principal(req);
    const id = pathId(rawId);
    const reason = reasonText(body.reason, { pointer: '/reason', label: 'Gerekçe', min: 10 });
    const m = requestMeta();
    await runCommand<void>(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'catalog.place_member.revoke',
        object: { type: 'place_member', id },
        failure: memberFailure,
        work: async (trx) => {
          const { rows } = await sql<{ r: { placeId: string; userId: string } }>`
            SELECT catalog.admin_revoke_place_member(${p.sessionId}::uuid, ${id}::uuid, ${body.version}::int, ${reason}, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
          const { placeId, userId } = (rows[0] as { r: { placeId: string; userId: string } }).r;
          await this.outbox.add(trx, 'business.access_ended', placeId, { placeId, userId, reason: 'admin' });
        },
      },
      res,
    );
  }

  // ---- Yardımcılar ----

  private command(req: Request, res: Response, id: string, action: string, work: (trx: Trx, id: string, session: string) => Promise<void>): Promise<Claim> {
    const p = principal(req);
    return runCommand<Claim>(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `catalog.business_claim.${action}`,
        object: { type: 'business_claim', id },
        failure,
        current: () => this.claim(p.sessionId, id),
        work: async (trx) => {
          await work(trx, id, p.sessionId);
          return (await this.claim(p.sessionId, id, trx)) as Claim;
        },
      },
      res,
    );
  }

  private async claim(session: string, id: string, db: Db = this.db): Promise<Claim | null> {
    const { rows } = await sql<{ r: Claim | null }>`SELECT catalog.admin_business_claim(${session}::uuid, ${id}::uuid) AS r`.execute(db);
    const c = rows[0]?.r ?? null;
    if (c === null) return null;
    return {
      ...c,
      accountCreatedAt: iso(c.accountCreatedAt),
      phoneCheck: c.phoneCheck === null ? null : { ...c.phoneCheck, at: iso(c.phoneCheck.at) },
      license: c.license === null ? null : { ...c.license, expiresAt: isoOrNull(c.license.expiresAt) },
      currentOwner: c.currentOwner === null ? null : { ...c.currentOwner, since: iso(c.currentOwner.since) },
      ownerNotifiedAt: isoOrNull(c.ownerNotifiedAt),
      decidableAt: isoOrNull(c.decidableAt),
      decidedAt: isoOrNull(c.decidedAt),
      appealedAt: isoOrNull(c.appealedAt),
      submittedAt: isoOrNull(c.submittedAt),
      createdAt: iso(c.createdAt),
      documents: c.documents.map((d) => ({ ...d, createdAt: iso(d.createdAt) })),
    };
  }

  /** Kayıtlar kimliğe göre yeniden eskiye (UUIDv7): imleç son kaydın kimliğidir. */
  private async page<T extends { id: string }>(
    list: string,
    bind: string,
    cursor: string | undefined,
    limit: number,
    read: (before: string | null) => Promise<{ rows: { r: T }[] }>,
  ): Promise<{ items: T[]; page: { nextCursor: string | null; limit: number } }> {
    let before: string | null = null;
    if (cursor !== undefined) {
      const [id, extra] = this.cursors.decode(list, bind, cursor) ?? [];
      if (typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      before = id;
    }
    const { rows } = await read(before);
    const items = rows.slice(0, limit).map((x) => x.r);
    const last = items.at(-1);
    return { items, page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode(list, bind, [last.id]) : null, limit } };
  }
}

const iso = (v: string): string => new Date(v).toISOString();
const isoOrNull = (v: string | null): string | null => (v === null ? null : iso(v));
