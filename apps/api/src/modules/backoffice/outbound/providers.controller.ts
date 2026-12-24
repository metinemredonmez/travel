// /admin/v1/providers* — operationId adminListProviders, adminUpdateProvider, adminListProviderDestinations,
// adminCreateProviderRequest (A-23 Sağlayıcılar; ADM-18; 0077).
//
// Bu süreç sağlayıcıya hiç bağlanmaz (EXT-01): ayarı ve isteği yazar, worker çağırır. Anahtar yalnız yazılır (KEY-01):
// `INTEGRATION_SECRET_KEK` zarfında, yeni bir kimliğe bağlı durur; yanıta, denetim kaydına, güvenlik olayına ve hata gövdesine girmez.
import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Logger, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import { adminActor } from '../../../platform/admin-access.js';
import type { AdminConfig } from '../../../platform/config.js';
import type { Db } from '../../../platform/database.js';
import { EnvelopeKey } from '../../../platform/envelope.js';
import { OFFER_PROVIDER_SECRET_PURPOSE, offerProviderAad, type OfferProviderCode } from '../../../platform/offer-providers.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { currentTrace } from '../../../platform/request-context.js';
import { SecurityEvents } from '../../../platform/security-events.js';
import { ADMIN_CONFIG, DATABASE } from '../../../platform/tokens.js';
import { childSpan, formatTraceparent } from '../../../platform/trace-context.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { fail } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta } from '../catalog/catalog-drafts.js';
import { plainText } from '../catalog/place-document.js';
import { findRequest, providerParam, runProvider } from './provider-command.js';

type ProviderView = Schemas['OfferProvider'];
type RequestView = Schemas['ProviderRequest'];
type Fields = Schemas['ProviderRequestInput'];

interface ProviderRow {
  code: OfferProviderCode;
  name: string;
  terms_url: string;
  partner_id: string | null;
  partner_name: string | null;
  partner_status: ProviderView['partnerStatus'];
  enabled: boolean;
  environment: ProviderView['environment'];
  daily_limit: number;
  keep_minutes: number;
  comparison: ProviderView['comparison'];
  ai_use: ProviderView['aiUse'];
  rights_note: string | null;
  rights_reviewed_at: Date | null;
  reviewed_by_name: string | null;
  key_set: boolean;
  key_hint: string | null;
  version: number;
  updated_by_name: string | null;
  updated_at: Date | null;
  blocked_until: Date | null;
  last_ok_at: Date | null;
  last_error_at: Date | null;
  last_error_code: string | null;
  destinations_at: Date | null;
  bookings_at: Date | null;
  destinations: number;
  products_active: number;
  products_inactive: number;
  calls_24h: number;
  bookings_30d: number;
}
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;
const view = (r: ProviderRow): ProviderView => ({
  code: r.code,
  name: r.name,
  termsUrl: r.terms_url,
  partnerId: r.partner_id,
  partnerName: r.partner_name,
  partnerStatus: r.partner_status,
  enabled: r.enabled,
  environment: r.environment,
  dailyLimit: r.daily_limit,
  keepMinutes: r.keep_minutes,
  comparison: r.comparison,
  aiUse: r.ai_use,
  rightsNote: r.rights_note,
  rightsReviewedAt: iso(r.rights_reviewed_at),
  rightsReviewedByName: r.reviewed_by_name,
  keySet: r.key_set,
  keyHint: r.key_hint,
  version: r.version,
  updatedByName: r.updated_by_name,
  updatedAt: iso(r.updated_at),
  blockedUntil: iso(r.blocked_until),
  lastOkAt: iso(r.last_ok_at),
  lastErrorAt: iso(r.last_error_at),
  lastErrorCode: r.last_error_code,
  destinationsAt: iso(r.destinations_at),
  bookingsAt: iso(r.bookings_at),
  destinations: r.destinations,
  productsActive: r.products_active,
  productsInactive: r.products_inactive,
  calls24h: r.calls_24h,
  bookings30d: r.bookings_30d,
});

/** Tür başına zorunlu ve izinli alanlar; fazlası sessizce atılmaz (INP-01). */
const NEEDS: Record<Fields['kind'], { required: (keyof Fields)[]; optional: (keyof Fields)[] }> = {
  connect: { required: [], optional: [] },
  search: { required: ['placeId', 'destination'], optional: ['term'] },
  price: { required: ['productId'], optional: [] },
};

