// A-15 AI yönetimi (ADM-11): saf kurallar. Sınırı, fiyatı ve kararı sunucu verir; burada yazılan değer gönderilmeden okunur ve
// ekranda ne yazacağı seçilir. Tutarlar mikro USD tam sayıdır; metinden hesap yapılır, ondalıklı sayı kullanılmaz.
// lib/ai.test.ts denetler.
import type { AdminOverview, AiActorLimits, AiBudget, AiBudgetLimits, AiCall, AiPrice, AiPriceInput, AiPurpose, AiStatus, AiUsage, FeatureFlag } from './api';
import type { Lang } from './i18n';
import { whole } from './providers.ts';

export const AI_TABS = ['durum', 'kullanim', 'istekler', 'butce', 'fiyatlar'] as const;
export type AiTab = (typeof AI_TABS)[number];
export const PURPOSES = ['parse', 'narrate', 'summary'] as const satisfies readonly AiPurpose[];

type Tone = 'pos' | 'neutral' | 'warn' | 'neg';
export type CallStatus = AiCall['status'];
export const CALL_STATUSES: readonly CallStatus[] = ['ok', 'rejected_output', 'error', 'timeout', 'unknown', 'budget_denied', 'reserved'];
/** Reddedilen ve bütçeden dönen çağrıda kişi hazır metni görür; hata sayılmaz ama bakılır. */
export const CALL_TONE: Record<CallStatus, Tone> = { ok: 'pos', rejected_output: 'warn', error: 'neg', timeout: 'neg', unknown: 'warn', budget_denied: 'warn', reserved: 'neutral' };
/** Devre kesicinin baktığı süre (42 §14); eşikler sunucudan gelir. */
export const BREAKER_MINUTES = 60;
export const AI_SERVICE_TONE: Record<AiStatus['service']['state'], Tone> = { up: 'pos', degraded: 'warn', down: 'neg', unknown: 'neutral', not_configured: 'neutral' };

// --- Tutar ---------------------------------------------------------------------------------------------------

const MICRO = 1_000_000;

/** Küçük tutar sıfır görünmez: bir doların altında dört, binde birinin altında altı hane. `exact`: yuvarlanmaz (fiyat, sınır). */
export function usdText(micros: number, lang: Lang, exact = false): string {
  const digits = exact || (micros > 0 && micros < MICRO / 1000) ? 6 : micros < MICRO ? 4 : 2;
  return new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: digits }).format(micros / MICRO);
}

export type AmountIssue = 'amount' | 'ambiguous';
/**
 * "0,10", "1.5", "$300" → mikro USD. Binlik ayraç kullanılmaz: "1.500" bin beş yüz de bir buçuk da olabilir, tahmin
 * edilmez; bir doların altındaki üç hane ("0,125") açıktır.
 */
export function parseUsd(raw: string): number | AmountIssue {
  const m = /^(\d{1,6})(?:[.,](\d{1,6}))?$/.exec(raw.trim().replace(/^(?:\$|USD)\s*|\s*(?:\$|USD)$/gi, ''));
  if (m === null) return 'amount';
  const [whole_, part] = [m[1] ?? '', m[2] ?? ''];
  if (part.length === 3 && Number(whole_) > 0) return 'ambiguous';
  return Number(whole_) * MICRO + Number(part.padEnd(6, '0'));
}

/** Kayıtlı tutarın alana yazılan hâli; `parseUsd` aynı tutarı geri okur. */
export function usdInput(micros: number | null, lang: Lang): string {
  if (micros === null) return '';
  const units = Math.floor(micros / MICRO);
  let part = String(micros % MICRO).padStart(6, '0').replace(/0+$/, '');
  if (part === '') return String(units);
  if (part.length === 1 || (part.length === 3 && units > 0)) part += '0';
  return `${units}${lang === 'tr' ? ',' : '.'}${part}`;
}

