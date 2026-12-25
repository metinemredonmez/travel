// /admin/v1/flags*, /admin/v1/settings*, /admin/v1/config-versions* — operationId adminListFlags, adminUpdateFlag,
// adminListSettings, adminUpdateSetting, adminListConfigVersions, adminRollbackConfig (A-10 Ayarlar; ADM-09; 0079).
//
// Yetki, yeniden doğrulama, sürüm karşılaştırması, geçmiş ve denetim kaydı 0079 fonksiyonlarındadır (AZ-05, BUS-02, LOG-01).
// Ayarın değeri burada, api'nin okurken kullandığı kuralın aynısıyla denetlenir (INP-01); geri dönülen eski değer de.
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { sql } from 'kysely';
import type { CursorCodec } from '../../../platform/cursor.js';
import type { Db } from '../../../platform/database.js';
import { type FieldError, ProblemException, Problems } from '../../../platform/problem.js';
import { AllowedQuery } from '../../../platform/query-params.js';
import { parseSetting, rateClassBounds, SETTING_KEYS, type SettingKey, TUNABLE_RATE_CLASSES } from '../../../platform/runtime-settings.js';
import { DATABASE } from '../../../platform/tokens.js';
import { ADMIN_CURSORS, cursorQuery, fail, invalidCursor, limitQuery, pathId, patternQuery, reasonText } from '../admin-paging.js';
import { CatalogDrafts, principal, requestMeta, type Trx } from '../catalog/catalog-drafts.js';
import { type Command, commandFailure, runCommand } from '../run-command.js';

type Flag = Schemas['FeatureFlag'];
type Setting = Schemas['Setting'];
type ConfigVersion = Schemas['ConfigVersion'];

interface ConfigRow {
  key: string;
  description: string;
  reason: string;
  version: number;
  updated_by_admin_id: string | null;
  updated_name: string | null;
  updated_at: Date;
}
interface VersionRow {
  id: string;
  kind: ConfigVersion['kind'];
  key: string;
  version: number;
  value: ConfigVersion['value'];
  reason: string;
  changed_by_admin_id: string | null;
  changed_name: string | null;
  changed_at: Date;
  from_version: number | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEY = /^[a-z0-9_.]{3,60}$/;
const REASON = { pointer: '/reason', label: 'Gerekçe', min: 10 };

const common = (r: ConfigRow) => ({
  description: r.description,
  reason: r.reason,
  version: r.version,
  updatedBy: r.updated_by_admin_id,
  updatedByName: r.updated_name,
  updatedAt: r.updated_at.toISOString(),
});
const rateLimitClasses: Schemas['RateLimitClass'][] = TUNABLE_RATE_CLASSES.map((name) => ({ name, windows: rateClassBounds(name) }));

const settingKey = (raw: string): SettingKey => {
  const key = SETTING_KEYS.find((k) => k === raw);
  if (key === undefined) throw new ProblemException(Problems.notFound());
  return key;
};

@Controller('admin/v1')
export class SettingsController {
  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(ADMIN_CURSORS) private readonly cursors: CursorCodec,
    private readonly drafts: CatalogDrafts,
  ) {}

