// api-admin istemcisi (43-openapi-admin.yaml). Aynı origin; çerezler HttpOnly (`__Host-asid`, `__Host-acsrf`,
// `__Host-aoidc`), sayfa okuyamaz. CSRF token'ı yalnız bellekte tutulur ve her yazmada `X-CSRF-Token` başlığıyla
// gönderilir (WEB-03); tarayıcı Origin'i kendisi ekler. Yetki kararı sunucudadır: burada yalnız sonuca göre yönlendirme.
import type { AdminSchemas } from '@travel/contract';

export type AdminMe = AdminSchemas['AdminMe'];
export type AdminOverview = AdminSchemas['AdminOverview'];
export type AdminOidcStart = AdminSchemas['AdminOidcStartResult'];
export type AdminPasswordLoginResult = AdminSchemas['AdminPasswordLoginResult'];
/** Bu kurulumda açık giriş yolları (`GET /admin/v1/auth/methods`). */
/**
 * Giriş yolları. `sso`: ortamdaki kurumsal OIDC (yerelde deneme kimlik sağlayıcısı); giriş ekranında düğmesi yok.
 * `google` ve `apple`: panelde Entegrasyonlar'dan anahtarı girilmiş gerçek sağlayıcı (ADM-16); arka uç henüz
 * dönmüyorsa kapalı sayılır, düğme yanlış yere gitmez.
 */
export interface AuthMethods { sso: boolean; register: boolean; phone: boolean; google: boolean; apple: boolean }
export type AdminRole = 'ops_editor' | 'ops_verifier' | 'moderator' | 'support' | 'admin';
export type AdminUser = AdminSchemas['AdminUser'];
export type RoleChangeRequest = AdminSchemas['RoleChangeRequest'];
export type AuditLogEntry = AdminSchemas['AuditLogEntry'];
// ADM-10: sistem durumu (A-14), gönderimler (A-19), raporlar (A-20).
export type SystemStatus = AdminSchemas['SystemStatus'];
export type SystemQueue = AdminSchemas['SystemQueue'];
export type SystemService = AdminSchemas['SystemService'];
export type JobRun = AdminSchemas['JobRun'];
export type JobCommand = AdminSchemas['JobCommand'];
export type JobCommandKind = JobCommand['kind'];
export type RetentionStep = AdminSchemas['RetentionStep'];
export type DeliverySummary = AdminSchemas['DeliverySummary'];
export type EmailDelivery = AdminSchemas['EmailDelivery'];
export type SmsDelivery = AdminSchemas['SmsDelivery'];
export type IysDelivery = AdminSchemas['IysDelivery'];
export type AnalyticsSummary = AdminSchemas['AnalyticsSummary'];
export type AnalyticsEventTotals = AnalyticsSummary['events'][number];
export type SearchDemand = AdminSchemas['SearchDemand'];
export type DemandRow = AdminSchemas['DemandRow'];
export const ADMIN_ROLES: readonly AdminRole[] = ['ops_editor', 'ops_verifier', 'moderator', 'support', 'admin'];

export interface Page<T> {
  items: T[];
  page: { nextCursor: string | null; limit: number };
}

/** Denetim kaydı süzgeci (ADM-07 AC3); aralık zorunlu, en fazla 31 gün (sunucu da denetler). */
export interface AuditQuery {
  from: string;
  to: string;
  actorId?: string;
  action?: string;
  objectType?: string;
  objectId?: string;
  requestId?: string;
  cursor?: string;
}

function qs(params: Record<string, string | undefined>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.set(k, v);
  return u.toString();
}