// --- Bütçe ---------------------------------------------------------------------------------------------------

/** Sunucunun kabul ettiği en yüksek değerler (sözleşme `AiBudgetLimits`). */
export const BUDGET_MAX = { calls: 500, actor: 5 * MICRO, day: 1_000 * MICRO, month: 10_000 * MICRO } as const;
export const BUDGET_FIELDS = [
  'user.parse', 'user.narrate', 'user.summary', 'user.costMicros', 'guest.parse', 'guest.narrate', 'guest.summary', 'guest.costMicros',
  'anonymousPoolMicros', 'globalDayMicros', 'globalMonthMicros',
] as const;
export type BudgetField = (typeof BUDGET_FIELDS)[number];
export type BudgetForm = Record<BudgetField, string>;
export const isMoney = (f: BudgetField): boolean => f.endsWith('Micros');
const maxOf = (f: BudgetField): number => (f.endsWith('costMicros') ? BUDGET_MAX.actor : f === 'globalMonthMicros' ? BUDGET_MAX.month : isMoney(f) ? BUDGET_MAX.day : BUDGET_MAX.calls);

export function limitOf(limits: AiBudgetLimits, f: BudgetField): number {
  const [head, tail] = f.split('.') as [keyof AiBudgetLimits, keyof AiActorLimits | undefined];
  const value = limits[head];
  return typeof value === 'number' ? value : value[tail as keyof AiActorLimits];
}
export const budgetForm = (limits: AiBudgetLimits, lang: Lang): BudgetForm =>
  Object.fromEntries(BUDGET_FIELDS.map((f) => [f, isMoney(f) ? usdInput(limitOf(limits, f), lang) : String(limitOf(limits, f))])) as BudgetForm;

export type BudgetIssue = { code: 'calls' | 'money'; max: number } | { code: 'ambiguous' | 'over_day' | 'over_month' };
/** Günlük toplamdan büyük pay ve aylıktan büyük gün yazılmaz: o sınır hiç dolmaz. */
export function readBudget(form: BudgetForm): { limits: AiBudgetLimits; issues: Partial<Record<BudgetField, BudgetIssue>> } {
  const issues: Partial<Record<BudgetField, BudgetIssue>> = {};
  const read = (f: BudgetField): number => {
    const max = maxOf(f);
    const n = isMoney(f) ? parseUsd(form[f]) : (whole(form[f], 0, max) ?? 'amount');
    if (typeof n === 'number' && n <= max) return n;
    issues[f] = n === 'ambiguous' ? { code: 'ambiguous' } : { code: isMoney(f) ? 'money' : 'calls', max };
    return 0;
  };
  const actor = (a: 'user' | 'guest'): AiActorLimits => ({ parse: read(`${a}.parse`), narrate: read(`${a}.narrate`), summary: read(`${a}.summary`), costMicros: read(`${a}.costMicros`) });
  const limits: AiBudgetLimits = { user: actor('user'), guest: actor('guest'), anonymousPoolMicros: read('anonymousPoolMicros'), globalDayMicros: read('globalDayMicros'), globalMonthMicros: read('globalMonthMicros') };
  if (issues.globalDayMicros === undefined) {
    for (const f of ['user.costMicros', 'guest.costMicros', 'anonymousPoolMicros'] as const) if (issues[f] === undefined && limitOf(limits, f) > limits.globalDayMicros) issues[f] = { code: 'over_day' };
    if (issues.globalMonthMicros === undefined && limits.globalDayMicros > limits.globalMonthMicros) issues.globalDayMicros = { code: 'over_month' };
  }
  return { limits, issues };
}

/** Değişen sınırlar, ekrandaki sırayla; onay penceresi yalnız bunları yazar. */
export const budgetChanges = (from: AiBudgetLimits, to: AiBudgetLimits): { field: BudgetField; from: number; to: number }[] =>
  BUDGET_FIELDS.map((field) => ({ field, from: limitOf(from, field), to: limitOf(to, field) })).filter((c) => c.from !== c.to);
