// /admin/v1/ranking-versions* — operationId adminListRankingVersions, adminCreateRankingVersion, adminActivateRankingVersion
// (A-11 Sıralama; ADM-09, RAD-08; 0079).
//
// Taslak ağırlıkları açar, etkinleştirme aramayı değiştirir: yeniden doğrulama, gerekçe ve ekranda görülen etkin sürüm ister
// (BUS-01, BUS-02). Etkin sürüm okunamazsa arama 503 verir; bu yüzden okunamayan sürüm etkinleştirilmez (EXC-01).
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { explainRanking, parseRanking, type RankingRow, type Weights } from '../../../platform/ranking.js';
import { DATABASE } from '../../../platform/tokens.js';
import { uuidv7 } from '../../../platform/uuidv7.js';
import { fail, pathId, reasonText } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { commandFailure, runCommand } from '../run-command.js';

type View = Schemas['RankingVersion'];

interface Row extends RankingRow {
  id: string;
  status: View['status'];
  reason: string;
  created_by_admin_id: string | null;
  created_name: string | null;
  created_at: Date;
  activated_by_admin_id: string | null;
  activated_name: string | null;
  activation_reason: string | null;
  activated_at: Date | null;
  retired_at: Date | null;
}

/** Veritabanı fonksiyonunun beklediği sıra (0079). */
const WEIGHTS = ['vibe', 'weather', 'budget', 'drive', 'freshness', 'diversity'] as const satisfies (keyof Weights)[];
const REASON = { pointer: '/reason', label: 'Gerekçe', min: 10 };
const TEXTS = {
  state: { ranking_active: 'Bu sürüm zaten etkin.', ranking_missing: 'Etkin sıralama sürümü yok; taslak açılamaz.' },
  field: {
    weights: { pointer: '/weights', code: 'invariant', detail: 'Altı ağırlık da yazılmalıdır.' },
    weights_unchanged: { pointer: '/weights', code: 'invariant', detail: 'Ağırlıklar etkin sürümle aynı.' },
  },
};

/** Ondalık toplama hatası olmasın diye yüzdelik tam sayıyla: her ağırlık en çok iki ondalık, toplam tam 1,00. */
export function weightList(w: Schemas['RankingWeights']): { values: string[]; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const cents = WEIGHTS.map((name) => {
    const n = Math.round(w[name] * 100);
    if (Math.abs(w[name] * 100 - n) > 1e-6) errors.push({ pointer: `/weights/${name}`, code: 'pattern', detail: 'En çok iki ondalık yazılabilir.' });
    return n;
  });
  const sum = cents.reduce((s, n) => s + n, 0);
  if (errors.length === 0 && sum !== 100) {
    errors.push({ pointer: '/weights', code: 'invariant', detail: `Ağırlıkların toplamı 1,00 olmalıdır; şu an ${(sum / 100).toFixed(2).replace('.', ',')}.` });
  }
  return { values: cents.map((n) => (n / 100).toFixed(2)), errors };
}

const view = (r: Row): View => {
  const ranking = parseRanking(r);
  return {
    id: r.id,
    version: r.version,
    weights: {
      vibe: Number(r.w_vibe),
      weather: Number(r.w_weather),
      budget: Number(r.w_budget),
      drive: Number(r.w_drive),
      freshness: Number(r.w_freshness),
      diversity: Number(r.w_diversity),
    },
    status: r.status,
    reason: r.reason,
    createdBy: r.created_by_admin_id,
    createdByName: r.created_name,
    createdAt: r.created_at.toISOString(),
    activatedBy: r.activated_by_admin_id,
    activatedByName: r.activated_name,
    activationReason: r.activation_reason,
    activatedAt: r.activated_at?.toISOString() ?? null,
    retiredAt: r.retired_at?.toISOString() ?? null,
    explanation: ranking === null ? 'Bu sürümün değerleri okunamıyor; etkinleştirilemez.' : explainRanking(ranking),
  };
};

@Controller('admin/v1/ranking-versions')
export class RankingController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery()
  async list(@Res({ passthrough: true }) res: Response) {
    const rows = await this.rows(null, this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items: rows.map(view) };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['RankingVersionInput'], @Res({ passthrough: true }) res: Response): Promise<View> {
    const { values, errors } = weightList(body.weights);
    if (errors.length > 0) throw fail(errors);
    const reason = reasonText(body.reason, REASON);
    const p = principal(req);
    const m = requestMeta();
    const id = uuidv7();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'radar.ranking.create',
        object: { type: 'ranking_version' },
        failure: (err) => commandFailure(err, TEXTS),
        work: async (trx) => {
          await sql`SELECT radar.admin_create_ranking(${p.sessionId}::uuid, ${id}::uuid, ${values}::numeric[], ${reason}, ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return view(await this.byId(id, trx));
        },
      },
      res,
    );
  }

  @Post(':rankingVersionId/activate')
  @HttpCode(200)
  @AllowedQuery()
  async activate(@Req() req: Request, @Param('rankingVersionId') rawId: string, @Body() body: Schemas['RankingActivateInput'], @Res({ passthrough: true }) res: Response): Promise<View> {
    const id = pathId(rawId);
    const reason = reasonText(body.reason, REASON);
    const p = principal(req);
    const m = requestMeta();
    if (parseRanking(await this.byId(id, this.db)) === null) throw new ProblemException(Problems.invalidState('Bu sürümün değerleri okunamıyor; etkinleştirilemez.'));
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: 'radar.ranking.activate',
        object: { type: 'ranking_version', id },
        failure: (err) => commandFailure(err, TEXTS),
        current: async () => {
          const active = (await this.rows(null, this.db)).find((r) => r.status === 'active');
          return active === undefined ? null : view(active);
        },
        work: async (trx) => {
          await sql`SELECT radar.admin_activate_ranking(${p.sessionId}::uuid, ${id}::uuid, ${body.expectedActiveVersion}::int, ${reason},
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return view(await this.byId(id, trx));
        },
      },
      res,
    );
  }

  private async byId(id: string, db: Db | Trx): Promise<Row> {
    const [row] = await this.rows(id, db);
    if (row === undefined) throw new ProblemException(Problems.notFound());
    return row;
  }

  private async rows(id: string | null, db: Db | Trx): Promise<Row[]> {
    const { rows } = await sql<Row>`
      SELECT r.*, c.display_name AS created_name, a.display_name AS activated_name
        FROM radar.ranking_version r
        LEFT JOIN identity.admin_user c ON c.id = r.created_by_admin_id
        LEFT JOIN identity.admin_user a ON a.id = r.activated_by_admin_id
       WHERE ${id}::uuid IS NULL OR r.id = ${id}::uuid
       ORDER BY (r.status = 'active') DESC, r.version DESC LIMIT 100`.execute(db);
    return rows;
  }
}