/** Yönetici sayısı küçük: bütün sayfalar okunur (en fazla 10 sayfa × 100). */
async function allAdminUsers(): Promise<AdminUser[]> {
  const out: AdminUser[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await call<Page<AdminUser>>('GET', `/admin/v1/admin-users?${qs({ limit: '100', cursor })}`);
    out.push(...page.items);
    if (page.page.nextCursor === null) break;
    cursor = page.page.nextCursor;
  }
  return out;
}

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code?: string;
  /** Doğrulama hatasında alan bazında hatalar (INP-01): JSON Pointer + makine kodu. */
  errors?: readonly { pointer: string; code: string; detail?: string }[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: Problem | null,
    /** 429'da `RateLimit-Reset` (saniye); yoksa null. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(problem?.title ?? `HTTP ${status}`);
  }

  /** Problem türünün son parçası (`…/problems/mfa-required` → `mfa-required`). */
  get kind(): string {
    const t = this.problem?.type ?? '';
    return t.slice(t.lastIndexOf('/') + 1);
  }
}

let csrf: string | null = null;

/** Oturum öncesi uçlar: CSRF token'ı yok (oturuma bağlıdır); sunucu Origin ve Fetch Metadata'ya bakar (WEB-03). */
const PRE_SESSION = [
  '/admin/v1/auth/oidc/',
  '/admin/v1/auth/password/login',
  '/admin/v1/auth/password/verify',
  '/admin/v1/auth/password/forgot',
  '/admin/v1/auth/password/reset',
  '/admin/v1/auth/password/register',
  '/admin/v1/auth/phone/start',
  '/admin/v1/auth/phone/verify',
  // ADM-16: Google ve Apple ile girişin başlangıcı ve dönüşü (oturum henüz yok; girişim çerezi ve state bağlar).
  '/admin/v1/auth/social/',
];

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** `auto`: ekranın kendiliğinden yenilemesi; sunucu oturumun boşta kalma süresini uzatmaz. */
async function call<T>(method: Method, path: string, body?: unknown, auto = false): Promise<T> {
  try {
    return await send<T>(method, path, body, auto);
  } catch (err) {
    // Token oturuma bağlı: oturum yenilendiyse (giriş, yeniden doğrulama) bir kez yeni token alınıp tekrar denenir.
    if (err instanceof ApiError && err.kind === 'csrf-failed' && method !== 'GET') {
      csrf = null;
      return send<T>(method, path, body);
    }
    throw err;
  }
}

async function send<T>(method: Method, path: string, body?: unknown, auto = false): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (auto) headers['X-Background-Refresh'] = '1';
  if (method !== 'GET') {
    if (csrf === null && !PRE_SESSION.some((p) => path.startsWith(p))) await refreshCsrf();
    if (csrf !== null) headers['X-CSRF-Token'] = csrf;
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const json: unknown = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) {
    const reset = Number(res.headers.get('ratelimit-reset') ?? res.headers.get('retry-after') ?? NaN);
    const wait = res.status === 429 && Number.isFinite(reset) && reset > 0 ? Math.min(Math.ceil(reset), 86_400) : null;
    throw new ApiError(res.status, (json as Problem | null) ?? null, wait);
  }
  return json as T;
}

export async function refreshCsrf(): Promise<void> {
  const r = await send<{ csrfToken: string }>('GET', '/admin/v1/auth/csrf');
  csrf = r.csrfToken;
}

export function forgetCsrf(): void {
  csrf = null;
}

