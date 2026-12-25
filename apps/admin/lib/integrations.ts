// A-16 Entegrasyonlar (ADM-12): saf kurallar. Durumu ve grubu sunucu verir; burada sıra, renk, adres süzgeci ve kod metni seçilir.
// lib/integrations.test.ts denetler.
import type { IntegrationStatus, SecurityEvent, SecuritySummary } from './api';
import type { integrationsTr } from './i18n-integrations';
import { type OpsCodes, reasonText } from './ops-codes.ts';

type Texts = typeof integrationsTr;
type Tone = 'pos' | 'neutral' | 'warn' | 'neg';

export const INTEGRATION_TABS = ['durum', 'giris', 'guvenlik'] as const;
export type IntegrationTab = (typeof INTEGRATION_TABS)[number];

export type IntegrationId = IntegrationStatus['integration'];
export type ManageTarget = keyof Texts['status']['manage'];
export const GROUPS: readonly { id: keyof Texts['status']['groups']; items: readonly IntegrationId[] }[] = [
  { id: 'data', items: ['weather', 'air_quality', 'marine', 'earthquakes', 'routing', 'offers'] },
  { id: 'sending', items: ['email', 'sms', 'push', 'iys'] },
  { id: 'login', items: ['captcha', 'site_google', 'site_apple', 'admin_google', 'admin_apple', 'admin_sso'] },
];
export const MANAGE_HREF: Record<ManageTarget, string> = { providers: '/saglayicilar', login: '/entegrasyonlar#giris', deliveries: '/gonderimler', system: '/sistem' };
/** Bağlantının yönetildiği ekran; sunucu ayarından gelenlerin panelde ekranı yoktur. */
export const MANAGED_IN: Partial<Record<IntegrationId, ManageTarget>> = {
  offers: 'providers', sms: 'login', admin_google: 'login', admin_apple: 'login', email: 'deliveries', push: 'deliveries', iys: 'deliveries', weather: 'system', air_quality: 'system', marine: 'system', earthquakes: 'system', routing: 'system',
};

export const STATE_TONE: Record<IntegrationStatus['state'], Tone> = { ok: 'pos', failing: 'neg', down: 'neg', idle: 'neutral', off: 'neutral', unknown: 'warn' };
export const needsLook = (i: Pick<IntegrationStatus, 'state'>): boolean => i.state === 'failing' || i.state === 'down' || i.state === 'unknown';
export const isOn = (i: Pick<IntegrationStatus, 'mode'>): boolean => i.mode === 'live' || i.mode === 'test';

/** Sağlayıcının kendi adı; çevrilmez. */
export const PROVIDER_NAMES: Record<string, string> = {
  open_meteo: 'Open-Meteo', emsc: 'EMSC SeismicPortal', valhalla: 'Valhalla', viator: 'Viator', netgsm: 'NetGSM', iletimerkezi: 'İleti Merkezi', turnstile: 'Cloudflare Turnstile', hcaptcha: 'hCaptcha', google: 'Google', apple: 'Apple', oidc: 'OpenID Connect',
};
export function providerName(t: Pick<Texts, 'providers'>, code: string): string {
  if (Object.hasOwn(t.providers, code)) return t.providers[code] as string;
  return Object.hasOwn(PROVIDER_NAMES, code) ? (PROVIDER_NAMES[code] as string) : code;
}

/** Bağlantı hatasının okunur nedeni; tanınmayan kod gizlenmez. */
export function connectionError(t: Pick<Texts, 'codes' | 'http'>, ops: OpsCodes, code: string): string {
  if (Object.hasOwn(t.codes, code)) return t.codes[code] as string;
  const http = /^http_([0-9]{3})$/.exec(code);
  return http ? t.http(http[1] as string) : reasonText(ops, code);
}

// --- Güvenlik olayları ---------------------------------------------------------------------------------------

export type SecurityCategory = SecurityEvent['category'];
export type Severity = SecurityEvent['severity'];
export type Decision = NonNullable<SecurityEvent['decision']>;
export const CATEGORIES: readonly SecurityCategory[] = ['login_failed', 'session', 'access_denied', 'rate_limit', 'payout', 'unmask', 'personal_data', 'admin', 'invite', 'other'];
/** Üstte her zaman görünen dört sayı (sahibin istediği sıra: IBAN, maske, başarısız giriş, hız sınırı). */
export const HEADLINES: readonly SecurityCategory[] = ['payout', 'unmask', 'login_failed', 'rate_limit'];
export const SEVERITIES: readonly Severity[] = ['info', 'low', 'medium', 'high', 'critical'];
export const DECISIONS: readonly Decision[] = ['allow', 'deny', 'error'];
export const SEVERITY_TONE: Record<Severity, Tone> = { info: 'neutral', low: 'neutral', medium: 'warn', high: 'neg', critical: 'neg' };
export const SECURITY_RANGES = [1, 7, 30] as const satisfies readonly SecuritySummary['days'][];
export const DEFAULT_RANGE = 7;

