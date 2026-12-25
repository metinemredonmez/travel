// Panelden değişen ayarlar (ADM-09 AC2; 0079 platform.setting; 43-api §7, §11).
// - Bir ayarın biçimi ve sınırı tek yerdedir: panel yazarken, api okurken aynı `parseSetting` çalışır (INP-01). Kayıttaki
//   değer yine de geçersizse kullanılmaz, varsayılan alınır.
// - Değerler süreç içinde 30 sn tutulur: değişiklik en geç 30 sn'de etkili olur, her istek veritabanına gitmez.
// - Okunamazsa bilinen son değer, o da yoksa koddaki varsayılan geçerlidir; 5 sn yeniden denenmez (EXC-01, RES-01).
// - AI bütçesi (`ai.budget`, ADM-11) para sınırıdır: kayıttaki değer yoksa ya da geçersizse varsayılan değil sıfır geçerlidir, yani
//   hiçbir ücretli çağrı başlamaz (AI-03, EXC-01).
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

/** Kişi türü başına günlük sınır: amaç başına çağrı sayısı ve toplam maliyet (mikro USD). */
export interface AiActorLimits {
  parse: number;
  narrate: number;
  summary: number;
  costMicros: number;
}
/** AI bütçesi (AI-03 AC4; 42 §10). Sıfır: o boyutta hiç çağrı yok. */
export interface AiBudgetLimits {
  user: AiActorLimits;
  guest: AiActorLimits;
  anonymousPoolMicros: number;
  globalDayMicros: number;
  globalMonthMicros: number;
}
/** Panelden yazılabilecek en yüksek değerler (Varsayım): yanlış yazılan bir sıfır faturayı sınırsız bırakmasın. */
export const AI_BUDGET_MAX = { calls: 500, actorCostMicros: 5_000_000, dayMicros: 1_000_000_000, monthMicros: 10_000_000_000 } as const;
const NO_CALLS: AiActorLimits = { parse: 0, narrate: 0, summary: 0, costMicros: 0 };
export const AI_BUDGET_CLOSED: AiBudgetLimits = { user: NO_CALLS, guest: NO_CALLS, anonymousPoolMicros: 0, globalDayMicros: 0, globalMonthMicros: 0 };

/** Veri sorumlusu (G-60; 0093): KVKK aydınlatmasında ve künyede görünür. Sahibi girene kadar her alan boştur; kodda bilgi yoktur. */
export interface LegalController {
  name: string | null;
  address: string | null;
  email: string | null;
  kep: string | null;
  phone: string | null;
  mersis: string | null;
  /** Verinin durduğu sunucunun sağlayıcısı ve ülkesi (KVKK md. 9, 10/1-c). */
  hosting: string | null;
}
const NO_CONTROLLER: LegalController = { name: null, address: null, email: null, kep: null, phone: null, mersis: null, hosting: null };

export interface SettingValues {
  rate_limits: Record<string, number[]>;
  'radar.result_limits': { anonymousMax: number; defaultLimit: number };
  'client.min_versions': { ios: string | null; android: string | null };
  'legal.controller': LegalController;
  'ai.budget': AiBudgetLimits;
}
export type SettingKey = keyof SettingValues;

/** 0079, 0081 ve 0093 tohumuyla aynı değerler. */
export const SETTING_DEFAULTS: { readonly [K in SettingKey]: SettingValues[K] } = {
  rate_limits: {},
  'radar.result_limits': { anonymousMax: 5, defaultLimit: 8 },
  'client.min_versions': { ios: null, android: null },
  'legal.controller': NO_CONTROLLER,
  'ai.budget': {
    user: { parse: 30, narrate: 20, summary: 20, costMicros: 100_000 },
    guest: { parse: 10, narrate: 10, summary: 10, costMicros: 30_000 },
    anonymousPoolMicros: 3_000_000,
    globalDayMicros: 15_000_000,
    globalMonthMicros: 300_000_000,
  },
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

function actorLimits(raw: unknown, name: 'user' | 'guest', errors: FieldError[]): AiActorLimits {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    errors.push({ pointer: `/value/${name}`, code: 'type', detail: 'Çağrı ve maliyet sınırları yazılmalıdır.' });
    return NO_CALLS;
  }
  const o = raw as Record<string, unknown>;
  for (const field of Object.keys(o)) {
    if (!Object.hasOwn(NO_CALLS, field)) errors.push({ pointer: `/value/${name}/${token(field)}`, code: 'unknown_field', detail: 'Bu alan bu ayarda yok.' });
  }
  const calls = (field: 'parse' | 'narrate' | 'summary') => int(o[field], `/value/${name}/${field}`, { min: 0, max: AI_BUDGET_MAX.calls }, errors);
  return {
    parse: calls('parse'),
    narrate: calls('narrate'),
    summary: calls('summary'),
    costMicros: int(o.costMicros, `/value/${name}/costMicros`, { min: 0, max: AI_BUDGET_MAX.actorCostMicros }, errors),
  };
}

function int(raw: unknown, pointer: string, { min, max }: { min: number; max: number }, errors: FieldError[]): number {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    const code = typeof raw !== 'number' || !Number.isInteger(raw) ? 'type' : raw < min ? 'min' : 'max';
    errors.push({ pointer, code, detail: `${min}–${max} arası tam sayı olmalıdır.` });
    return min;
  }
  return raw;
}