export const api = {
  me: () => call<AdminMe>('GET', '/admin/v1/me'),
  unlinkIdentity: (provider: SocialProvider) => send('DELETE', `/admin/v1/me/identities/${provider}`),
  overview: (auto = false) => call<AdminOverview>('GET', '/admin/v1/overview', undefined, auto),
  // E-posta yalnız IdP'ye hesap seçimi ipucudur (login_hint); boşsa gövde gönderilmez.
  startSso: (loginHint?: string) =>
    call<AdminOidcStart>('POST', '/admin/v1/auth/oidc/start', loginHint === undefined ? undefined : { loginHint }),
  completeSso: async (input: { attemptId: string; code: string; state: string }) => {
    const me = await call<AdminMe>('POST', '/admin/v1/auth/oidc/callback', input);
    forgetCsrf();
    return me;
  },
  startReauth: () => call<AdminOidcStart>('POST', '/admin/v1/auth/reauth'),
  /** Bu kurulumda açık giriş yolları (oturum öncesi). Şifreli giriş her zaman açık. Yanıt güvenilmez: biçimi tutmayan
   *  alan "açık" sayılır, uçların kendisi yine yanıt verir. */
  authMethods: async (): Promise<AuthMethods> => {
    const r = await call<{ sso?: unknown; register?: unknown; phone?: unknown; google?: unknown; apple?: unknown } | null>('GET', '/admin/v1/auth/methods');
    // Telefon yalnız açıkça açıksa çizilir: SMS sağlayıcısı olmayan kurulumda düğme görünmez (sahte başarı yok).
    return { sso: r?.sso !== false, register: r?.register !== false, phone: r?.phone === true, google: r?.google === true, apple: r?.apple === true };
  },
  // Telefonla giriş (ADM-15): 1. adım her durumda aynı 202 ve `challenge` (numaranın kayıtlı olup olmadığı sızmaz;
  // AUT-02). 2. adım SMS koduyla şifreli girişin 1. adımıyla aynı bileti verir; oturum doğrulayıcı koduyla açılır (AUT-01).
  phoneStart: (input: { phone: string }) => call<{ challenge: string }>('POST', '/admin/v1/auth/phone/start', input),
  phoneVerify: (input: { challenge: string; code: string }) =>
    call<AdminPasswordLoginResult>('POST', '/admin/v1/auth/phone/verify', input),
  // Şifreli giriş (AUT-01): 1. adım oturum açmaz, bilet çerezi yazar; 2. adım kodla oturumu açar.
  passwordLogin: (input: { identifier: string; password: string }) =>
    call<AdminPasswordLoginResult>('POST', '/admin/v1/auth/password/login', input),
  passwordVerify: async (code: string) => {
    const me = await call<AdminMe>('POST', '/admin/v1/auth/password/verify', { code });
    forgetCsrf();
    return me;
  },
  // Kayıt ve e-postayla şifre yenileme (ADM-14; oturum öncesi). İstek uçları her durumda aynı 202'yi döner (hesabın
  // varlığı sızmaz; AUT-02). Token yalnız e-postadaki bağlantının `#` parçasında gelir; burada yalnız gövdeye girer.
  passwordForgot: (input: { identifier: string }) => call<void>('POST', '/admin/v1/auth/password/forgot', input),
  passwordReset: (input: { token: string; password: string }) => call<void>('POST', '/admin/v1/auth/password/reset', input),
  passwordRegister: (input: { username: string; email: string; name: string; password: string }) =>
    call<void>('POST', '/admin/v1/auth/password/register', input),
  passwordRegisterConfirm: (input: { token: string }) => call<void>('POST', '/admin/v1/auth/password/register/confirm', input),
  // Şifreli hesapta yeniden doğrulama: oturumlu, CSRF'li; SSO hesabı `startReauth` kullanır.
  passwordReauth: (input: { password: string; code: string }) => call<AdminMe>('POST', '/admin/v1/auth/password/reauth', input),
  // A-18 Yöneticiler (ADM-07)
  adminUsers: allAdminUsers,
  adminUser: (id: string) => call<AdminUser>('GET', `/admin/v1/admin-users/${encodeURIComponent(id)}`),
  deactivateAdmin: (id: string, input: { reason: string; version: number }) =>
    call<AdminUser>('POST', `/admin/v1/admin-users/${encodeURIComponent(id)}/deactivate`, input),
  roleRequests: (status?: 'pending' | 'approved' | 'rejected' | 'expired', cursor?: string) =>
    call<Page<RoleChangeRequest>>('GET', `/admin/v1/role-change-requests?${qs({ status, cursor, limit: '100' })}`),
  requestRole: (input: { targetAdminUserId: string; role: AdminRole; action: 'grant' | 'revoke'; reason: string }) =>
    call<RoleChangeRequest>('POST', '/admin/v1/role-change-requests', input),
  approveRole: (id: string, input: { version: number; note?: string }) =>
    call<RoleChangeRequest>('POST', `/admin/v1/role-change-requests/${encodeURIComponent(id)}/approve`, input),
  rejectRole: (id: string, input: { version: number; note?: string }) =>
    call<RoleChangeRequest>('POST', `/admin/v1/role-change-requests/${encodeURIComponent(id)}/reject`, input),
  // A-17 Denetim kaydı (ADM-07): admin herkesi, diğer roller yalnız kendini görür (Karar 17).
  auditLogs: (q: AuditQuery) => call<Page<AuditLogEntry>>('GET', `/admin/v1/audit-logs?${qs({ ...q, limit: '50' })}`),
  auditLog: (id: string) => call<AuditLogEntry>('GET', `/admin/v1/audit-logs/${encodeURIComponent(id)}`),
  myAuditLogs: (q: Omit<AuditQuery, 'actorId'>) => call<Page<AuditLogEntry>>('GET', `/admin/v1/me/audit-logs?${qs({ ...q, limit: '50' })}`),
  // A-14 Sistem durumu (ADM-10): kuyruğa panel dokunmaz; komut tabloya yazılır, arka plan işçisi uygular.
  systemStatus: (auto = false) => call<SystemStatus>('GET', '/admin/v1/system/status', undefined, auto),
  jobRuns: (q: { queue?: string; outcome?: string; trigger?: string; from?: string; cursor?: string }) =>
    call<Page<JobRun>>('GET', `/admin/v1/system/job-runs?${qs({ ...q, limit: '50' })}`),
  jobCommands: (q: { queue?: string; status?: string; cursor?: string }, auto = false) =>
    call<Page<JobCommand>>('GET', `/admin/v1/system/job-commands?${qs({ ...q, limit: '50' })}`, undefined, auto),
  sendJobCommand: (queue: string, input: { kind: JobCommandKind; reason: string; jobRunId?: string }) =>
    call<JobCommand>('POST', `/admin/v1/system/queues/${encodeURIComponent(queue)}/commands`, input),
  retentionSteps: async (): Promise<RetentionStep[]> => (await call<{ items: RetentionStep[] }>('GET', '/admin/v1/system/retention')).items,
  // A-19 Gönderimler (ADM-10): alıcı maskeli gelir (LOG-02).
  deliverySummary: (auto = false) => call<DeliverySummary>('GET', '/admin/v1/deliveries/summary', undefined, auto),
  emailDeliveries: (q: { status?: string; category?: string; template?: string; cursor?: string }) =>
    call<Page<EmailDelivery>>('GET', `/admin/v1/deliveries/emails?${qs({ ...q, limit: '50' })}`),
  smsDeliveries: (q: { status?: string; cursor?: string }) =>
    call<Page<SmsDelivery>>('GET', `/admin/v1/deliveries/sms?${qs({ ...q, limit: '50' })}`),
  iysDeliveries: (q: { status?: string; cursor?: string }) =>
    call<Page<IysDelivery>>('GET', `/admin/v1/deliveries/iys?${qs({ ...q, limit: '50' })}`),
  // A-20 Raporlar (ADM-10): yalnız toplu sayı.
  analyticsSummary: (q: { weeks: number; days: number }) =>
    call<AnalyticsSummary>('GET', `/admin/v1/analytics/summary?${qs({ weeks: String(q.weeks), days: String(q.days) })}`),
  searchDemand: (days: number) => call<SearchDemand>('GET', `/admin/v1/analytics/demand?${qs({ days: String(days) })}`),
  logout: async () => {
    await call<void>('POST', '/admin/v1/auth/logout');
    forgetCsrf();
  },
  // Google ve Apple ile giriş (ADM-16): ilk adım; sonuç şifre girişindeki gibi doğrulayıcı kodu adımına geçer.
  socialStart: (provider: SocialProvider) =>
    call<{ authorizationUrl: string }>('POST', `/admin/v1/auth/social/${provider}/start`),
  googleCallback: (input: { code: string; state: string }) =>
    call<AdminPasswordLoginResult>('POST', '/admin/v1/auth/social/google/callback', input),
  appleFinish: (input: { handoff: string }) =>
    call<AdminPasswordLoginResult>('POST', '/admin/v1/auth/social/apple/finish', input),
  // A-16 Entegrasyonlar, giriş yolları (ADM-16; yalnız admin rolü). Yazmalar yeniden doğrulama ister; sırlar yalnız
  // gönderilir, yanıtta hiçbir zaman dönmez (son 4 karakter ipucu hariç).
  loginProviders: async (): Promise<LoginProvider[]> =>
    (await call<{ items: LoginProvider[] }>('GET', '/admin/v1/integrations/login-providers')).items,
  saveLoginProvider: (provider: LoginProviderId, input: LoginProviderInput) =>
    call<LoginProvider>('PUT', `/admin/v1/integrations/login-providers/${provider}`, input),
  removeLoginProvider: (provider: LoginProviderId) => call<void>('DELETE', `/admin/v1/integrations/login-providers/${provider}`),
  testSms: () => call<{ to: string }>('POST', '/admin/v1/integrations/login-providers/sms/test'),
};

