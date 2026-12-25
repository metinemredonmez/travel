// /admin/v1/holidays* — operationId adminListHolidays, adminCreateHoliday, adminUpdateHoliday (A-24 Tatil takvimi; RAD-13, G-13).
//
// Takvim sitede uzun hafta sonu önerisini, bayram gecesi fiyatını ve yazıyla aramadaki tatil adlarını besler. Yazma tek
// fonksiyondan (catalog.admin_save_holiday): rol, sürüm ve denetim kaydı orada (AZ-01, BUS-02, LOG-01). Tatil silinmez, iptal
// edilir. Kaynak metni zorunludur ve yalnız panelde görünür.
import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { Db } from '../../../platform/database.js';
import { type LongWeekend, longWeekends } from '../../../platform/holidays.js';
import { type FieldError, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { isDay } from '../../../platform/text.js';
import { DATABASE } from '../../../platform/tokens.js';
import { fail, pathId } from '../admin-paging.js';
import { commandFailure, type Failure, type PgError, runCommand } from '../run-command.js';
import { CatalogDrafts, principal, requestMeta } from './catalog-drafts.js';
import { requiredText } from './place-document.js';

type Holiday = Schemas['Holiday'];

interface HolidayRow {
  id: string;
  name_tr: string;
  name_en: string;
  kind: Holiday['kind'];
  starts_on: string;
  ends_on: string;
  eve_half_day: boolean;
  source: string;
  status: Holiday['status'];
  version: number;
  updated_at: Date;
}

const MAX_DAYS = 14;
const DAY_MS = 86_400_000;
const COLUMNS = sql`h.id, h.name_tr, h.name_en, h.kind, h.starts_on::text AS starts_on, h.ends_on::text AS ends_on, h.eve_half_day, h.source, h.status,
  h.version, h.updated_at`;

const view = (r: HolidayRow): Holiday => ({
  id: r.id,
  nameTr: r.name_tr,
  nameEn: r.name_en,
  kind: r.kind,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  eveHalfDay: r.eve_half_day,
  source: r.source,
  status: r.status,
  updatedAt: r.updated_at.toISOString(),
  version: r.version,
});

const weekendView = (w: LongWeekend): Schemas['LongWeekend'] => ({
  startsOn: w.startsOn,
  endsOn: w.endsOn,
  days: w.days,
  halfDays: w.halfDays,
  leaveDays: w.leaveDays,
  holidays: w.holidays.map((h) => ({ id: h.id, name: h.nameTr, startsOn: h.startsOn, endsOn: h.endsOn })),
});

/**
 * Dinî bayramı eksik yıllar: gelecek yıl her zaman, bu yıl haziran sonuna kadar (bayramlar 2027–2031 arası ocak–mayısta).
 * Yılda iki dinî bayram beklenir.
 */
export function missingReligiousYears(items: readonly Pick<Holiday, 'kind' | 'status' | 'startsOn'>[], today: string): number[] {
  const year = Number(today.slice(0, 4));
  const years = today.slice(5) <= '06-30' ? [year, year + 1] : [year + 1];
  return years.filter((y) => items.filter((h) => h.status === 'active' && h.kind === 'religious' && h.startsOn.startsWith(`${y}-`)).length < 2);
}

function dateErrors(startsOn: string, endsOn: string): FieldError[] {
  const unreal = [['/startsOn', startsOn], ['/endsOn', endsOn]].filter(([, day]) => !isDay(day ?? '')).map(([pointer]) => ({ pointer: pointer ?? '', code: 'format', detail: 'Geçerli bir tarih girin.' }));
  if (unreal.length > 0) return unreal;
  const days = Math.round((Date.parse(`${endsOn}T00:00:00Z`) - Date.parse(`${startsOn}T00:00:00Z`)) / DAY_MS) + 1;
  if (days < 1) return [{ pointer: '/endsOn', code: 'invariant', detail: 'Son gün başlangıçtan önce olamaz.' }];
  if (days > MAX_DAYS) return [{ pointer: '/endsOn', code: 'invariant', detail: `Tatil en çok ${MAX_DAYS} gün olabilir.` }];
  return [];
}

function failure(err: unknown): Failure {
  const e = err as PgError;
  if (e.code === '23505' && e.constraint === 'holiday_active_uq') {
    const init = Problems.validationFailed([{ pointer: '/startsOn', code: 'duplicate', detail: 'Bu tatil aynı başlangıç günüyle zaten takvimde.' }]);
    return { kind: 'problem', init, denied: false };
  }
  return commandFailure(err, {});
}

@Controller('admin/v1/holidays')
export class HolidaysController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get()
  @AllowedQuery()
  async list(@Res({ passthrough: true }) res: Response): Promise<Schemas['HolidayCalendar']> {
    const { rows } = await sql<HolidayRow & { today: string }>`SELECT ${COLUMNS}, (now() AT TIME ZONE 'Europe/Istanbul')::date::text AS today
        FROM catalog.holiday h WHERE h.ends_on >= (now() AT TIME ZONE 'Europe/Istanbul')::date - 365 ORDER BY h.starts_on, h.name_tr, h.id`.execute(this.db);
    const items = rows.map(view);
    const today = rows[0]?.today ?? new Date().toISOString().slice(0, 10);
    const active = items.filter((h) => h.status === 'active');
    res.setHeader('Cache-Control', 'private, no-store');
    return { items, longWeekends: longWeekends(active, today).map(weekendView), missingReligiousYears: missingReligiousYears(items, today) };
  }

  @Post()
  @HttpCode(201)
  @AllowedQuery()
  async create(@Req() req: Request, @Body() body: Schemas['HolidayInput'], @Res({ passthrough: true }) res: Response): Promise<Holiday> {
    return this.save(req, null, { ...body, status: 'active' }, 1, res);
  }

  @Patch(':holidayId')
  @AllowedQuery()
  async update(@Req() req: Request, @Param('holidayId') rawId: string, @Body() body: Schemas['HolidayPatch'], @Res({ passthrough: true }) res: Response): Promise<Holiday> {
    const id = pathId(rawId);
    const { version, ...patch } = body;
    const current = await this.find(id);
    // Kayıt yoksa ya da rol yetmiyorsa kararı fonksiyon verir; gönderilmeyen alanlar kayıttan (sürüm uyuşmazsa 409).
    const base = current ?? { nameTr: '---', nameEn: '---', kind: 'national' as const, startsOn: '2027-01-01', endsOn: '2027-01-01', eveHalfDay: false, source: '---', status: 'active' as const };
    return this.save(req, id, { ...base, ...patch }, version, res);
  }

  private async save(req: Request, id: string | null, h: Omit<Holiday, 'id' | 'updatedAt' | 'version'>, version: number, res: Response): Promise<Holiday> {
    const p = principal(req);
    const errors: FieldError[] = [];
    const nameTr = requiredText(h.nameTr, '/nameTr', 'Türkçe ad', 3, 80, errors);
    const nameEn = requiredText(h.nameEn, '/nameEn', 'İngilizce ad', 3, 80, errors);
    const source = requiredText(h.source, '/source', 'Kaynak', 3, 300, errors);
    errors.push(...dateErrors(h.startsOn, h.endsOn));
    if (errors.length > 0) throw fail(errors);
    const m = requestMeta();
    return runCommand(
      {
        db: this.db,
        drafts: this.drafts,
        principal: p,
        action: id === null ? 'catalog.holiday.create' : 'catalog.holiday.update',
        object: id === null ? { type: 'holiday' } : { type: 'holiday', id },
        failure,
        current: async () => (id === null ? null : this.find(id)),
        work: async (trx) => {
          const r = await sql<{ id: string }>`SELECT catalog.admin_save_holiday(${p.sessionId}::uuid, ${id}::uuid, ${nameTr}, ${nameEn}, ${h.kind},
                ${h.startsOn}::date, ${h.endsOn}::date, ${h.eveHalfDay}::boolean, ${source}, ${h.status}, ${version}::int, ${m.requestId},
                ${m.peerIp}::inet) AS id`.execute(trx);
          const saved = await this.find(r.rows[0]?.id ?? '', trx);
          if (saved === null) throw new Error('Tatil okunamadı');
          return saved;
        },
      },
      res,
    );
  }

  private async find(id: string, db: Db = this.db): Promise<Holiday | null> {
    const { rows } = await sql<HolidayRow>`SELECT ${COLUMNS} FROM catalog.holiday h WHERE h.id = ${id}::uuid`.execute(db);
    return rows[0] === undefined ? null : view(rows[0]);
  }
}