@Controller('admin/v1/providers')
export class ProvidersController {
  private readonly logger = new Logger('Providers');
  private readonly envelope: EnvelopeKey | null;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CONFIG) config: AdminConfig,
    private readonly drafts: CatalogDrafts,
    private readonly security: SecurityEvents,
  ) {
    const keys = config.integrationKeys;
    this.envelope = keys === null ? null : new EnvelopeKey(keys.kek, OFFER_PROVIDER_SECRET_PURPOSE, keys.kekVersion);
  }

  @Get()
  @AllowedQuery()
  async list(@Res({ passthrough: true }) res: Response) {
    const rows = await this.rows(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows.map(view) };
  }

  @Patch(':providerCode')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('providerCode') raw: string, @Body() body: Schemas['OfferProviderPatch'], @Res({ passthrough: true }) res: Response) {
    const p = principal(req);
    const code = providerParam(raw);
    const { version, apiKey, rightsNote, ...doc } = body;
    const errors: FieldError[] = [];
    const note = rightsNote === undefined ? undefined : (plainText(rightsNote, '/rightsNote', 'Hak notu', 0, 1000, true, errors) ?? '');
    if (errors.length > 0) throw fail(errors);
    const secretId = randomUUID();
    const sealed = typeof apiKey === 'string' ? this.requireEnvelope().seal(Buffer.from(apiKey, 'utf8'), offerProviderAad(code, secretId)) : null;
    const hint = typeof apiKey === 'string' && apiKey.length >= 12 ? apiKey.slice(-4) : null;
    const m = requestMeta();
    const saved = await runProvider(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.provider.update',
        object: { type: 'provider' },
        current: () => this.find(code, this.db),
        work: async (trx) => {
          await sql`SELECT outbound.admin_save_provider(${p.sessionId}::uuid, ${code}, ${version}::int, ${JSON.stringify({ ...doc, ...(note === undefined ? {} : { rightsNote: note }) })}::jsonb,
                ${sealed === null ? null : secretId}::uuid, ${sealed?.ciphertext ?? null}::bytea, ${sealed?.wrappedDek ?? null}::bytea, ${sealed?.keyVersion ?? null}::int, ${hint},
                ${apiKey === null}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return this.must(await this.find(code, trx));
        },
      },
      res,
    );
    void this.security.emit({
      type: 'admin.provider.changed',
      severity: 'medium',
      decision: 'allow',
      reasonCode: apiKey === undefined ? 'settings' : 'key',
      actor: adminActor(p),
      details: { provider: code, enabled: saved.enabled, environment: saved.environment, keyChanged: apiKey !== undefined },
    });
    return saved;
  }

  @Get(':providerCode/destinations')
  @AllowedQuery()
  async destinations(@Param('providerCode') raw: string, @Res({ passthrough: true }) res: Response): Promise<{ items: Schemas['ProviderDestination'][] }> {
    const { rows } = await sql<{ ref: string; name: string; kind: string; parent_ref: string | null; root: boolean }>`
      SELECT ref, name, kind, parent_ref, root FROM outbound.provider_destination WHERE provider = ${providerParam(raw)}
       ORDER BY root DESC, name COLLATE "tr-x-icu", ref LIMIT 5000`.execute(this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows.map((r) => ({ ref: r.ref, name: r.name, kind: r.kind, parentRef: r.parent_ref, root: r.root })) };
  }

  @Post(':providerCode/requests')
  @HttpCode(202)
  @AllowedQuery()
  async request(@Req() req: Request, @Param('providerCode') raw: string, @Body() body: Fields, @Res({ passthrough: true }) res: Response): Promise<RequestView> {
    const p = principal(req);
    const code = providerParam(raw);
    const errors: FieldError[] = [];
    const { required, optional } = NEEDS[body.kind];
    for (const f of ['placeId', 'destination', 'term', 'productId'] as const) {
      if (body[f] === undefined && required.includes(f)) errors.push({ pointer: `/${f}`, code: 'required', detail: 'Bu istek için zorunlu.' });
      if (body[f] !== undefined && !required.includes(f) && !optional.includes(f)) errors.push({ pointer: `/${f}`, code: 'invariant', detail: 'Bu istek türünde kullanılmaz.' });
    }
    const term = body.term === undefined ? null : plainText(body.term, '/term', 'Aranan', 2, 80, false, errors);
    if (errors.length > 0) throw fail(errors);
    const trace = currentTrace();
    const m = requestMeta();
    return runProvider(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'outbound.provider.request',
        object: { type: 'provider_request' },
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT outbound.admin_request_provider(${p.sessionId}::uuid, ${uuidv7()}::uuid, ${code}, ${body.kind}, ${body.placeId ?? null}::uuid,
                ${body.productId ?? null}::uuid, ${term}, ${body.destination ?? null}, ${m.requestId}, ${trace === undefined ? null : formatTraceparent(childSpan(trace))},
                ${m.peerIp}::inet) AS id`.execute(trx);
          return this.must(await findRequest(trx, r.rows[0]?.id ?? ''));
        },
      },
      res,
    );
  }

  private requireEnvelope(): EnvelopeKey {
    if (this.envelope === null) {
      this.logger.error({ event: 'provider.key_missing' });
      throw new ProblemException(Problems.serviceUnavailable(60));
    }
    return this.envelope;
  }

  private must<T>(v: T | null): T {
    if (v === null) throw new Error('Kayıt okunamadı');
    return v;
  }

  private async rows(db: Db): Promise<ProviderRow[]> {
    const { rows } = await sql<ProviderRow>`
      SELECT v.*, a.display_name AS reviewed_by_name, b.display_name AS updated_by_name
        FROM outbound.v_admin_provider v LEFT JOIN identity.admin_user a ON a.id = v.rights_reviewed_by LEFT JOIN identity.admin_user b ON b.id = v.updated_by
       ORDER BY v.name, v.code`.execute(db);
    return rows;
  }

  private async find(code: OfferProviderCode, db: Db): Promise<ProviderView | null> {
    const row = (await this.rows(db)).find((r) => r.code === code);
    return row === undefined ? null : view(row);
  }
}
