// /admin/v1/deliveries/* — operationId adminCreateIysCommand, adminLookupMarketingDecision (A-19 Gönderimler; G-07, G-26; 0087).
//
// - Kurallar 0087 fonksiyonlarındadır: aktör oturumdan, yeniden doğrulama, iki yönetici ve denetim kaydı orada (AZ-05, BUS-01, LOG-01).
//   Panelin veritabanı rolü izin tablosunu okuyamaz ve yazamaz.
// - Adres gövdeden alınır, yanıtta ve kayıtta maskelidir (LOG-02).
import { Body, Controller, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { AdminSchemas as Schemas } from '@travel/contract';
import type { Request, Response } from 'express';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { normalizeEmail } from '../../platform/email-address.js';
import { ProblemException, Problems } from '../../platform/problem.js';
import { AllowedQuery } from '../../platform/query-params.js';
import { DATABASE } from '../../platform/tokens.js';
import { fail, pathId, reasonText } from './admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from './catalog/catalog-drafts.js';
import { type IysRow, iysView } from './iys-view.js';
import { commandFailure, type Failure, type PgError, runCommand } from './run-command.js';

const REASON = { pointer: '/reason', label: 'Gerekçe', min: 10 };
const STATE: Record<string, string> = {
  not_held: 'Bu karar elle çözüm beklemiyor.',
  void_open: 'Bu karar için açık bir talep zaten var.',
  void_missing: 'Bu karar için açık talep yok.',
};

function iysFailure(err: unknown): Failure {
  if ((err as PgError).code === '42501' && (err as PgError).message === 'four-eyes-violation') {
    return { kind: 'problem', init: Problems.fourEyesViolation('Kararı geçersiz saymayı, isteyen kişiden başka bir yönetici onaylar.'), denied: true };
  }
  return commandFailure(err, { state: STATE });
}

@Controller('admin/v1/deliveries')
export class ConsentsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Post('iys/:consentId/commands')
  @HttpCode(200)
  @AllowedQuery()
  command(@Req() req: Request, @Param('consentId') rawId: string, @Body() body: Schemas['IysCommandInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['IysDelivery']> {
    const p = principal(req);
    const id = pathId(rawId);
    const reason = reasonText(body.reason, REASON);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: `identity.iys.${body.kind}`,
        object: { type: 'consent_record', id },
        failure: iysFailure,
        work: async (trx) => {
          await sql`SELECT identity.admin_iys_command(${p.sessionId}::uuid, ${id}::uuid, ${body.kind}, ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          const { rows } = await sql<IysRow>`SELECT * FROM platform.admin_iys_deliveries(NULL, NULL, 1, ${id}::uuid)`.execute(trx);
          const row = rows[0];
          if (row === undefined) throw new ProblemException(Problems.notFound());
          return iysView(row);
        },
      },
      res,
    );
  }

  @Post('marketing-decision')
  @HttpCode(200)
  @AllowedQuery()
  lookup(@Req() req: Request, @Body() body: Schemas['MarketingLookupInput'], @Res({ passthrough: true }) res: Response): Promise<Schemas['MarketingDecisions']> {
    const p = principal(req);
    const email = normalizeEmail(body.email.trim());
    if (email === undefined) throw fail([{ pointer: '/email', code: 'format', detail: 'Tam bir e-posta adresi yazın.' }]);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'identity.marketing.lookup',
        object: { type: 'email_address' },
        failure: iysFailure,
        work: async (trx) => {
          const { rows } = await sql<{ r: Schemas['MarketingDecisions'] }>`
            SELECT identity.admin_marketing_lookup(${p.sessionId}::uuid, ${email}, ${m.requestId}, ${m.peerIp}::inet) AS r`.execute(trx);
          const r = rows[0]?.r;
          if (r === undefined) throw new Error('Pazarlama kararı okunamadı');
          // jsonb içindeki an, sözleşmedeki UTC biçimine çevrilir.
          const iso = (at: string): string => new Date(at).toISOString();
          return {
            ...r,
            awaitingConfirmationUntil: r.awaitingConfirmationUntil === null ? null : iso(r.awaitingConfirmationUntil),
            decisions: r.decisions.map((d) => ({ ...d, decidedAt: iso(d.decidedAt) })),
          };
        },
      },
      res,
    );
  }
}