export type Only = { kind: 'actor' | 'subject' | 'request'; value: string };
export interface SecurityFilter {
  days: number;
  category: SecurityCategory | '';
  minSeverity: Severity | '';
  decision: Decision | '';
  only: Only | null;
  /** Açık olay. */
  open: string | null;
}
export const NO_FILTER: SecurityFilter = { days: DEFAULT_RANGE, category: '', minSeverity: '', decision: '', only: null, open: null };

const ANY = '-';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ONLY: Record<Only['kind'], RegExp> = { actor: UUID, subject: /^[0-9a-f]{16}$/, request: /^[\w-]{1,64}$/ };
const pick = <T extends string>(all: readonly T[], raw: string | undefined): T | '' => all.find((x) => x === raw) ?? '';

/** `#guvenlik/<gün>/<grup>/<önem>/<karar>/<kişi, adres ya da istek>/<olay>`; yalnız sabit kod ve kimlik yazılır, bozuk parça yok sayılır. */
export function readSecurityHash(parts: readonly string[]): SecurityFilter {
  const [days, category, severity, decision, only = '', open = ''] = parts;
  const [kind, value = ''] = only.split(':');
  const known = (['actor', 'subject', 'request'] as const).find((k) => k === kind);
  return {
    days: SECURITY_RANGES.find((n) => String(n) === days) ?? DEFAULT_RANGE,
    category: pick(CATEGORIES, category),
    minSeverity: pick(SEVERITIES, severity),
    decision: pick(DECISIONS, decision),
    only: known !== undefined && ONLY[known].test(value) ? { kind: known, value } : null,
    open: UUID.test(open) ? open : null,
  };
}

export function securityHash(f: SecurityFilter): string[] {
  const parts = [String(f.days), f.category || ANY, f.minSeverity || ANY, f.decision || ANY, f.only === null ? ANY : `${f.only.kind}:${f.only.value}`, f.open ?? ANY];
  while (parts.at(-1) === ANY) parts.pop();
  return parts.length === 1 && f.days === DEFAULT_RANGE ? [] : parts;
}

export interface SecurityQuery { from: string; to: string; category?: string; minSeverity?: string; decision?: string; actorId?: string; subjectKey?: string; requestId?: string }
/** İlk gün İstanbul gece yarısından başlar (özet sayılarıyla aynı aralık); bitiş bir dakika ileride: az önceki olay da görünür. */
export function securityQuery(f: Omit<SecurityFilter, 'open'>, firstDay: string, now: Date): SecurityQuery {
  const q: SecurityQuery = { from: new Date(`${firstDay}T00:00:00+03:00`).toISOString(), to: new Date(now.getTime() + 60_000).toISOString() };
  if (f.category !== '') q.category = f.category;
  if (f.minSeverity !== '') q.minSeverity = f.minSeverity;
  if (f.decision !== '') q.decision = f.decision;
  if (f.only !== null) q[({ actor: 'actorId', subject: 'subjectKey', request: 'requestId' } as const)[f.only.kind]] = f.only.value;
  return q;
}

export const eventName = (t: Pick<Texts, 'events'>, type: string): string => (Object.hasOwn(t.events, type) ? (t.events[type] as string) : type);

/** Neden kodunun okunur adı; hız sınırında neden aşılan sınırın adıdır. Tanınmayan kod gizlenmez. */
export function eventReason(t: Pick<Texts, 'reasons' | 'limitReason' | 'statusReason'>, e: Pick<SecurityEvent, 'type' | 'reasonCode'>): string | null {
  if (e.reasonCode === null) return null;
  if (e.type === 'ratelimit.exceeded') return t.limitReason(e.reasonCode);
  if (Object.hasOwn(t.reasons, e.reasonCode)) return t.reasons[e.reasonCode] as string;
  return e.reasonCode.startsWith('status_') ? t.statusReason : e.reasonCode;
}