/** Yazı tek satırdır; denetim karakteri ve yön işareti taşımaz (WEB-01, INP-01). Boş yazı "girilmedi" demektir. */
const UNSAFE_TEXT = /[\p{Cc}\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF<>]/u;
const EMAIL_SHAPE = /^[^\s@<>"',;:]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const CONTROLLER_RULES: { [K in keyof LegalController]: { min: number; max: number; shape?: RegExp; detail: string } } = {
  name: { min: 2, max: 200, detail: 'Ad ya da ticaret unvanı 2–200 karakter olmalıdır.' },
  address: { min: 10, max: 300, detail: 'Açık adres 10–300 karakter olmalıdır.' },
  email: { min: 6, max: 254, shape: EMAIL_SHAPE, detail: 'Tam bir e-posta adresi yazın.' },
  kep: { min: 6, max: 254, shape: EMAIL_SHAPE, detail: 'Tam bir KEP adresi yazın.' },
  phone: { min: 11, max: 16, shape: /^\+[1-9]\d{9,14}$/, detail: 'Telefon +90 ile başlayan, boşluksuz biçimde olmalıdır.' },
  hosting: { min: 2, max: 200, detail: 'Sunucu sağlayıcısı ve ülkesi 2–200 karakter olmalıdır.' },
  mersis: { min: 16, max: 16, shape: /^\d{16}$/, detail: 'MERSİS numarası 16 rakamdır.' },
};

/** Aydınlatma metni için zorunlu olanlar: kimlik, adres ve başvuru e-postası (KVKK md. 10/1-a; Başvuru Tebliği md. 5). */
export const controllerReady = (c: LegalController): c is LegalController & { name: string; address: string; email: string } => c.name !== null && c.address !== null && c.email !== null;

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
  'legal.controller': (raw, errors) => {
    onlyFields(raw, Object.keys(CONTROLLER_RULES), errors);
    const out: LegalController = { ...NO_CONTROLLER };
    for (const key of Object.keys(CONTROLLER_RULES) as (keyof LegalController)[]) {
      const { min, max, shape, detail } = CONTROLLER_RULES[key];
      const v = raw[key];
      if (v === null) continue;
      const text = typeof v === 'string' ? v.normalize('NFC').trim() : null;
      if (text === '') continue;
      if (text === null || text.length < min || text.length > max || UNSAFE_TEXT.test(text) || (shape !== undefined && !shape.test(text))) {
        errors.push({ pointer: `/value/${key}`, code: text === null ? 'type' : 'format', detail });
        continue;
      }
      out[key] = text;
    }
    return out;
  },
  'ai.budget': (raw, errors) => {
    onlyFields(raw, Object.keys(AI_BUDGET_CLOSED), errors);
    const micros = (name: 'anonymousPoolMicros' | 'globalDayMicros' | 'globalMonthMicros', max: number) => int(raw[name], `/value/${name}`, { min: 0, max }, errors);
    const out: AiBudgetLimits = {
      user: actorLimits(raw.user, 'user', errors),
      guest: actorLimits(raw.guest, 'guest', errors),
      anonymousPoolMicros: micros('anonymousPoolMicros', AI_BUDGET_MAX.dayMicros),
      globalDayMicros: micros('globalDayMicros', AI_BUDGET_MAX.dayMicros),
      globalMonthMicros: micros('globalMonthMicros', AI_BUDGET_MAX.monthMicros),
    };
    if (errors.length > 0) return out;
    // Günlük toplamdan büyük bir pay hiç dolmaz: yazan kişi başka bir sınır koyduğunu sanır.
    const within = (pointer: string, value: number, limit: number, detail: string) => {
      if (value > limit) errors.push({ pointer, code: 'invariant', detail });
    };
    const day = 'Günlük toplam sınırdan büyük olamaz.';
    within('/value/user/costMicros', out.user.costMicros, out.globalDayMicros, day);
    within('/value/guest/costMicros', out.guest.costMicros, out.globalDayMicros, day);
    within('/value/anonymousPoolMicros', out.anonymousPoolMicros, out.globalDayMicros, day);
    within('/value/globalDayMicros', out.globalDayMicros, out.globalMonthMicros, 'Aylık toplam sınırdan büyük olamaz.');
    return out;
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

  /** Bütçe hiç okunmadıysa sıfırdır: panelde daraltılmış sınır yerine geniş varsayılan uygulanmaz (AI-03, EXC-01). */
  private values: SettingValues = { ...SETTING_DEFAULTS, 'ai.budget': AI_BUDGET_CLOSED };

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
        'legal.controller': this.read('legal.controller', stored),
        'ai.budget': this.read('ai.budget', stored, AI_BUDGET_CLOSED),
      };
      this.nextLoadAt = Date.now() + SETTING_TTL_MS;
    } catch (err) {
      this.nextLoadAt = Date.now() + RETRY_MS;
      this.logger.warn({ event: 'settings.read_failed', error: err instanceof Error ? err.name : 'unknown' });
    }
  }

  private read<K extends SettingKey>(key: K, stored: ReadonlyMap<string, unknown>, fallback: SettingValues[K] = SETTING_DEFAULTS[key]): SettingValues[K] {
    const parsed = parseSetting(key, stored.get(key));
    if (parsed.ok) return parsed.value;
    this.logger.error({ event: 'settings.invalid', key });
    return fallback;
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
