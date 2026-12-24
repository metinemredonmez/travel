// Panelden değişen ayarlar (ADM-09 AC2; 0079 platform.setting; 43-api §7, §11).
// - Bir ayarın biçimi ve sınırı tek yerdedir: panel yazarken, api okurken aynı `parseSetting` çalışır (INP-01). Kayıttaki
//   değer yine de geçersizse kullanılmaz, varsayılan alınır.
// - Değerler süreç içinde 30 sn tutulur: değişiklik en geç 30 sn'de etkili olur, her istek veritabanına gitmez.
// - Okunamazsa bilinen son değer, o da yoksa koddaki varsayılan geçerlidir; 5 sn yeniden denenmez (EXC-01, RES-01).
// - Giriş, kod, davet ve panel sınıfları panelden değişmez (AUT-02): burada yalnız listedeki sınıflar vardır.
import { type CanActivate, type ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import type { Db } from './database.js';
import { type FieldError, ProblemException, Problems } from './problem.js';
import { DEFAULT_POLICIES, RateLimiter } from './rate-limit.js';
import { DATABASE } from './tokens.js';

export const TUNABLE_RATE_CLASSES = ['read', 'write', 'radar', 'radar-anon', 'ai', 'ai-anon', 'vote', 'expense', 'export', 'report', 'waitlist'] as const;
/** Varsayılanın en az beşte biri, en çok beş katı (Varsayım): yanlış bir değer siteyi kapatmaz, sınırı da kaldırmaz. */
const RATE_FACTOR = 5;

export const RADAR_LIMITS = { anonymousMax: { min: 3, max: 10 }, defaultLimit: { min: 3, max: 20 } } as const;
const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export interface SettingValues {
  rate_limits: Record<string, number[]>;
  'radar.result_limits': { anonymousMax: number; defaultLimit: number };
  'client.min_versions': { ios: string | null; android: string | null };
}
export type SettingKey = keyof SettingValues;

/** 0079 tohumuyla aynı değerler. */
export const SETTING_DEFAULTS: { readonly [K in SettingKey]: SettingValues[K] } = {
  rate_limits: {},
  'radar.result_limits': { anonymousMax: 5, defaultLimit: 8 },
  'client.min_versions': { ios: null, android: null },
};
export const SETTING_KEYS = Object.keys(SETTING_DEFAULTS) as SettingKey[];

export interface RateWindowBounds {
  windowSeconds: number;
  defaultLimit: number;
  minLimit: number;
  maxLimit: number;
}

export function rateClassBounds(name: (typeof TUNABLE_RATE_CLASSES)[number]): RateWindowBounds[] {
  return (DEFAULT_POLICIES[name]?.windows ?? []).map((w) => ({
    windowSeconds: w.windowSeconds,
    defaultLimit: w.limit,
    minLimit: Math.max(1, Math.floor(w.limit / RATE_FACTOR)),
    maxLimit: w.limit * RATE_FACTOR,
  }));
}

type Parsed<T> = { ok: true; value: T } | { ok: false; errors: FieldError[] };
const token = (name: string) => name.replaceAll('~', '~0').replaceAll('/', '~1');

function onlyFields(raw: object, allowed: readonly string[], errors: FieldError[]): void {
  for (const name of Object.keys(raw)) {
    if (!allowed.includes(name)) errors.push({ pointer: `/value/${token(name)}`, code: 'unknown_field', detail: 'Bu alan bu ayarda yok.' });
  }
}

function int(raw: unknown, pointer: string, { min, max }: { min: number; max: number }, errors: FieldError[]): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    const code = typeof raw !== 'number' || !Number.isInteger(raw) ? 'type' : raw < min ? 'min' : 'max';
    errors.push({ pointer, code, detail: `${min}–${max} arası tam sayı olmalıdır.` });
    return min;
  }
  return raw;
}

const PARSERS: { [K in SettingKey]: (raw: Record<string, unknown>, errors: FieldError[]) => SettingValues[K] } = {
  rate_limits: (raw, errors) => {
    onlyFields(raw, TUNABLE_RATE_CLASSES, errors);
    const out: Record<string, number[]> = {};
    for (const name of TUNABLE_RATE_CLASSES) {
      if (!Object.hasOwn(raw, name)) continue;
      const bounds = rateClassBounds(name);
      const limits = raw[name];
      if (!Array.isArray(limits) || limits.length !== bounds.length) {
        errors.push({ pointer: `/value/${name}`, code: 'type', detail: `${bounds.length} sınır yazılmalıdır.` });
        continue;
      }
      const values = bounds.map((b, i) => int(limits[i], `/value/${name}/${i}`, { min: b.minLimit, max: b.maxLimit }, errors));
      // Uzun pencerenin sınırı kısanınkinden küçük olursa kısa pencere hiç dolmaz.
      values.forEach((v, i) => {
        if (i > 0 && v < (values[i - 1] as number)) {
          errors.push({ pointer: `/value/${name}/${i}`, code: 'invariant', detail: 'Uzun sürenin sınırı kısa sürenin sınırından küçük olamaz.' });
        }
      });
      if (values.some((v, i) => v !== bounds[i]?.defaultLimit)) out[name] = values;
    }
    return out;
  },
  'radar.result_limits': (raw, errors) => {
    onlyFields(raw, ['anonymousMax', 'defaultLimit'], errors);
    return {
      anonymousMax: int(raw.anonymousMax, '/value/anonymousMax', RADAR_LIMITS.anonymousMax, errors),
      defaultLimit: int(raw.defaultLimit, '/value/defaultLimit', RADAR_LIMITS.defaultLimit, errors),
    };
  },
  'client.min_versions': (raw, errors) => {
    onlyFields(raw, ['ios', 'android'], errors);
    const version = (name: 'ios' | 'android'): string | null => {
      const v = raw[name];
      if (v === null) return null;
      if (typeof v === 'string' && VERSION.test(v)) return v;
      errors.push({ pointer: `/value/${name}`, code: 'pattern', detail: 'Sürüm 1.4.0 biçiminde olmalı ya da boş bırakılmalıdır.' });
      return null;
    };
    return { ios: version('ios'), android: version('android') };
  },
};