export type LoginProviderId = 'google' | 'apple' | 'sms';
export type SocialProvider = 'google' | 'apple';

/** Bir giriş yolunun panelde görünen hâli: gizli olmayan ayarlar tam, sırlar yalnız "kayıtlı mı" ve son 4 karakter. */
export interface LoginProvider {
  provider: LoginProviderId;
  enabled: boolean;
  ready: boolean;
  settings: Record<string, string>;
  secrets: Record<string, { set: boolean; hint: string | null }>;
  callbackUrl: string | null;
  domain: string | null;
  version: number;
  updatedAt: string | null;
  updatedBy: { id: string; displayName: string } | null;
}

/** `secrets` içinde verilmeyen alan eskisi kalır; `null` siler. */
export interface LoginProviderInput {
  version: number;
  enabled: boolean;
  settings: Record<string, string>;
  secrets?: Record<string, string | null>;
}

/** Girişim kimliği yalnız bu sekmede (IdP dönüşünde gönderilir; çerezdeki bağlama değeriyle eşleşmeli). */
const ATTEMPT_KEY = 'travel-admin.sso';

export interface PendingSso {
  attemptId: string;
  purpose: 'login' | 'reauth';
  returnTo: string;
}

export function rememberSso(p: PendingSso): void {
  sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(p));
}

export function takeSso(): PendingSso | null {
  const raw = sessionStorage.getItem(ATTEMPT_KEY);
  sessionStorage.removeItem(ATTEMPT_KEY);
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw) as Partial<PendingSso>;
    if (typeof v.attemptId !== 'string' || (v.purpose !== 'login' && v.purpose !== 'reauth')) return null;
    return { attemptId: v.attemptId, purpose: v.purpose, returnTo: safeReturn(v.returnTo) };
  } catch {
    return null;
  }
}

/** Açık yönlendirme yok: yalnız panel içi yol (`/` ile başlar, `//` ya da `/\` değil). */
export function safeReturn(v: unknown): string {
  if (typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\')) return '/';
  return v.length > 200 ? '/' : v;
}

/** IdP'ye yönlendirme: yalnız https ya da (yerel geliştirme) loopback adresi. */
export function goToIdp(url: string): void {
  const u = new URL(url);
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) throw new Error('IdP adresi güvenli değil');
  window.location.assign(u.toString());
}