  @Get('flags')
  @AllowedQuery()
  async flags(@Res({ passthrough: true }) res: Response) {
    const items = await this.readFlags(null, this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Put('flags/:flagKey')
  @AllowedQuery()
  updateFlag(@Req() req: Request, @Param('flagKey') key: string, @Body() body: Schemas['FlagUpdateInput'], @Res({ passthrough: true }) res: Response): Promise<Flag> {
    if (!KEY.test(key)) throw new ProblemException(Problems.notFound());
    const reason = reasonText(body.reason, REASON);
    return this.set(req, res, 'flag', key, body.enabled, reason, body.version, { pointer: '/enabled', code: 'invariant', detail: 'Bayrak zaten bu durumda.' }, async (db) => (await this.readFlags(key, db))[0]);
  }

  @Get('settings')
  @AllowedQuery()
  async settings(@Res({ passthrough: true }) res: Response) {
    const items = await this.readSettings(null, this.db);
    res.setHeader('Cache-Control', 'private, no-store');
    return { items };
  }

  @Put('settings/:settingKey')
  @AllowedQuery()
  updateSetting(
    @Req() req: Request,
    @Param('settingKey') rawKey: string,
    @Body() body: Schemas['SettingUpdateInput'],
    @Res({ passthrough: true }) res: Response,
  ): Promise<Setting> {
    const key = settingKey(rawKey);
    // AI bütçesinin kendi ucu var (`PUT /admin/v1/ai/budget`); sözleşmedeki anahtar kümesi de onu içermez.
    if (key === 'ai.budget') throw new ProblemException(Problems.notFound());
    const parsed = parseSetting(key, body.value);
    if (!parsed.ok) throw fail(parsed.errors);
    const reason = reasonText(body.reason, REASON);
    return this.set(req, res, 'setting', key, parsed.value, reason, body.version, { pointer: '/value', code: 'invariant', detail: 'Değer zaten böyle.' }, async (db) => (await this.readSettings(key, db))[0]);
  }

  @Get('config-versions')
  @AllowedQuery('key', 'cursor', 'limit')
  async versions(@Query() raw: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const errors: FieldError[] = [];
    const key = patternQuery(raw, 'key', KEY, errors);
    const limit = limitQuery(raw, errors);
    const cursor = cursorQuery(raw, errors);
    if (errors.length > 0) throw fail(errors);
    const bind = JSON.stringify([key ?? null]);
    let after: string | null = null;
    if (cursor !== undefined) {
      const [id, extra] = this.cursors.decode('adminListConfigVersions', bind, cursor) ?? [];
      if (typeof id !== 'string' || !UUID.test(id) || extra !== undefined) throw invalidCursor();
      after = id;
    }
    const rows = await this.readVersions({ key: key ?? null, after, id: null, limit: limit + 1 }, this.db);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    res.setHeader('Cache-Control', 'private, no-store');
    return {
      items,
      page: { nextCursor: rows.length > limit && last !== undefined ? this.cursors.encode('adminListConfigVersions', bind, [last.id]) : null, limit },
    };
  }

  @Post('config-versions/:configVersionId/rollback')
  @HttpCode(200)
  @AllowedQuery()
  async rollback(@Req() req: Request, @Param('configVersionId') rawId: string, @Body() body: Schemas['RollbackInput'], @Res({ passthrough: true }) res: Response): Promise<ConfigVersion> {
    const id = pathId(rawId);
    const reason = reasonText(body.reason, REASON);
    const target = await this.version(id, this.db);
    if (target === undefined) throw new ProblemException(Problems.notFound());
    // Sınırlar o günden beri daraldıysa eski değer geri yazılmaz.
    if (target.kind === 'setting' && !parseSetting(settingKey(target.key), target.value).ok) {
      throw new ProblemException(Problems.invalidState('Bu sürümdeki değer artık kabul edilmiyor. Ayarı düzenleyerek yeni bir değer yazın.'));
    }
    const m = requestMeta();
    const p = principal(req);
    return this.command(
      {
        principal: p,
        action: `platform.${target.kind}.rollback`,
        object: { type: target.kind === 'flag' ? 'feature_flag' : 'setting', id },
        failure: (err) => commandFailure(err, { field: { unchanged: { pointer: '', code: 'invariant', detail: 'Geçerli değer zaten bu sürümdekiyle aynı.' } } }),
        current: async () => (target.kind === 'flag' ? (await this.readFlags(target.key, this.db))[0] : (await this.readSettings(target.key, this.db))[0]) ?? null,
        work: async (trx) => {
          const { rows } = await sql<{ id: string }>`SELECT platform.admin_rollback_config(${p.sessionId}::uuid, ${id}::uuid, ${body.expectedCurrentVersion}::int, ${reason},
                ${m.requestId}, ${m.peerIp}::inet) AS id`.execute(trx);
          return found(await this.version(rows[0]?.id ?? '', trx));
        },
      },
      res,
    );
  }

  private set<T extends { version: number }>(
    req: Request,
    res: Response,
    kind: 'flag' | 'setting',
    key: string,
    value: unknown,
    reason: string | null,
    version: number,
    unchanged: FieldError,
    read: (db: Db | Trx) => Promise<T | undefined>,
  ): Promise<T> {
    const p = principal(req);
    const m = requestMeta();
    return this.command(
      {
        principal: p,
        action: `platform.${kind}.update`,
        object: { type: kind === 'flag' ? 'feature_flag' : 'setting' },
        failure: (err) => commandFailure(err, { field: { unchanged } }),
        current: async () => (await read(this.db)) ?? null,
        work: async (trx) => {
          await sql`SELECT platform.admin_set_config(${p.sessionId}::uuid, ${kind}, ${key}, ${JSON.stringify(value)}::jsonb, ${reason}, ${version}::int,
                ${m.requestId}, ${m.peerIp}::inet)`.execute(trx);
          return found(await read(trx));
        },
      },
      res,
    );
  }

  private command<T>(c: Omit<Command<T>, 'db' | 'drafts'>, res: Response): Promise<T> {
    return runCommand({ db: this.db, drafts: this.drafts, ...c }, res);
  }

  private async readFlags(key: string | null, db: Db | Trx): Promise<Flag[]> {
    const { rows } = await sql<ConfigRow & { enabled: boolean }>`
      SELECT f.key, f.enabled, f.description, f.reason, f.version, f.updated_by_admin_id, u.display_name AS updated_name, f.updated_at
        FROM platform.feature_flag f LEFT JOIN identity.admin_user u ON u.id = f.updated_by_admin_id
       WHERE ${key}::text IS NULL OR f.key = ${key} ORDER BY f.key`.execute(db);
    return rows.map((r) => ({ key: r.key as Flag['key'], enabled: r.enabled, ...common(r) }));
  }

  private async readSettings(key: string | null, db: Db | Trx): Promise<Setting[]> {
    const { rows } = await sql<ConfigRow & { value: Setting['value'] }>`
      SELECT s.key, s.value, s.description, s.reason, s.version, s.updated_by_admin_id, u.display_name AS updated_name, s.updated_at
        FROM platform.setting s LEFT JOIN identity.admin_user u ON u.id = s.updated_by_admin_id
       WHERE ${key}::text IS NULL OR s.key = ${key} ORDER BY s.key`.execute(db);
    return rows.map((r) => ({ key: r.key as Setting['key'], value: r.value, ...common(r), ...(r.key === 'rate_limits' ? { rateLimitClasses } : {}) }));
  }

  private async version(id: string, db: Db | Trx): Promise<ConfigVersion | undefined> {
    return (await this.readVersions({ key: null, after: null, id, limit: 1 }, db))[0];
  }

  private async readVersions(q: { key: string | null; after: string | null; id: string | null; limit: number }, db: Db | Trx): Promise<ConfigVersion[]> {
    const { rows } = await sql<VersionRow>`
      SELECT v.id, v.kind, v.key, v.version, v.value, v.reason, v.changed_by_admin_id, u.display_name AS changed_name, v.changed_at, o.version AS from_version
        FROM platform.config_version v
        LEFT JOIN identity.admin_user u ON u.id = v.changed_by_admin_id
        LEFT JOIN platform.config_version o ON o.id = v.rolled_back_from
       WHERE (${q.key}::text IS NULL OR v.key = ${q.key}) AND (${q.after}::uuid IS NULL OR v.id < ${q.after}::uuid) AND (${q.id}::uuid IS NULL OR v.id = ${q.id}::uuid)
       ORDER BY v.id DESC LIMIT ${q.limit}::int`.execute(db);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      key: r.key,
      version: r.version,
      value: r.value,
      reason: r.reason,
      changedBy: r.changed_by_admin_id,
      changedByName: r.changed_name,
      changedAt: r.changed_at.toISOString(),
      rolledBackFromVersion: r.from_version,
    }));
  }
}

function found<T>(row: T | undefined): T {
  if (row === undefined) throw new ProblemException(Problems.notFound());
  return row;
}
