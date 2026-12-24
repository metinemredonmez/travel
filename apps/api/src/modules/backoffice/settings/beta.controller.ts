// /admin/v1/beta-invites*, /admin/v1/waitlist* — operationId adminListBetaInvites, adminCreateBetaInvite, adminRevokeBetaInvite,
// adminListWaitlist, adminInviteWaitlist, adminRemoveWaitlistEntry, adminRestoreWaitlistEntry (A-12 Kapalı beta; ADM-09, ACC-03).
//
// - Davet kodu yalnız üretildiği yanıtta görünür; satırda özeti ve ilk dört karakteri durur, tekrar deposunda şifrelidir
//   (AUT-03, KEY-01). Bekleme listesi davetinin kodunu worker üretir: panel onu hiç görmez.
// - E-posta yalnız maskeli gelir; adresle arama ve dışa aktarma yoktur (API-02, LOG-02).
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql, type RawBuilder } from 'kysely';
import { betaCodeHmacV2, newBetaCode } from '../../../platform/beta-code.js';
import type { AdminConfig } from '../../../platform/config.js';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { ADMIN_CONFIG, DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { ADMIN_CURSORS, cursorQuery, enumQuery, fail, invalidCursor, limitQuery, pathId } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { instant, plainText } from '../catalog/place-document.js';
import { commandFailure, runCommand } from '../run-command.js';

type Invite = Schemas['BetaInvite'];
type Entry = Schemas['WaitlistEntryMasked'];

interface InviteRow {
  id: string;
  code_prefix: string | null;
  max_uses: number;
  use_count: number;
  expires_at: Date | null;
  revoked_at: Date | null;
  note: string | null;
  created_by_admin_id: string | null;
  created_by_name: string | null;
  created_at: Date;
  source: Invite['source'];
  state: Invite['state'];
}
interface EntryRow {
  id: string;
  email_masked: string;
  city: string | null;
  source: Entry['source'];
  status: Entry['status'];
  marketing: Entry['marketing'];
  created_at: Date;
  invited_at: Date | null;
  invited_by_name: string | null;
  invite_state: Entry['inviteState'];
  invite_expires_at: Date | null;
  removed_at: Date | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Davetin varsayılan süresi (gün; Varsayım). */
const INVITE_VALID_DAYS = 14;
const FIELDS: Record<string, FieldError> = {
  max_uses: { pointer: '/maxUses', code: 'invariant', detail: '1–1000 arası olmalıdır.' },
  expires_range: { pointer: '/expiresAt', code: 'invariant', detail: 'Bitiş ileride ve en çok 365 gün sonra olmalıdır.' },
  entry_count: { pointer: '/entryIds', code: 'invariant', detail: '1–50 kişi seçin.' },
  valid_days: { pointer: '/validDays', code: 'invariant', detail: '1–60 gün olmalıdır.' },
};

const inviteView = (r: InviteRow): Invite => ({
  id: r.id,
  codePrefix: r.code_prefix,
  maxUses: r.max_uses,
  useCount: r.use_count,
  expiresAt: r.expires_at?.toISOString() ?? null,
  revokedAt: r.revoked_at?.toISOString() ?? null,
  note: r.note,
  createdBy: r.created_by_admin_id,
  createdByName: r.created_by_name,
  createdAt: r.created_at.toISOString(),
  source: r.source,
  state: r.state,
});
const entryView = (r: EntryRow): Entry => ({
  id: r.id,
  emailMasked: r.email_masked,
  city: r.city,
  source: r.source,
  status: r.status,
  marketing: r.marketing,
  createdAt: r.created_at.toISOString(),
  invitedAt: r.invited_at?.toISOString() ?? null,
  invitedByName: r.invited_by_name,
  inviteState: r.invite_state,
  inviteExpiresAt: r.invite_expires_at?.toISOString() ?? null,
  removedAt: r.removed_at?.toISOString() ?? null,
});

@Controller('admin/v1')
export class BetaController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) private readonly config: AdminConfig,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('beta-invites')
  @AllowedQuery('state', 'source', 'cursor', 'limit')
  async invites(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const state = enumQuery(raw, 'state', ['active', 'used_up', 'expired', 'revoked'] as const, errors);
    const source = enumQuery(raw, 'source', ['panel', 'waitlist', 'operator'] as const, errors);
    const page = this.page(raw, 'adminListBetaInvites', [state ?? null, source ?? null], errors);
    const conds: RawBuilder<unknown>[] = [sql`TRUE`];
    if (state !== undefined) conds.push(sql`v.state = ${state}`);
    if (source !== undefined) conds.push(sql`v.source = ${source}`);
    if (page.after !== null) conds.push(sql`v.id < ${page.after}::uuid`);
    const { rows } = await sql<InviteRow>`SELECT v.* FROM identity.v_admin_beta_invite v WHERE ${sql.join(conds, sql` AND `)}
       ORDER BY v.id DESC LIMIT ${page.limit + 1}::int`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return page.of(rows.map(inviteView));
  }

  @Post('beta-invites')
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['BetaInviteCreateInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['BetaInviteCreated']> {
    const errors: FieldError[] = [];
    const note = plainText(body.note, '/note', 'Not', 0, 200, false, errors);
    const expiresAt = instant(body.expiresAt, '/expiresAt', errors);
    if (errors.length > 0 || expiresAt === null) throw fail(errors);
    const keys = this.config.emailKeys;
    if (keys === null) throw new ProblemException(Problems.invalidState('Kod üretmek için gereken anahtarlar sunucuda tanımlı değil.'));
    const p = principal(req);
    const m = requestMeta();
    const id = uuidv7();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'identity.beta_invite.create',
        object: { type: 'beta_invite' },
        failure: (err) => commandFailure(err, { field: FIELDS }),
        transact: (work) => this.once(req, '/admin/v1/beta-invites', body, { status: 201, type: 'beta_invite', id, sensitive: true }, work),
        work: async (trx) => {
          const { code, prefix } = newBetaCode();
          await sql`SELECT identity.admin_create_beta_invite(${p.sessionId}::uuid, ${id}::uuid, ${betaCodeHmacV2(keys.addressHmacKey, code)}, ${prefix},
                ${body.maxUses}::int, ${new Date(expiresAt).toISOString()}::timestamptz, ${note}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          const { rows } = await sql<InviteRow>`SELECT v.* FROM identity.v_admin_beta_invite v WHERE v.id = ${id}::uuid`.execute(trx);
          if (rows[0] === undefined) throw new ProblemException(Problems.notFound());
          return { ...inviteView(rows[0]), code };
        },
      },
      res,
    );
  }

  @Delete('beta-invites/:betaInviteId')
  @HttpCode(204)
  @AllowedQuery()
  revoke(@Req() req: Request, @Param('betaInviteId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    const { sessionId } = principal(req);
    const id = pathId(rawId);
    const m = requestMeta();
    return this.mark(req, res, 'identity.beta_invite.revoke', { type: 'beta_invite', id }, sql`SELECT identity.admin_revoke_beta_invite(${sessionId}::uuid, ${id}::uuid,
          ${m.requestId}, ${m.peerIp}::inet)`);
  }

  @Get('waitlist')
  @AllowedQuery('status', 'marketing', 'cursor', 'limit')
  async waitlist(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const status = enumQuery(raw, 'status', ['waiting', 'invited', 'removed'] as const, errors);
    const marketing = enumQuery(raw, 'marketing', ['none', 'pending', 'confirmed', 'withdrawn'] as const, errors);
    const page = this.page(raw, 'adminListWaitlist', [status ?? null, marketing ?? null], errors);
    const [{ rows }, counts] = await Promise.all([
      sql<EntryRow>`SELECT * FROM identity.admin_waitlist(${status ?? null}, ${marketing ?? null}, ${page.after}::uuid, ${page.limit + 1}::int)`.execute(this.db),
      sql<Schemas['WaitlistCounts']>`SELECT * FROM identity.admin_waitlist_counts()`.execute(this.db),
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return { ...page.of(rows.map(entryView)), counts: counts.rows[0] ?? { waiting: 0, invited: 0, joined: 0, removed: 0 } };
  }

  @Post('waitlist/invitations')
  @HttpCode(200)
  @AllowedQuery()
  invite(@Req() req: Request, @Body() body: Schemas['WaitlistInviteInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['WaitlistInviteResult']> {
    const p = principal(req);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'identity.waitlist.invite',
        object: { type: 'waitlist_entry' },
        failure: (err) => commandFailure(err, { field: FIELDS }),
        transact: (work) => this.once(req, '/admin/v1/waitlist/invitations', body, { status: 200, type: 'waitlist_entry', id: uuidv7() }, work),
        work: async (trx) => {
          const { rows } = await sql<{ r: Schemas['WaitlistInviteResult']['results'] }>`
            SELECT identity.admin_invite_waitlist(${p.sessionId}::uuid, ${body.entryIds}::uuid[], ${body.validDays ?? INVITE_VALID_DAYS}::int,
                   ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
          return { results: rows[0]?.r ?? [] };
        },
      },
      res,
    );
  }

  @Delete('waitlist/:waitlistEntryId')
  @HttpCode(204)
  @AllowedQuery()
  remove(@Req() req: Request, @Param('waitlistEntryId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    return this.setRemoved(req, res, pathId(rawId), true);
  }

  @Post('waitlist/:waitlistEntryId/restore')
  @HttpCode(204)
  @AllowedQuery()
  restore(@Req() req: Request, @Param('waitlistEntryId') rawId: string, @Res({ passthrough: true }) res: Response): Promise<void> {
    return this.setRemoved(req, res, pathId(rawId), false);
  }

  private setRemoved(req: Request, res: Response, id: string, removed: boolean): Promise<void> {
    const { sessionId } = principal(req);
    const m = requestMeta();
    return this.mark(req, res, `identity.waitlist.${removed ? 'remove' : 'restore'}`, { type: 'waitlist_entry', id }, sql`
          SELECT identity.admin_set_waitlist_removed(${sessionId}::uuid, ${id}::uuid, ${removed}, ${m.requestId}, ${m.peerIp}::inet)`);
  }

  /** Yanıt gövdesi olmayan, tekrarlanabilir durum değişikliği. */
  private mark(req: Request, res: Response, action: string, object: { type: string; id: string }, statement: RawBuilder<unknown>): Promise<void> {
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: principal(req),
        action,
        object,
        failure: (err) => commandFailure(err, {}),
        work: async (trx) => {
          await statement.execute(trx);
        },
      },
      res,
    );
  }

  /** Kimliğe göre sayfalama: kimlikler zaman sıralıdır (UUIDv7). */
  private page(raw: Record<string, unknown>, operation: string, filters: unknown[], errors: FieldError[]) {
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify(filters);
    let after: string | null = null;
    if (cursor !== undefined) {
      const [id, extra] = this.cursors.decode(operation, bind, cursor) ?? [];
      if (typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      after = id;
    }
    return {
      limit,
      after,
      of: <T extends { id: string }>(rows: T[]) => {
        const items = rows.slice(0, limit);
        const last = items.at(-1);
        return { items, page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode(operation, bind, [last.id]) : null, limit } };
      },
    };
  }

  /** Aynı `Idempotency-Key` ile yinelenen istek ilk yanıtı alır (BUS-04). */
  private async once<T>(
    req: Request,
    template: string,
    body: unknown,
    result: { status: number; type: string; id: string; sensitive?: boolean },
    work: (trx: Trx) => Promise<T>,
  ): Promise<T> {
    const out = await this.drafts.once(req, { method: 'POST', template, params: {}, body, sensitive: result.sensitive === true }, async (trx) => ({
      status: result.status,
      body: await work(trx),
      resourceType: result.type,
      resourceId: result.id,
    }));
    return out.body as T;
  }
}