export function parseSetting<K extends SettingKey>(key: K, raw: unknown): Parsed<SettingValues[K]> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: [{ pointer: '/value', code: 'type', detail: 'Değer bir nesne olmalıdır.' }] };
  }
  const errors: FieldError[] = [];
  const value = PARSERS[key](raw as Record<string, unknown>, errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}

export const SETTING_TTL_MS = 30_000;
const RETRY_MS = 5_000;

@Injectable()
export class RuntimeSettings {
  private readonly logger = new Logger('RuntimeSettings');

  private values: SettingValues = { ...SETTING_DEFAULTS };

  private nextLoadAt = 0;

  private inflight: Promise<void> | null = null;

  constructor(@Inject(DATABASE) private readonly db: Db) {}

  async get<K extends SettingKey>(key: K): Promise<SettingValues[K]> {
    if (Date.now() >= this.nextLoadAt) {
      this.inflight ??= this.load().finally(() => {
        this.inflight = null;
      });
      await this.inflight;
    }
    return this.values[key];
  }

  /** Sonraki okuma veritabanına gider (testler). */
  invalidate(): void {
    this.nextLoadAt = 0;
  }

  private async load(): Promise<void> {
    try {
      const rows = await this.db.selectFrom('platform.setting').select(['key', 'value']).execute();
      const stored = new Map(rows.map((r) => [r.key, r.value]));
      this.values = {
        rate_limits: this.read('rate_limits', stored),
        'radar.result_limits': this.read('radar.result_limits', stored),
        'client.min_versions': this.read('client.min_versions', stored),
      };
      this.nextLoadAt = Date.now() + SETTING_TTL_MS;
    } catch (err) {
      this.nextLoadAt = Date.now() + RETRY_MS;
      this.logger.warn({ event: 'settings.read_failed', error: err instanceof Error ? err.name : 'unknown' });
    }
  }

  private read<K extends SettingKey>(key: K, stored: ReadonlyMap<string, unknown>): SettingValues[K] {
    const parsed = parseSetting(key, stored.get(key));
    if (parsed.ok) return parsed.value;
    this.logger.error({ event: 'settings.invalid', key });
    return SETTING_DEFAULTS[key];
  }
}

/** Hız sınırı kapısından önce: panelde değişen sınırlar sayaca verilir (RES-01). */
@Injectable()
export class RateLimitTuningGuard implements CanActivate {
  constructor(
    private readonly settings: RuntimeSettings,
    private readonly limiter: RateLimiter,
  ) {}

  async canActivate(): Promise<boolean> {
    this.limiter.tune(await this.settings.get('rate_limits'));
    return true;
  }
}

/** `ios/1.4.2-beta.1` → [platform, 1, 4, 2]. Web ve okunamayan sürüm null: sürüm kapısı onları durdurmaz. */
function mobileVersion(header: unknown): { platform: 'ios' | 'android'; parts: number[] } | null {
  const m = typeof header === 'string' ? /^(ios|android)\/(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?(?:[.+-][0-9A-Za-z.+-]*)?$/.exec(header) : null;
  return m === null ? null : { platform: m[1] as 'ios' | 'android', parts: [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)] };
}

/**
 * En eski mobil sürüm (43-api §11). Başlığı istemci yazar: bu bir güvenlik kontrolü değildir, eski uygulamaya "güncelleyin"
 * demenin yoludur. Hız sınırından sonra çalışır.
 */
@Injectable()
export class ClientVersionGuard implements CanActivate {
  constructor(private readonly settings: RuntimeSettings) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client = mobileVersion(context.switchToHttp().getRequest<Request>().headers['x-client-version']);
    if (client === null) return true;
    const minimum = (await this.settings.get('client.min_versions'))[client.platform];
    if (minimum === null) return true;
    const least = minimum.split('.').map(Number);
    const at = client.parts.findIndex((n, i) => n !== least[i]);
    if (at === -1 || (client.parts[at] as number) > (least[at] as number)) return true;
    throw new ProblemException(Problems.clientVersionUnsupported(`${client.platform}/${minimum}`));
  }
}