/** En yüksek olası harcama artıyor mu: gün ya da ay toplamı yükseliyor. */
export const raisesSpend = (from: AiBudgetLimits, to: AiBudgetLimits): boolean => to.globalDayMicros > from.globalDayMicros || to.globalMonthMicros > from.globalMonthMicros;

export const BUDGET_WARN_PERCENT = 80;
/** Süren çağrılar için ayrılan tutar sınıra dahildir. Sınır 0 ise hiç çağrı yoktur (`off`). */
export function meter(limit: number, spent: number, reserved = 0): { percent: number; tone: 'pos' | 'warn' | 'neg' | 'off' } {
  if (limit <= 0) return { percent: 0, tone: 'off' };
  const percent = Math.floor(((spent + reserved) / limit) * 100);
  return { percent, tone: percent >= 100 ? 'neg' : percent >= BUDGET_WARN_PERCENT ? 'warn' : 'pos' };
}

/** Ekran okuyucunun duyduğu değer çubukla aynı tutarı söyler: harcanan ve süren çağrılara ayrılan birlikte (D8-04). */
export function meterText(t: { off: string; of: (spent: string, limit: string) => string; held: (used: string, limit: string, spent: string, reserved: string) => string }, usd: (micros: number) => string, limit: number, spent: number, reserved = 0): string {
  if (limit <= 0) return t.off;
  return reserved > 0 ? t.held(usd(spent + reserved), usd(limit), usd(spent), usd(reserved)) : t.of(usd(spent), usd(limit));
}

// --- Fiyat ---------------------------------------------------------------------------------------------------

export interface PriceForm { provider: string; model: string; modelVersion: string; input: string; output: string; cacheRead: string; cacheWrite: string; region: string; sourceUrl: string; verifiedOn: string }
export type PriceIssue = 'provider' | 'model' | 'version' | 'price' | 'ambiguous' | 'region' | 'url' | 'day' | 'future' | 'old';
const PRICE_MAX = 1_000 * MICRO;
export const PRICE_MAX_AGE_DAYS = 30;

/** Güncellemede doğrulama günü boş gelir: kaynağa yeniden bakılmadan bugünün tarihi yazılmaz. */
export const priceForm = (p: AiPrice | null, model: string | null, lang: Lang): PriceForm => ({
  provider: p?.provider ?? '', model: p?.model ?? model ?? '', modelVersion: p?.modelVersion ?? '',
  input: usdInput(p?.inputMicrosPerMtok ?? null, lang), output: usdInput(p?.outputMicrosPerMtok ?? null, lang),
  cacheRead: usdInput(p?.cacheReadMicrosPerMtok ?? null, lang), cacheWrite: usdInput(p?.cacheWriteMicrosPerMtok ?? null, lang),
  region: String(p?.regionMultiplier ?? 1).replace('.', lang === 'tr' ? ',' : '.'), sourceUrl: p?.sourceUrl ?? '', verifiedOn: '',
});

