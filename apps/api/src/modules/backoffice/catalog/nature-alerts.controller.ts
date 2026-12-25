// /admin/v1/nature-alerts* — operationId adminListNatureAlerts, adminCreateNatureAlert, adminUpdateNatureAlert (A-25 Doğa uyarıları;
// WX-02, G-15).
//
// Uyarı sitede tesis sayfasında, Radar planında ve kilitli planda görünür; `warning` ve `critical` olanlar plan üyelerine bildirilir. Yazma tek
// fonksiyondan (catalog.admin_save_nature_alert): rol, sürüm ve denetim kaydı orada (AZ-01, BUS-02, LOG-01). Uyarı silinmez, kaldırılır.
// Depremler EMSC'den otomatik gelir; panelde yalnız kaldırılıp geri alınır.
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { type RawBuilder, sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { type FieldError, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { isDay } from '../../../platform/text.js';
import { DATABASE } from '../../../platform/tokens.js';
import { fail, pathId } from '../admin-paging.js';
import { commandFailure, type Failure, type PgError, runCommand } from '../run-command.js';
import { CatalogDrafts, principal, requestMeta } from './catalog-drafts.js';
import { requiredText } from './place-document.js';

type NatureAlert = Schemas['AdminNatureAlert'];
type Fields = Required<Schemas['NatureAlertInput']>;

interface AlertRow {
  id: string;
  kind: NatureAlert['kind'];
  severity: NatureAlert['severity'];
  title: string;
  detail: string | null;
  starts_on: string;
  ends_on: string;
  source: string;
  source_url: string | null;
  magnitude: string | null;
  occurred_at: Date | null;
  origin: NatureAlert['origin'];
  status: NatureAlert['status'];
  districts: NatureAlert['districts'];
  radius_km: number | null;
  expired: boolean;
  place_count: number;
  version: number;
  updated_at: Date;
}

const MAX_DAYS = 183;
const LIMIT = 500;
const DAY_MS = 86_400_000;
const TODAY = sql`(now() AT TIME ZONE 'Europe/Istanbul')::date`;

const view = (r: AlertRow): NatureAlert => ({
  id: r.id,
  kind: r.kind,
  severity: r.severity,
  title: r.title,
  detail: r.detail,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  source: r.source,
  sourceUrl: r.source_url,
  magnitude: r.magnitude === null ? null : Number(r.magnitude),
  occurredAt: r.occurred_at?.toISOString() ?? null,
  origin: r.origin,
  status: r.status,
  districts: r.districts,
  radiusKm: r.radius_km,
  expired: r.expired,
  placeCount: Number(r.place_count),
  updatedAt: r.updated_at.toISOString(),
  version: r.version,
});

function dateErrors(startsOn: string, endsOn: string): FieldError[] {
  const unreal = [['/startsOn', startsOn], ['/endsOn', endsOn]].filter(([, day]) => !isDay(day ?? '')).map(([pointer]) => ({ pointer: pointer ?? '', code: 'format', detail: 'Geçerli bir tarih girin.' }));
  if (unreal.length > 0) return unreal;
  const days = Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / DAY_MS) + 1;
  if (days < 1) return [{ pointer: '/endsOn', code: 'invariant', detail: 'Son gün başlangıçtan önce olamaz.' }];
  if (days > MAX_DAYS) return [{ pointer: '/endsOn', code: 'invariant', detail: `Uyarı en çok ${MAX_DAYS} gün sürebilir.` }];
  return [];
}

/** Sitede tıklanan bağlantı: yalnız https, kullanıcı bilgisi yok (WEB-07, EXT-01). */
export function sourceUrlError(value: string | null): FieldError | null {
  if (value === null) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url && url.protocol === 'https:' && url.username === '' && url.password === '' && url.hostname.includes('.')) return null;
  return { pointer: '/sourceUrl', code: 'format', detail: 'https:// ile başlayan geçerli bir adres girin.' };
}

function failure(err: unknown): Failure {
  const e = err as PgError;
  if (e.code === '23503' && e.constraint === 'nature_alert_district_district_fk') {
    const init = Problems.validationFailed([{ pointer: '/districtIds', code: 'reference_not_found', detail: 'Seçilen ilçelerden biri bulunamadı.' }]);
    return { kind: 'problem', init, denied: false };
  }
  return commandFailure(err, {
    field: {
      automatic_only: { pointer: '/kind', code: 'invariant', detail: 'Deprem kaydı otomatik gelir; elle girilmez.' },
      districts: { pointer: '/districtIds', code: 'required', detail: 'En az bir ilçe seçin.' },
    },
  });
}

