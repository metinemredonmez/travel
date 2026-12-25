// A-10 Ayarlar ve A-11 Sıralama (ADM-09): saf kurallar. Sınırı ve kararı sunucu verir; burada yazılan değer gönderilmeden
// okunur, hata alanın altında görünür. lib/settings.test.ts denetler.
import type { ConfigVersion, FeatureFlag, RankingWeights, RateLimitClass, Setting } from './api';
import { whole } from './providers.ts';

export const SETTINGS_TABS = ['bayraklar', 'ayarlar', 'gecmis'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export type FlagKey = FeatureFlag['key'];
export type SettingKey = Setting['key'];

/** Ekrandaki sıra: kayıt ve giriş, site ve arama, yapay zekâ, masraf. */
export const FLAG_KEYS = [
  'beta.invite_required', 'trips.guest_upgrade_bypasses_invite', 'auth.password.enabled', 'radar.anonymous.enabled', 'web.search_index.enabled', 'business.enabled',
  'ai.enabled', 'ai.narration.enabled', 'ai.summary.enabled', 'ledger.settlement_link.enabled', 'ledger.payout_info.enabled',
] as const satisfies readonly FlagKey[];
/** Ayarlar sekmesinde düzenlenenler. AI bütçesi harcamayla birlikte A-15'te düzenlenir (ADM-11); geçmişi burada da görünür. */
export const SETTING_KEYS = ['legal.controller', 'radar.result_limits', 'rate_limits', 'client.min_versions'] as const satisfies readonly SettingKey[];
export const HISTORY_KEYS = [...FLAG_KEYS, ...SETTING_KEYS, 'ai.budget'] as const satisfies readonly (FlagKey | SettingKey)[];

/** Açılmadan önce hukuk görüşü bekleyen bayraklar (PRD S-03 KVKK aktarımı, S-04 IBAN gösterimi). */
const LEGAL: Partial<Record<FlagKey, 'ai' | 'payout'>> = {
  'ai.enabled': 'ai', 'ai.narration.enabled': 'ai', 'ai.summary.enabled': 'ai', 'ledger.payout_info.enabled': 'payout',
};
export const legalWarning = (key: FlagKey, turnOn: boolean): 'ai' | 'payout' | null => (turnOn ? (LEGAL[key] ?? null) : null);

/** Açık olduğu hâlde ana anahtar kapalı diye çalışmayan bayrak. */
export const heldByMaster = (flag: Pick<FeatureFlag, 'key' | 'enabled'>, flags: readonly Pick<FeatureFlag, 'key' | 'enabled'>[]): boolean =>
  flag.enabled && flag.key !== 'ai.enabled' && flag.key.startsWith('ai.') && flags.find((f) => f.key === 'ai.enabled')?.enabled === false;

export const REASON_MIN = 10;
export const REASON_MAX = 500;

export const RESULT_LIMITS = { anonymousMax: { min: 3, max: 10 }, defaultLimit: { min: 3, max: 20 } } as const;
export interface ResultForm { anonymousMax: string; defaultLimit: string }
const digits = (n: unknown): string => (typeof n === 'number' ? String(n) : '');
export const resultForm = (value: Setting['value']): ResultForm => ({ anonymousMax: digits(value.anonymousMax), defaultLimit: digits(value.defaultLimit) });

/** `read.0`: sınıf ve pencere sırası → yazılan sınır. */
export type RateForm = Record<string, string>;
const field = (name: string, i: number): string => `${name}.${i}`;
const limitsOf = (value: unknown, c: RateLimitClass): number[] => {
  const own = typeof value === 'object' && value !== null && Object.hasOwn(value, c.name) ? (value as Record<string, unknown>)[c.name] : undefined;
  return c.windows.map((w, i) => (Array.isArray(own) && typeof own[i] === 'number' ? own[i] : w.defaultLimit));
};
export const rateForm = (value: unknown, classes: readonly RateLimitClass[]): RateForm =>
  Object.fromEntries(classes.flatMap((c) => limitsOf(value, c).map((n, i) => [field(c.name, i), String(n)])));

export type RateIssue = { code: 'range'; min: number; max: number } | { code: 'order' };
/** Yalnız varsayılandan farklı sınıflar gönderilir; uzun sürenin sınırı kısanınkinden küçük olamaz. */
export function readRates(form: RateForm, classes: readonly RateLimitClass[]): { value: Record<string, number[]>; issues: Record<string, RateIssue> } {
  const value: Record<string, number[]> = {};
  const issues: Record<string, RateIssue> = {};
  for (const c of classes) {
    const limits = c.windows.map((w, i) => {
      const n = whole(form[field(c.name, i)] ?? '', w.minLimit, w.maxLimit);
      if (n === null) issues[field(c.name, i)] = { code: 'range', min: w.minLimit, max: w.maxLimit };
      return n;
    });
    if (limits.some((n) => n === null)) continue;
    const numbers = limits as number[];
    numbers.forEach((n, i) => {
      if (i > 0 && n < (numbers[i - 1] ?? 0)) issues[field(c.name, i)] = { code: 'order' };
    });
    if (numbers.some((n, i) => n !== c.windows[i]?.defaultLimit)) value[c.name] = numbers;
  }
  return { value, issues };
}

/** Pencerenin okunur adı; listede olmayan süre saniyeyle yazılır. */
export const windowUnit = (seconds: number): 'minute' | 'hour' | 'day' | null => (seconds === 60 ? 'minute' : seconds === 3600 ? 'hour' : seconds === 86_400 ? 'day' : null);

/** Veri sorumlusu (G-60). Boş alan null'dır; bozuk alanın adı `bad` içinde döner. Son denetim sunucudadır. */
export const CONTROLLER_FIELDS = ['name', 'address', 'email', 'kep', 'phone', 'mersis', 'hosting'] as const;
export type ControllerField = (typeof CONTROLLER_FIELDS)[number];
export type ControllerForm = Record<ControllerField, string>;
const MAIL = /^[^\s@<>"',;:]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
const CONTROLLER_RULES: Record<ControllerField, (v: string) => boolean> = {
  name: (v) => v.length >= 2 && v.length <= 200,
  address: (v) => v.length >= 10 && v.length <= 300,
  email: (v) => v.length <= 254 && MAIL.test(v),
  kep: (v) => v.length <= 254 && MAIL.test(v),
  phone: (v) => /^\+[1-9]\d{9,14}$/.test(v),
  mersis: (v) => /^\d{16}$/.test(v),
  hosting: (v) => v.length >= 2 && v.length <= 200,
};
export const controllerForm = (value: Setting['value']): ControllerForm =>
  Object.fromEntries(CONTROLLER_FIELDS.map((k) => [k, typeof value[k] === 'string' ? value[k] : ''])) as ControllerForm;
export function readController(form: ControllerForm): { value: Record<ControllerField, string | null>; bad: ControllerField[] } {
  const clean = (k: ControllerField) => (k === 'phone' || k === 'mersis' ? form[k].replace(/\s+/g, '') : form[k].replace(/\s+/g, ' ').trim());
  const value = Object.fromEntries(CONTROLLER_FIELDS.map((k) => [k, clean(k) || null])) as Record<ControllerField, string | null>;
  return { value, bad: CONTROLLER_FIELDS.filter((k) => value[k] !== null && !CONTROLLER_RULES[k](value[k])) };
}
/** Metnin tam olması için gerekenler. Ad, adres ya da e-posta eksikse site hiçbirini göstermez (sunucudaki `controllerReady`). */
export const controllerMissing = (value: Record<string, unknown>): ControllerField[] => (['name', 'address', 'email', 'hosting'] as const).filter((k) => typeof value[k] !== 'string');

/** Boş: sınır yok (null). `1.4` → `1.4.0`. Okunamazsa undefined. */
export function versionValue(raw: string): string | null | undefined {
  const text = raw.trim();
  if (text === '') return null;
  if (!/^\d{1,4}(\.\d{1,4}){0,2}$/.test(text)) return undefined;
  const parts = text.split('.').map(Number);
  return [0, 1, 2].map((i) => parts[i] ?? 0).join('.');
}
/** Yeni sınır eskisinden yüksekse bugün çalışan uygulamalar durabilir. */
export function raisesMinimum(before: string | null, after: string | null): boolean {
  if (after === null) return false;
  if (before === null) return true;
  const [a, b] = [before.split('.').map(Number), after.split('.').map(Number)];
  const at = b.findIndex((n, i) => n !== a[i]);
  return at !== -1 && (b[at] ?? 0) > (a[at] ?? 0);
}

/** Alan sırası farklı iki değer aynı sayılır. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => Object.hasOwn(y, k) && sameValue(x[k], y[k]));
}

/** Geçmişteki sürümün bugünkü karşılığı; geri dönüş bu sürüm numarasıyla istenir. */
export function currentOf(v: Pick<ConfigVersion, 'kind' | 'key'>, flags: readonly FeatureFlag[], settings: readonly Setting[]): { value: unknown; version: number } | null {
  const f = v.kind === 'flag' ? flags.find((x) => x.key === v.key) : undefined;
  if (f !== undefined) return { value: f.enabled, version: f.version };
  const s = v.kind === 'setting' ? settings.find((x) => x.key === v.key) : undefined;
  return s === undefined ? null : { value: s.value, version: s.version };
}

export const WEIGHTS = ['vibe', 'weather', 'budget', 'drive', 'freshness', 'diversity'] as const satisfies readonly (keyof RankingWeights)[];
export type Weight = (typeof WEIGHTS)[number];
export type WeightForm = Record<Weight, string>;
/** 0,285 → 28,5. */
export const percent = (w: number): number => Math.round(w * 1000) / 10;
export const pointDiff = (from: number, to: number): number => Math.round((to - from) * 1000) / 10;
export const weightForm = (w: RankingWeights): WeightForm => Object.fromEntries(WEIGHTS.map((k) => [k, String(Math.round(w[k] * 100))])) as WeightForm;

/** Yüzde olarak yazılır, toplam 100 olmalıdır; sunucuya 0–1 arası gider. */
export function readWeights(form: WeightForm): { weights: RankingWeights; total: number; bad: Weight[] } {
  const bad: Weight[] = [];
  let total = 0;
  const weights = Object.fromEntries(WEIGHTS.map((k) => {
    const n = whole(form[k], 0, 100);
    if (n === null) bad.push(k);
    total += n ?? 0;
    return [k, (n ?? 0) / 100];
  })) as RankingWeights;
  return { weights, total, bad };
}
export const sameWeights = (a: RankingWeights, b: RankingWeights): boolean => WEIGHTS.every((k) => pointDiff(a[k], b[k]) === 0);