const DAY = 86_400_000;
export type PriceValue = Omit<AiPriceInput, 'reason' | 'replacesPriceId'>;
export function readPrice(f: PriceForm, today: string): { value: PriceValue | null; issues: Partial<Record<keyof PriceForm, PriceIssue>> } {
  const issues: Partial<Record<keyof PriceForm, PriceIssue>> = {};
  const text = (k: 'provider' | 'model' | 'modelVersion', re: RegExp, issue: PriceIssue): string => {
    const v = f[k].trim();
    if (!re.test(v)) issues[k] = issue;
    return v;
  };
  const amount = (k: 'input' | 'output' | 'cacheRead' | 'cacheWrite'): number | null => {
    if (f[k].trim() === '' && (k === 'cacheRead' || k === 'cacheWrite')) return null;
    const n = parseUsd(f[k]);
    if (typeof n === 'number' && n > 0 && n <= PRICE_MAX) return n;
    issues[k] = n === 'ambiguous' ? 'ambiguous' : 'price';
    return null;
  };
  const provider = text('provider', /^[a-z0-9_-]{2,40}$/, 'provider');
  const model = text('model', /^[A-Za-z0-9._-]{1,60}$/, 'model');
  const modelVersion = text('modelVersion', /^[A-Za-z0-9._-]{0,40}$/, 'version');
  const prices = { inputMicrosPerMtok: amount('input'), outputMicrosPerMtok: amount('output'), cacheReadMicrosPerMtok: amount('cacheRead'), cacheWriteMicrosPerMtok: amount('cacheWrite') };
  const region = /^\d(?:[.,]\d{1,3})?$/.test(f.region.trim()) ? Number(f.region.trim().replace(',', '.')) : 0;
  if (region < 0.5 || region > 5) issues.region = 'region';
  const sourceUrl = f.sourceUrl.trim();
  const url = URL.canParse(sourceUrl) ? new URL(sourceUrl) : null;
  if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || !url.hostname.includes('.') || sourceUrl.length > 500) issues.sourceUrl = 'url';
  const age = (Date.parse(today) - Date.parse(f.verifiedOn)) / DAY;
  if (Number.isNaN(age)) issues.verifiedOn = 'day';
  else if (age < 0) issues.verifiedOn = 'future';
  else if (age > PRICE_MAX_AGE_DAYS) issues.verifiedOn = 'old';
  const { inputMicrosPerMtok, outputMicrosPerMtok } = prices;
  if (Object.keys(issues).length > 0 || inputMicrosPerMtok === null || outputMicrosPerMtok === null) return { value: null, issues };
  return { value: { provider, model, modelVersion: modelVersion === '' ? null : modelVersion, ...prices, inputMicrosPerMtok, outputMicrosPerMtok, regionMultiplier: region, sourceUrl, verifiedOn: f.verifiedOn }, issues };
}

/** Yanlış birimin işareti (1000 token başına yazılmış fiyat gibi): eski fiyatın on katı ya da onda biri. */
export const priceJump = (from: AiPrice | null, to: PriceValue): boolean =>
  from !== null && ([[from.inputMicrosPerMtok, to.inputMicrosPerMtok], [from.outputMicrosPerMtok, to.outputMicrosPerMtok]] as const).some(([a, b]) => a > 0 && (b >= a * 10 || b * 10 <= a));

// --- Kullanım ------------------------------------------------------------------------------------------------