@Controller('admin/v1/nature-alerts')
export class NatureAlertsAdminController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery()
  async list(@Res({ passthrough: true }) res: Response): Promise<{ items: NatureAlert[] }> {
    const items = await this.read(sql`a.ends_on >= ${TODAY} - 365`);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['NatureAlertInput'], @Res({ passthrough: true }) res: Response): Promise<NatureAlert> {
    return this.save(req, null, { ...body, status: 'active' }, 1, res);
  }

  @Patch(':natureAlertId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('natureAlertId') rawId: string, @Body() body: Schemas['NatureAlertPatch'], @Res({ passthrough: true }) res: Response): Promise<NatureAlert> {
    const id = pathId(rawId);
    const { version, status, ...patch } = body;
    const current = await this.find(id);
    if (current?.origin === 'emsc' && Object.keys(patch).length > 0) {
      const pointer = `/${Object.keys(patch)[0] ?? ''}`;
      throw fail([{ pointer, code: 'invariant', detail: 'Otomatik gelen depremin yalnız durumu değişir.' }]);
    }
    // Kayıt yoksa ya da rol yetmiyorsa kararı fonksiyon verir; gönderilmeyen alanlar kayıttan (sürüm uyuşmazsa 409).
    const base: Fields = current
      ? { ...current, districtIds: current.districts.map((d) => d.id) }
      : { kind: 'fire_risk', severity: 'info', title: '---', detail: null, startsOn: '2027-01-01', endsOn: '2027-01-01', source: '---', sourceUrl: null, districtIds: [] };
    return this.save(req, id, { ...base, ...patch, status: status ?? current?.status ?? 'active' }, version, res, current?.origin === 'emsc');
  }

  private async save(req: Request, id: string | null, a: Fields & Pick<NatureAlert, 'status'>, version: number, res: Response, automatic = false): Promise<NatureAlert> {
    const p = principal(req);
    const errors: FieldError[] = [];
    const title = requiredText(a.title, '/title', 'Başlık', 3, 120, errors);
    const detail = a.detail === null ? null : requiredText(a.detail, '/detail', 'Açıklama', 3, 600, errors);
    const source = requiredText(a.source, '/source', 'Kaynak', 3, 200, errors);
    errors.push(...dateErrors(a.startsOn, a.endsOn));
    const url = sourceUrlError(a.sourceUrl);
    if (url) errors.push(url);
    // Otomatik kaydın içeriği bu yoldan değişmez; yalnız durumu yazılır.
    if (errors.length > 0 && !automatic) throw fail(errors);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: id === null ? 'catalog.nature_alert.create' : 'catalog.nature_alert.update',
        object: id === null ? { type: 'nature_alert' } : { type: 'nature_alert', id },
        failure,
        current: async () => (id === null ? null : this.find(id)),
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT catalog.admin_save_nature_alert(${p.sessionId}::uuid, ${id}::uuid, ${a.kind}, ${a.severity}, ${title},
                ${detail}, ${a.startsOn}::date, ${a.endsOn}::date, ${source}, ${a.sourceUrl}, ${a.districtIds}::uuid[], ${a.status}, ${version}::int,
                ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          const saved = await this.find(r.rows[0]?.id ?? '', trx);
          if (saved === null) throw new Error('Uyarı okunamadı');
          return saved;
        },
      },
      res,
    );
  }

  private async find(id: string, db: Db = this.db): Promise<NatureAlert | null> {
    return (await this.read(sql`a.id = ${id}::uuid`, db))[0] ?? null;
  }

  private async read(where: RawBuilder<unknown>, db: Db = this.db): Promise<NatureAlert[]> {
    const { rows } = await sql<AlertRow>`
      SELECT a.id, a.kind, a.severity, a.title, a.detail, a.starts_on::text AS starts_on, a.ends_on::text AS ends_on, a.source, a.source_url,
             a.magnitude, a.occurred_at, a.origin, a.status, a.radius_km, a.ends_on < ${TODAY} AS expired, a.version, a.updated_at,
             catalog.nature_alert_place_count(a.id) AS place_count,
             coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.district_name, 'provinceName', d.province_name) ORDER BY d.province_name, d.district_name)
                         FROM catalog.nature_alert_district x JOIN geo.v_district d ON d.id = x.district_id WHERE x.alert_id = a.id), '[]'::jsonb) AS districts
        FROM catalog.nature_alert a WHERE ${where} ORDER BY a.ends_on DESC, a.starts_on DESC, a.id LIMIT ${LIMIT}`.execute(db);
    return rows.map(view);
  }
}