export const USAGE_RANGES = [7, 28, 90] as const;
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const istanbulDay = (at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
export const lastDays = (n: number, today: string): { from: string; to: string } => ({ from: addDays(today, 1 - n), to: today });

type UsageDay = AiUsage['days'][number];
type Counts = Omit<UsageDay, 'date' | 'purpose'>;
const ZERO: Counts = { calls: 0, succeeded: 0, rejected: 0, failed: 0, denied: 0, inputTokens: 0, outputTokens: 0, costMicros: 0 };
export const totals = (days: readonly UsageDay[]): Counts =>
  days.reduce<Counts>((sum, d) => Object.fromEntries((Object.keys(ZERO) as (keyof Counts)[]).map((k) => [k, sum[k] + d[k]])) as unknown as Counts, ZERO);
/** Çağrı olmayan gün de listededir; `purpose` boşsa bütün kullanım yerleri. */
export function perDay(usage: Pick<AiUsage, 'from' | 'to' | 'days'>, purpose: string): (Counts & { date: string })[] {
  const out: (Counts & { date: string })[] = [];
  for (let date = usage.from; date <= usage.to; date = addDays(date, 1)) out.push({ date, ...totals(usage.days.filter((d) => d.date === date && (purpose === '' || d.purpose === purpose))) });
  return out;
}
/** Yüzde, bir ondalıkla; payda sıfırsa null: "yüzde 0" ile "hiç çağrı yok" ayrıdır. */
export const share = (part: number, all: number): number | null => (all > 0 ? Math.round((part / all) * 1000) / 10 : null);
/** Modelin yanıtlarından doğrulayıcının geri çevirdiği pay. */
export const rejectShare = (c: Pick<Counts, 'succeeded' | 'rejected'>): number | null => share(c.rejected, c.succeeded + c.rejected);

// --- Durum ---------------------------------------------------------------------------------------------------

export type AiBlocker = 'flag' | 'service_missing' | 'service_down' | 'service_unknown' | 'llm' | 'model_unset' | 'model_mismatch' | 'price' | 'budget_unreadable' | 'budget_zero';
/** Ücretli bir çağrının başlamasını engelleyen her şey, giderilme sırasıyla. Boşsa AI çalışır. */
export function aiBlockers(s: AiStatus, budget: Pick<AiBudget, 'limits' | 'readable'>, flags: readonly Pick<FeatureFlag, 'key' | 'enabled'>[]): AiBlocker[] {
  const { state } = s.service;
  const { connected, reported, expected, priced } = s.model;
  const service = { up: null, degraded: 'service_down', down: 'service_down', unknown: 'service_unknown', not_configured: 'service_missing' } as const;
  const all: [boolean, AiBlocker | null][] = [
    [true, service[state]],
    [connected === false && state !== 'not_configured', 'llm'],
    [connected === true && expected !== null && reported !== expected, 'model_mismatch'],
    // Beklenen modeli uygulama sunucusu bildirir: bildirim yokken eksik olan model değil, bildirimin kendisidir.
    [expected === null && state !== 'unknown' && state !== 'not_configured', 'model_unset'],
    [expected !== null && !priced, 'price'],
    [!budget.readable, 'budget_unreadable'],
    [budget.readable && (budget.limits.globalDayMicros === 0 || budget.limits.globalMonthMicros === 0), 'budget_zero'],
    [flags.find((f) => f.key === 'ai.enabled')?.enabled !== true, 'flag'],
  ];
  return all.flatMap(([on, code]) => (on && code !== null ? [code] : []));
}

/** Oran olan ölçüm yüzdeyle, sayım olan sayıyla yazılır. */
export const isShare = (metric: string): boolean => /(?:_rate|_accuracy|_f1)$/.test(metric);

export type AiCodeKind = { kind: 'http'; status: string } | { kind: 'reject'; by: 'ai' | 'api'; reason: string } | { kind: 'code' };
/** `http_500`, `v4_numeric_in_text` (AI servisinin denetimi), `r_length` (uygulamanın son denetimi); ötekiler sabit koddur. */
export function readCode(code: string): AiCodeKind {
  const http = /^http_([0-9]{3})$/.exec(code);
  if (http) return { kind: 'http', status: http[1] as string };
  const reject = /^([vsr])[0-9]?_([a-z_]+)$/.exec(code);
  return reject ? { kind: 'reject', by: reject[1] === 'r' ? 'api' : 'ai', reason: reject[2] as string } : { kind: 'code' };
}

/** A-01 kartı ve üst çubuktaki zil için: AI açıkken bakılması gereken durumlar. AI kapalıyken hiçbiri sorun değildir. */
export function aiAlerts(ai: AdminOverview['ai']): { service: boolean; breaker: boolean; budget: { percent: number; full: boolean } | null; closed: boolean } {
  if (!ai.enabled) return { service: false, breaker: false, budget: null, closed: false };
  const m = meter(ai.dayLimitMicros, ai.costTodayMicros);
  return { service: ai.service !== 'up', breaker: ai.breakerOpen, budget: m.tone === 'warn' || m.tone === 'neg' ? { percent: m.percent, full: m.tone === 'neg' } : null, closed: m.tone === 'off' };
}
