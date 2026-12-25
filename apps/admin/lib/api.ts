// api-admin istemcisi (43-openapi-admin.yaml). Aynı origin; çerezler HttpOnly (`__Host-asid`, `__Host-acsrf`,
// `__Host-aoidc`), sayfa okuyamaz. CSRF token'ı yalnız bellekte tutulur ve her yazmada `X-CSRF-Token` başlığıyla
// gönderilir (WEB-03); tarayıcı Origin'i kendisi ekler. Yetki kararı sunucudadır: burada yalnız sonuca göre yönlendirme.
import type { AdminSchemas } from '@travel/contract';
import type { SecurityQuery } from './integrations';
import { readAll } from './pages';

export type AdminMe = AdminSchemas['AdminMe'];
export type AdminOverview = AdminSchemas['AdminOverview'];
export type AdminOidcStart = AdminSchemas['AdminOidcStartResult'];
export type AdminPasswordLoginResult = AdminSchemas['AdminPasswordLoginResult'];
/** Bu kurulumda açık giriş yolları (`GET /admin/v1/auth/methods`). */
/**
 * Giriş yolları. `sso`: ortamdaki kurumsal OIDC. Düğmesi yalnız kurumsal sağlayıcı bağlıyken çizilir (Karar 39, `showCompanyLogin`).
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
export type PlaceQuestionReport = AdminSchemas['PlaceQuestionReport'];
export type DemandRow = AdminSchemas['DemandRow'];
// ADM-01, ADM-02, ADM-03: tesisler (A-02, A-03), dört göz (A-04), belge doğrulama (A-05), medya (A-07).
export type CatalogOptions = AdminSchemas['CatalogOptions'];
export type AdminPlace = AdminSchemas['AdminPlace'];
export type PlaceBlocker = AdminSchemas['PlaceBlocker'];
export type PlaceCreateInput = AdminSchemas['PlaceCreateInput'];
export type PlacePatch = AdminSchemas['PlacePatch'];
export type FieldSource = AdminSchemas['FieldSource'];
export type Unit = AdminSchemas['Unit'];
export type Experience = AdminSchemas['Experience'];
export type Season = AdminSchemas['Season'];
export type Holiday = AdminSchemas['Holiday'];
export type HolidayInput = AdminSchemas['HolidayInput'];
export type HolidayCalendar = AdminSchemas['HolidayCalendar'];
export type LongWeekend = AdminSchemas['LongWeekend'];
export type PushDelivery = AdminSchemas['PushDelivery'];
export type MarketingDecisions = AdminSchemas['MarketingDecisions'];
export type NatureAlert = AdminSchemas['AdminNatureAlert'];
export type NatureAlertInput = AdminSchemas['NatureAlertInput'];
export type ContactChannel = AdminSchemas['ContactChannel'];
export type PriceObservation = AdminSchemas['PriceObservation'];
export type AdminLicense = AdminSchemas['AdminLicense'];
export type LicenseListItem = AdminSchemas['LicenseListItem'];
export type LicenseVerification = AdminSchemas['LicenseVerification'];
export type Revision = AdminSchemas['Revision'];
export type DiffEntry = AdminSchemas['DiffEntry'];
export type AdminMedia = AdminSchemas['AdminMedia'];
// ADM-06: bildirim kuyruğu (A-06).
export type AdminReport = AdminSchemas['AdminReport'];
export type ReportAssignee = AdminSchemas['ReportAssignee'];
export type OfficialNoticeInput = AdminSchemas['OfficialNoticeInput'];
export type ReportPatch = AdminSchemas['ReportPatch'];
export type TakedownInput = AdminSchemas['BulkTakedownInput'];
export type TakedownResult = AdminSchemas['BulkTakedownResult'];
// ADM-09: bayraklar ve ayarlar (A-10), sıralama (A-11), kapalı beta (A-12).
export type FeatureFlag = AdminSchemas['FeatureFlag'];
export type Setting = AdminSchemas['Setting'];
export type RateLimitClass = AdminSchemas['RateLimitClass'];
export type ConfigVersion = AdminSchemas['ConfigVersion'];
export type RankingVersion = AdminSchemas['RankingVersion'];
export type RankingWeights = AdminSchemas['RankingWeights'];
export type BetaInvite = AdminSchemas['BetaInvite'];
export type BetaInviteCreated = AdminSchemas['BetaInviteCreated'];
export type WaitlistEntry = AdminSchemas['WaitlistEntryMasked'];
export type WaitlistCounts = AdminSchemas['WaitlistCounts'];
export type WaitlistInviteResult = AdminSchemas['WaitlistInviteResult'];
// ADM-12: dış bağlantılar ve güvenlik olayları (A-16).
export type IntegrationStatus = AdminSchemas['IntegrationStatus'];
export type SecurityEvent = AdminSchemas['SecurityEvent'];
export type SecurityEventDetail = AdminSchemas['SecurityEventDetail'];
export type SecuritySummary = AdminSchemas['SecuritySummary'];
// ADM-11: AI yönetimi (A-15).
export type AiPurpose = AdminSchemas['AiPurpose'];
export type AiStatus = AdminSchemas['AiStatus'];
export type AiBreaker = AdminSchemas['AiBreaker'];
export type AiActorLimits = AdminSchemas['AiActorLimits'];
export type AiBudgetLimits = AdminSchemas['AiBudgetLimits'];
export type AiBudget = AdminSchemas['AiBudget'];
export type AiPrice = AdminSchemas['AiPrice'];
export type AiPriceInput = AdminSchemas['AiPriceInput'];
export type AiUsage = AdminSchemas['AiUsage'];
export type AiCall = AdminSchemas['AiCall'];
// ADM-08: destek görünümü (A-08).
export type SupportUser = AdminSchemas['SupportUser'];
export type SupportTrip = AdminSchemas['SupportTripMasked'];
export type SupportMember = SupportTrip['members'][number];
export type SupportMergeInput = AdminSchemas['SupportMergeInput'];
export type DeletionInput = AdminSchemas['DeletionRequestInput'];
// ADM-04: tazelik panosu (A-09).
export type FreshnessTask = AdminSchemas['FreshnessTask'];
export type FreshnessSummary = AdminSchemas['FreshnessSummary'];
// ADM-05: affiliate partnerler, dış bağlantılar ve izinli alan adları (A-13).
export type AffiliatePartner = AdminSchemas['AffiliatePartner'];
export type OutboundLink = AdminSchemas['AdminOutboundLink'];
export type OutboundDomain = AdminSchemas['OutboundDomain'];
export type DomainRequest = AdminSchemas['DomainRequest'];
export type OfferProvider = AdminSchemas['OfferProvider'];
export type OfferProviderCode = AdminSchemas['OfferProviderCode'];
export type OfferProviderPatch = AdminSchemas['OfferProviderPatch'];
export type ProviderDestination = AdminSchemas['ProviderDestination'];
export type ProviderRequest = AdminSchemas['ProviderRequest'];
export type ProviderRequestInput = AdminSchemas['ProviderRequestInput'];
export type ProviderItem = AdminSchemas['ProviderItem'];
export type ProviderProduct = AdminSchemas['ProviderProduct'];
export type ProviderCall = AdminSchemas['ProviderCall'];
export type ProviderBooking = AdminSchemas['ProviderBooking'];
export type ImportSource = AdminSchemas['ImportSource'];
export type ImportRule = AdminSchemas['ImportRule'];
export type ImportRuleInput = AdminSchemas['ImportRuleInput'];
export type ImportRulePatch = AdminSchemas['ImportRulePatch'];
export type ImportRun = AdminSchemas['ImportRun'];
export type PlaceCandidate = AdminSchemas['PlaceCandidate'];
export type RejectReason = AdminSchemas['CandidateRejectInput']['reason'];
export type UploadRequest = AdminSchemas['UploadRequestInput'];
export type UploadTicket = AdminSchemas['UploadTicket'];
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
  /** Tesisin bütün işlemleri (A-03): revizyon, belge, fiyat ve medya dahil. */
  placeId?: string;
  requestId?: string;
  cursor?: string;
}

/** Bildirim kuyruğunun süzgeci (A-06); hepsi sunucuda uygulanır. */
export interface ReportQuery {
  q?: string;
  status?: string;
  priority?: string;
  kind?: string;
  reason?: string;
  closed?: string;
  slaBreached?: string;
  assignee?: string;
  placeId?: string;
  cursor?: string | undefined;
}

/** Tesis listesi süzgeci (A-02); hepsi sunucuda uygulanır. */
export interface PlaceQuery {
  status?: string;
  regionId?: string;
  category?: string;
  q?: string;
  freshness?: string;
  license?: string;
  sort?: string;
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

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * `auto`: ekranın kendiliğinden yenilemesi; sunucu oturumun boşta kalma süresini uzatmaz.
 * `extra`: isteğe özel başlıklar (`Idempotency-Key`, yükleme bileti).
 */
async function call<T>(method: Method, path: string, body?: unknown, auto = false, extra: Record<string, string> = {}): Promise<T> {
  try {
    return await send<T>(method, path, body, auto, extra);
  } catch (err) {
    // Token oturuma bağlı: oturum yenilendiyse (giriş, yeniden doğrulama) bir kez yeni token alınıp tekrar denenir.
    if (err instanceof ApiError && err.kind === 'csrf-failed' && method !== 'GET') {
      csrf = null;
      return send<T>(method, path, body, false, extra);
    }
    throw err;
  }
}

async function send<T>(method: Method, path: string, body?: unknown, auto = false, extra: Record<string, string> = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...extra };
  if (auto) headers['X-Background-Refresh'] = '1';
  if (method !== 'GET') {
    if (csrf === null && !PRE_SESSION.some((p) => path.startsWith(p))) await refreshCsrf();
    if (csrf !== null) headers['X-CSRF-Token'] = csrf;
  }
  // Dosya ham gövdeyle gider (ADM-03); türü biletin başlıklarından gelir, yoksa dosyanın kendi türü.
  const raw = body instanceof Blob;
  if (raw) headers['Content-Type'] ??= body.type;
  else if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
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

/** Adres parçası: kimlik her zaman kodlanır. */
const seg = encodeURIComponent;
const idempotent = (key: string): Record<string, string> => ({ 'Idempotency-Key': key });
const MEDIA_CONTENT = /^\/admin\/v1\/media\/[0-9a-f-]{36}\/content(\?ticket=[\w.~%=-]+)?$/;

/** Taranmış fotoğrafın aynı origin'deki adresi; `<img src>` ile doğrudan çizilir (CSP `img-src 'self'`). */
export function mediaContentUrl(mediaId: string): string {
  return `/admin/v1/media/${seg(mediaId)}/content`;
}

/** Sunucunun verdiği yükleme ve indirme adresi yalnız kendi medya yolumuz olabilir; başka adrese dosya gitmez. */
function ownMediaUrl(url: string): string {
  if (!MEDIA_CONTENT.test(url)) throw new Error('Medya adresi beklenen yolda değil');
  return url;
}

export const api = {
  me: () => call<AdminMe>('GET', '/admin/v1/me'),
  unlinkIdentity: (provider: SocialProvider) => call<void>('DELETE', `/admin/v1/me/identities/${provider}`),
  overview: (auto = false) => call<AdminOverview>('GET', '/admin/v1/overview', undefined, auto),
  completeSso: async (input: { attemptId: string; code: string; state: string }) => {
    const me = await call<AdminMe>('POST', '/admin/v1/auth/oidc/callback', input);
    forgetCsrf();
    return me;
  },
  startSso: () => call<AdminOidcStart>('POST', '/admin/v1/auth/oidc/start'),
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
  passwordRegisterConfirm: (input: { token: string; password: string }) => call<void>('POST', '/admin/v1/auth/password/register/confirm', input),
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
  iysCommand: (consentId: string, input: AdminSchemas['IysCommandInput']) => call<IysDelivery>('POST', `/admin/v1/deliveries/iys/${seg(consentId)}/commands`, input),
  pushDeliveries: (q: { status?: string; cursor?: string }) =>
    call<Page<PushDelivery>>('GET', `/admin/v1/deliveries/push?${qs({ ...q, limit: '50' })}`),
  marketingDecision: (email: string) => call<MarketingDecisions>('POST', '/admin/v1/deliveries/marketing-decision', { email }),
  // A-20 Raporlar (ADM-10): yalnız toplu sayı.
  analyticsSummary: (q: { weeks: number; days: number }) =>
    call<AnalyticsSummary>('GET', `/admin/v1/analytics/summary?${qs({ weeks: String(q.weeks), days: String(q.days) })}`),
  searchDemand: (days: number) => call<SearchDemand>('GET', `/admin/v1/analytics/demand?${qs({ days: String(days) })}`),
  placeQuestions: (days: number) => call<PlaceQuestionReport>('GET', `/admin/v1/analytics/place-questions?${qs({ days: String(days) })}`),
  // A-02, A-03 Tesisler (ADM-01). Yazılan değer taslağa gider; yayın ancak onaylı revizyonla değişir (ADM-02).
  catalogOptions: () => call<CatalogOptions>('GET', '/admin/v1/catalog/options'),
  places: (q: PlaceQuery) => call<Page<AdminPlace>>('GET', `/admin/v1/places?${qs({ ...q, limit: '50' })}`),
  place: (placeId: string) => call<AdminPlace>('GET', `/admin/v1/places/${seg(placeId)}`),
  createPlace: (input: PlaceCreateInput, key: string) => call<AdminPlace>('POST', '/admin/v1/places', input, false, idempotent(key)),
  updatePlace: (placeId: string, input: PlacePatch) => call<AdminPlace>('PATCH', `/admin/v1/places/${seg(placeId)}`, input),
  suspendPlace: (placeId: string, input: AdminSchemas['SuspendInput'], key: string) =>
    call<AdminPlace>('POST', `/admin/v1/places/${seg(placeId)}/suspend`, input, false, idempotent(key)),
  archivePlace: (placeId: string, input: AdminSchemas['ArchiveInput']) => call<AdminPlace>('POST', `/admin/v1/places/${seg(placeId)}/archive`, input),
  units: async (placeId: string) => (await call<{ items: Unit[] }>('GET', `/admin/v1/places/${seg(placeId)}/units`)).items,
  createUnit: (placeId: string, input: AdminSchemas['UnitInput']) => call<Unit>('POST', `/admin/v1/places/${seg(placeId)}/units`, input),
  updateUnit: (unitId: string, input: AdminSchemas['UnitPatch']) => call<Unit>('PATCH', `/admin/v1/units/${seg(unitId)}`, input),
  deleteUnit: (unitId: string, version: number) => call<void>('DELETE', `/admin/v1/units/${seg(unitId)}?${qs({ version: String(version) })}`),
  experiences: async (placeId: string) => (await call<{ items: Experience[] }>('GET', `/admin/v1/places/${seg(placeId)}/experiences`)).items,
  createExperience: (placeId: string, input: AdminSchemas['ExperienceInput']) =>
    call<Experience>('POST', `/admin/v1/places/${seg(placeId)}/experiences`, input),
  updateExperience: (experienceId: string, input: AdminSchemas['ExperiencePatch']) =>
    call<Experience>('PATCH', `/admin/v1/experiences/${seg(experienceId)}`, input),
  deleteExperience: (experienceId: string, version: number) =>
    call<void>('DELETE', `/admin/v1/experiences/${seg(experienceId)}?${qs({ version: String(version) })}`),
  seasons: async (placeId: string) => (await call<{ items: Season[] }>('GET', `/admin/v1/places/${seg(placeId)}/seasons`)).items,
  createSeason: (placeId: string, input: AdminSchemas['SeasonInput']) => call<Season>('POST', `/admin/v1/places/${seg(placeId)}/seasons`, input),
  updateSeason: (seasonId: string, input: AdminSchemas['SeasonPatch']) => call<Season>('PATCH', `/admin/v1/seasons/${seg(seasonId)}`, input),
  deleteSeason: (seasonId: string, version: number) => call<void>('DELETE', `/admin/v1/seasons/${seg(seasonId)}?${qs({ version: String(version) })}`),
  holidays: () => call<HolidayCalendar>('GET', '/admin/v1/holidays'),
  createHoliday: (input: HolidayInput) => call<Holiday>('POST', '/admin/v1/holidays', input),
  updateHoliday: (holidayId: string, input: AdminSchemas['HolidayPatch']) => call<Holiday>('PATCH', `/admin/v1/holidays/${seg(holidayId)}`, input),
  natureAlerts: async () => (await call<{ items: NatureAlert[] }>('GET', '/admin/v1/nature-alerts')).items,
  createNatureAlert: (input: NatureAlertInput) => call<NatureAlert>('POST', '/admin/v1/nature-alerts', input),
  updateNatureAlert: (natureAlertId: string, input: AdminSchemas['NatureAlertPatch']) => call<NatureAlert>('PATCH', `/admin/v1/nature-alerts/${seg(natureAlertId)}`, input),
  contactChannels: async (placeId: string) =>
    (await call<{ items: ContactChannel[] }>('GET', `/admin/v1/places/${seg(placeId)}/contact-channels`)).items,
  createContactChannel: (placeId: string, input: AdminSchemas['ContactChannelInput']) =>
    call<ContactChannel>('POST', `/admin/v1/places/${seg(placeId)}/contact-channels`, input),
  updateContactChannel: (channelId: string, input: AdminSchemas['ContactChannelPatch']) =>
    call<ContactChannel>('PATCH', `/admin/v1/contact-channels/${seg(channelId)}`, input),
  deleteContactChannel: (channelId: string, version: number) =>
    call<void>('DELETE', `/admin/v1/contact-channels/${seg(channelId)}?${qs({ version: String(version) })}`),
  priceObservations: (placeId: string, cursor?: string) =>
    call<Page<PriceObservation>>('GET', `/admin/v1/places/${seg(placeId)}/price-observations?${qs({ cursor, limit: '50' })}`),
  createPriceObservation: (placeId: string, input: AdminSchemas['PriceObservationInput']) =>
    call<PriceObservation>('POST', `/admin/v1/places/${seg(placeId)}/price-observations`, input),
  retractPriceObservation: (observationId: string) => call<void>('DELETE', `/admin/v1/price-observations/${seg(observationId)}`),
  // A-05 Belge doğrulama (ADM-02; İL-01). Belgesi girilmemiş tesiste okuma 404 döner.
  // A-09 Tazelik (ADM-04): satırlar veriden hesaplanır; yalnız fotoğraf gözden geçirmesi buradan yazılır.
  freshnessTasks: (q: { field?: string; state?: string; regionId?: string; q?: string; cursor?: string }) =>
    call<Page<FreshnessTask>>('GET', `/admin/v1/freshness-tasks?${qs({ ...q, limit: '50' })}`),
  freshnessSummary: () => call<FreshnessSummary>('GET', '/admin/v1/freshness-tasks/summary'),
  reviewPlacePhotos: (placeId: string) => call<{ reviewed: number }>('POST', `/admin/v1/places/${seg(placeId)}/photo-review`),
  licenses: (q: { status?: string; q?: string; cursor?: string }) =>
    call<Page<LicenseListItem>>('GET', `/admin/v1/licenses?${qs({ ...q, limit: '50' })}`),
  license: async (placeId: string): Promise<AdminLicense | null> => {
    try {
      return await call<AdminLicense>('GET', `/admin/v1/places/${seg(placeId)}/license`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
  saveLicense: (placeId: string, input: AdminSchemas['LicenseInput']) => call<AdminLicense>('PUT', `/admin/v1/places/${seg(placeId)}/license`, input),
  licenseVerifications: async (placeId: string) =>
    (await call<{ items: LicenseVerification[] }>('GET', `/admin/v1/places/${seg(placeId)}/license/verifications`)).items,
  verifyLicense: (placeId: string, input: AdminSchemas['LicenseVerificationInput']) =>
    call<LicenseVerification>('POST', `/admin/v1/places/${seg(placeId)}/license/verifications`, input),
  // A-04 Dört göz kuyruğu (ADM-02).
  revisions: (q: { status?: string; placeId?: string; cursor?: string }) =>
    call<Page<Revision>>('GET', `/admin/v1/revisions?${qs({ ...q, limit: '50' })}`),
  revision: (revisionId: string) => call<Revision>('GET', `/admin/v1/revisions/${seg(revisionId)}`),
  submitRevision: (placeId: string, input: AdminSchemas['RevisionSubmitInput'], key: string) =>
    call<Revision>('POST', `/admin/v1/places/${seg(placeId)}/revisions`, input, false, idempotent(key)),
  approveRevision: (revisionId: string, input: AdminSchemas['RevisionDecisionInput']) =>
    call<Revision>('POST', `/admin/v1/revisions/${seg(revisionId)}/approve`, input),
  rejectRevision: (revisionId: string, input: AdminSchemas['RevisionRejectInput']) =>
    call<Revision>('POST', `/admin/v1/revisions/${seg(revisionId)}/reject`, input),
  withdrawRevision: (revisionId: string, input: AdminSchemas['RevisionDecisionInput']) =>
    call<Revision>('POST', `/admin/v1/revisions/${seg(revisionId)}/withdraw`, input),
  // A-07 Medya (ADM-03; FIL-01 – FIL-04): bilet → ham dosya → tarama. Tarama bitene kadar dosya karantinadadır.
  media: (q: { kind?: string; scanState?: string; placeId?: string; cursor?: string }) =>
    call<Page<AdminMedia>>('GET', `/admin/v1/media?${qs({ ...q, limit: '50' })}`),
  placeMedia: async (placeId: string) => (await call<{ items: AdminMedia[] }>('GET', `/admin/v1/places/${seg(placeId)}/media`)).items,
  mediaItem: (mediaId: string, auto = false) => call<AdminMedia>('GET', `/admin/v1/media/${seg(mediaId)}`, undefined, auto),
  requestUpload: (input: UploadRequest) => call<UploadTicket>('POST', '/admin/v1/media/uploads', input),
  putUpload: (ticket: UploadTicket, file: Blob) => call<void>('PUT', ownMediaUrl(ticket.uploadUrl), file, false, ticket.requiredHeaders),
  completeUpload: (mediaId: string) => call<AdminMedia>('POST', `/admin/v1/media/${seg(mediaId)}/complete`),
  updateMedia: (mediaId: string, input: AdminSchemas['MediaPatch']) => call<AdminMedia>('PATCH', `/admin/v1/media/${seg(mediaId)}`, input),
  eraseMediaDocument: (mediaId: string, input: AdminSchemas['MediaEraseInput']) => call<void>('POST', `/admin/v1/media/${seg(mediaId)}/erase`, input),
  deleteMedia: (mediaId: string, version: number) => call<void>('DELETE', `/admin/v1/media/${seg(mediaId)}?${qs({ version: String(version) })}`),
  importSources: async () => (await call<{ items: ImportSource[] }>('GET', '/admin/v1/import-sources')).items,
  importSourceCodes: async (source: string, regionId: string) =>
    (await call<{ items: AdminSchemas['ImportSourceCode'][] }>('GET', `/admin/v1/import-sources/${seg(source)}/codes?${qs({ regionId })}`)).items,
  importRules: (cursor?: string) => call<Page<ImportRule>>('GET', `/admin/v1/import-rules?${qs({ cursor, limit: '100' })}`),
  allImportRules: () => readAll((cursor) => api.importRules(cursor)),
  createImportRule: (input: ImportRuleInput) => call<ImportRule>('POST', '/admin/v1/import-rules', input),
  updateImportRule: (ruleId: string, input: ImportRulePatch) => call<ImportRule>('PATCH', `/admin/v1/import-rules/${seg(ruleId)}`, input),
  deleteImportRule: (ruleId: string, version: number) => call<void>('DELETE', `/admin/v1/import-rules/${seg(ruleId)}?${qs({ version: String(version) })}`),
  runImportRule: (ruleId: string) => call<ImportRun>('POST', `/admin/v1/import-rules/${seg(ruleId)}/run`),
  importRuns: (q: { ruleId?: string; status?: string; cursor?: string }) => call<Page<ImportRun>>('GET', `/admin/v1/import-runs?${qs({ ...q, limit: '50' })}`),
  placeCandidates: (q: { q?: string; status?: string; regionId?: string; category?: string; ruleId?: string; sort?: string; cursor?: string }) =>
    call<Page<PlaceCandidate>>('GET', `/admin/v1/place-candidates?${qs({ ...q, limit: '50' })}`),
  placeCandidate: (candidateId: string) => call<PlaceCandidate>('GET', `/admin/v1/place-candidates/${seg(candidateId)}`),
  rejectCandidate: (candidateId: string, input: AdminSchemas['CandidateRejectInput']) => call<PlaceCandidate>('POST', `/admin/v1/place-candidates/${seg(candidateId)}/reject`, input),
  restoreCandidate: (candidateId: string, input: AdminSchemas['CandidateVersionInput']) => call<PlaceCandidate>('POST', `/admin/v1/place-candidates/${seg(candidateId)}/restore`, input),
  affiliatePartners: (cursor?: string) => call<Page<AffiliatePartner>>('GET', `/admin/v1/affiliate-partners?${qs({ cursor, limit: '100' })}`),
  /** Seçim kutuları için: ilk sayfayla yetinilmez (D8-03). */
  allAffiliatePartners: () => readAll((cursor) => api.affiliatePartners(cursor)),
  createAffiliatePartner: (input: AdminSchemas['AffiliatePartnerInput']) => call<AffiliatePartner>('POST', '/admin/v1/affiliate-partners', input),
  updateAffiliatePartner: (partnerId: string, input: AdminSchemas['AffiliatePartnerPatch']) =>
    call<AffiliatePartner>('PATCH', `/admin/v1/affiliate-partners/${seg(partnerId)}`, input),
  outboundLinks: (q: { placeId?: string; kind?: string; partnerId?: string; state?: string; source?: string; q?: string; cursor?: string }) =>
    call<Page<OutboundLink>>('GET', `/admin/v1/outbound-links?${qs({ ...q, limit: '50' })}`),
  createOutboundLink: (input: AdminSchemas['OutboundLinkInput']) => call<OutboundLink>('POST', '/admin/v1/outbound-links', input),
  updateOutboundLink: (linkId: string, input: AdminSchemas['OutboundLinkPatch']) => call<OutboundLink>('PATCH', `/admin/v1/outbound-links/${seg(linkId)}`, input),
  deleteOutboundLink: (linkId: string, version: number) => call<void>('DELETE', `/admin/v1/outbound-links/${seg(linkId)}?${qs({ version: String(version) })}`),
  outboundDomains: (q: { q?: string; purpose?: string; state?: string; cursor?: string }) =>
    call<Page<OutboundDomain>>('GET', `/admin/v1/outbound-domains?${qs({ ...q, limit: '50' })}`),
  revokeOutboundDomain: (domain: string, reason: string) => call<OutboundDomain>('POST', `/admin/v1/outbound-domains/${seg(domain)}/revoke`, { reason }),
  domainRequests: (q: { status?: string; cursor?: string }) =>
    call<Page<DomainRequest>>('GET', `/admin/v1/outbound-domain-requests?${qs({ ...q, limit: '50' })}`),
  requestDomain: (input: AdminSchemas['DomainRequestInput']) => call<DomainRequest>('POST', '/admin/v1/outbound-domain-requests', input),
  approveDomainRequest: (requestId: string, input: AdminSchemas['DomainNoteInput']) =>
    call<DomainRequest>('POST', `/admin/v1/outbound-domain-requests/${seg(requestId)}/approve`, input),
  rejectDomainRequest: (requestId: string, input: AdminSchemas['DomainReasonInput']) =>
    call<DomainRequest>('POST', `/admin/v1/outbound-domain-requests/${seg(requestId)}/reject`, input),
  withdrawDomainRequest: (requestId: string, input: AdminSchemas['DomainNoteInput']) =>
    call<DomainRequest>('POST', `/admin/v1/outbound-domain-requests/${seg(requestId)}/withdraw`, input),
  // A-23 Sağlayıcılar (ADM-18). Anahtar yalnız gönderilir; yanıtta son dört karakteri döner. Sağlayıcıyı worker çağırır:
  // istek yazılır, sonucu `providerRequest` ile beklenir.
  offerProviders: async () => (await call<{ items: OfferProvider[] }>('GET', '/admin/v1/providers')).items,
  updateOfferProvider: (code: OfferProviderCode, input: OfferProviderPatch) => call<OfferProvider>('PATCH', `/admin/v1/providers/${seg(code)}`, input),
  providerDestinations: async (code: OfferProviderCode) => (await call<{ items: ProviderDestination[] }>('GET', `/admin/v1/providers/${seg(code)}/destinations`)).items,
  createProviderRequest: (code: OfferProviderCode, input: ProviderRequestInput) => call<ProviderRequest>('POST', `/admin/v1/providers/${seg(code)}/requests`, input),
  providerRequest: (requestId: string, auto = false) => call<ProviderRequest>('GET', `/admin/v1/provider-requests/${seg(requestId)}`, undefined, auto),
  providerProducts: (q: { status?: string; q?: string; cursor?: string }) => call<Page<ProviderProduct>>('GET', `/admin/v1/provider-products?${qs({ ...q, limit: '50' })}`),
  linkProviderProduct: (input: AdminSchemas['ProviderProductInput']) => call<ProviderProduct>('POST', '/admin/v1/provider-products', input),
  providerCalls: (q: { operation?: string; outcome?: string; cursor?: string }) => call<Page<ProviderCall>>('GET', `/admin/v1/provider-calls?${qs({ ...q, limit: '50' })}`),
  providerBookings: (q: { event?: string; cursor?: string }) => call<Page<ProviderBooking>>('GET', `/admin/v1/provider-bookings?${qs({ ...q, limit: '50' })}`),
  // A-06 Bildirimler (ADM-06). Kuyruğun sırası sunucudan gelir; toplu kaldırma yeniden doğrulama ister.
  reports: (q: ReportQuery, auto = false) => call<Page<AdminReport>>('GET', `/admin/v1/reports?${qs({ ...q, limit: '50' })}`, undefined, auto),
  report: (reportId: string, auto = false) => call<AdminReport>('GET', `/admin/v1/reports/${seg(reportId)}`, undefined, auto),
  reportAssignees: async () => (await call<{ items: ReportAssignee[] }>('GET', '/admin/v1/reports/assignees')).items,
  createOfficialNotice: (input: OfficialNoticeInput, key: string) => call<AdminReport>('POST', '/admin/v1/reports', input, false, idempotent(key)),
  updateReport: (reportId: string, input: ReportPatch) => call<AdminReport>('PATCH', `/admin/v1/reports/${seg(reportId)}`, input),
  bulkTakedown: (input: TakedownInput, key: string) => call<TakedownResult>('POST', '/admin/v1/takedowns/bulk', input, false, idempotent(key)),
  // A-26 İşletmeler (G-107). Onay ve üye çıkarma yeniden doğrulama ister; belge `evidenceUrl` ile açılır.
  businessClaims: (q: { status?: string; cursor?: string | undefined }, auto = false) => call<Page<AdminSchemas['BusinessClaimSummary']>>('GET', `/admin/v1/business-claims?${qs({ ...q, limit: '50' })}`, undefined, auto),
  businessClaim: (claimId: string) => call<AdminSchemas['AdminBusinessClaim']>('GET', `/admin/v1/business-claims/${seg(claimId)}`),
  checkClaimPhone: (claimId: string, input: AdminSchemas['BusinessPhoneCheckInput']) => call<AdminSchemas['AdminBusinessClaim']>('POST', `/admin/v1/business-claims/${seg(claimId)}/phone-check`, input),
  decideClaim: (claimId: string, input: AdminSchemas['BusinessDecisionInput']) => call<AdminSchemas['AdminBusinessClaim']>('POST', `/admin/v1/business-claims/${seg(claimId)}/decision`, input),
  businessMembers: (q: { state?: string; placeId?: string; cursor?: string | undefined }) => call<Page<AdminSchemas['AdminBusinessMember']>>('GET', `/admin/v1/business-members?${qs({ ...q, limit: '50' })}`),
  businessChanges: (q: { status?: string; kind?: string; cursor?: string | undefined }, auto = false) => call<Page<AdminSchemas['BusinessChangeSummary']>>('GET', `/admin/v1/business-changes?${qs({ ...q, limit: '50' })}`, undefined, auto),
  businessChange: (changeId: string) => call<AdminSchemas['AdminBusinessChange']>('GET', `/admin/v1/business-changes/${seg(changeId)}`),
  decideBusinessChange: (changeId: string, input: AdminSchemas['BusinessChangeDecisionInput']) => call<AdminSchemas['AdminBusinessChange']>('POST', `/admin/v1/business-changes/${seg(changeId)}/decision`, input),
  revokeBusinessMember: (memberId: string, input: AdminSchemas['BusinessMemberRevokeInput']) => call<void>('POST', `/admin/v1/business-members/${seg(memberId)}/revoke`, input),
  // A-10 Ayarlar ve A-11 Sıralama (ADM-09). Yazmalar görülen sürümü taşır; değişiklik yeniden doğrulama ister.
  flags: async (auto = false) => (await call<{ items: FeatureFlag[] }>('GET', '/admin/v1/flags', undefined, auto)).items,
  updateFlag: (key: FeatureFlag['key'], input: AdminSchemas['FlagUpdateInput']) => call<FeatureFlag>('PUT', `/admin/v1/flags/${seg(key)}`, input),
  settings: async () => (await call<{ items: Setting[] }>('GET', '/admin/v1/settings')).items,
  updateSetting: (key: Setting['key'], input: AdminSchemas['SettingUpdateInput']) => call<Setting>('PUT', `/admin/v1/settings/${seg(key)}`, input),
  configVersions: (q: { key?: string; cursor?: string }) => call<Page<ConfigVersion>>('GET', `/admin/v1/config-versions?${qs({ ...q, limit: '50' })}`),
  rollbackConfig: (id: string, input: AdminSchemas['RollbackInput']) => call<ConfigVersion>('POST', `/admin/v1/config-versions/${seg(id)}/rollback`, input),
  rankingVersions: async () => (await call<{ items: RankingVersion[] }>('GET', '/admin/v1/ranking-versions')).items,
  createRankingVersion: (input: AdminSchemas['RankingVersionInput']) => call<RankingVersion>('POST', '/admin/v1/ranking-versions', input),
  activateRankingVersion: (id: string, input: AdminSchemas['RankingActivateInput']) => call<RankingVersion>('POST', `/admin/v1/ranking-versions/${seg(id)}/activate`, input),
  // A-12 Kapalı beta (ADM-09). Kod yalnız üretildiği yanıtta gelir; bekleme listesinin adresi maskelidir.
  betaInvites: (q: { state?: string; source?: string; cursor?: string }) => call<Page<BetaInvite>>('GET', `/admin/v1/beta-invites?${qs({ ...q, limit: '50' })}`),
  createBetaInvite: (input: AdminSchemas['BetaInviteCreateInput'], key: string) => call<BetaInviteCreated>('POST', '/admin/v1/beta-invites', input, false, idempotent(key)),
  revokeBetaInvite: (id: string) => call<void>('DELETE', `/admin/v1/beta-invites/${seg(id)}`),
  waitlist: (q: { status?: string; marketing?: string; cursor?: string }, auto = false) =>
    call<Page<WaitlistEntry> & { counts: WaitlistCounts }>('GET', `/admin/v1/waitlist?${qs({ ...q, limit: '50' })}`, undefined, auto),
  inviteWaitlist: (input: AdminSchemas['WaitlistInviteInput'], key: string) => call<WaitlistInviteResult>('POST', '/admin/v1/waitlist/invitations', input, false, idempotent(key)),
  removeWaitlistEntry: (id: string) => call<void>('DELETE', `/admin/v1/waitlist/${seg(id)}`),
  restoreWaitlistEntry: (id: string) => call<void>('POST', `/admin/v1/waitlist/${seg(id)}/restore`),
  // A-15 AI yönetimi (ADM-11). Çağrı kaydında metin ve kişi yoktur; bütçe, fiyat ve devre kesici yeniden doğrulama ister.
  aiStatus: (auto = false) => call<AiStatus>('GET', '/admin/v1/ai/status', undefined, auto),
  closeAiBreaker: (input: AdminSchemas['AiBreakerCloseInput']) => call<AiBreaker>('POST', '/admin/v1/ai/narration-breaker/close', input),
  aiBudget: (auto = false) => call<AiBudget>('GET', '/admin/v1/ai/budget', undefined, auto),
  updateAiBudget: (input: AdminSchemas['AiBudgetInput']) => call<AiBudget>('PUT', '/admin/v1/ai/budget', input),
  aiPrices: async () => (await call<{ items: AiPrice[] }>('GET', '/admin/v1/ai/prices')).items,
  createAiPrice: (input: AiPriceInput) => call<AiPrice>('POST', '/admin/v1/ai/prices', input),
  aiUsage: (q: { from: string; to: string }) => call<AiUsage>('GET', `/admin/v1/ai/usage?${qs(q)}`),
  aiCalls: (q: { from: string; to: string; purpose?: string; status?: string; code?: string; cursor?: string }) =>
    call<Page<AiCall>>('GET', `/admin/v1/ai/calls?${qs({ ...q, limit: '50' })}`),
  // A-16 Bağlantılar ve güvenlik olayları (ADM-12). Anahtar ve maskesiz adres hiçbir yanıtta yoktur.
  integrationStatus: (auto = false) => call<AdminSchemas['IntegrationStatusList']>('GET', '/admin/v1/integrations/status', undefined, auto),
  securitySummary: (days: number) => call<SecuritySummary>('GET', `/admin/v1/security-events/summary?${qs({ days: String(days) })}`),
  securityEvents: (q: SecurityQuery, cursor?: string) => call<Page<SecurityEvent>>('GET', `/admin/v1/security-events?${qs({ ...q, cursor, limit: '50' })}`),
  securityEvent: (id: string) => call<SecurityEventDetail>('GET', `/admin/v1/security-events/${seg(id)}`),
  // A-08 Destek (ADM-08). Aranan adres gövdede gider, sorgu metnine yazılmaz (LOG-02); maskesiz adres yalnız `unmask` yanıtında gelir.
  findSupportUser: async (email: string) => (await call<{ items: AdminSchemas['SupportUserMasked'][] }>('POST', '/admin/v1/support/users/search', { email })).items[0] ?? null,
  supportUser: (userId: string) => call<SupportUser>('GET', `/admin/v1/support/users/${seg(userId)}`),
  unmaskSupportUser: (userId: string, input: AdminSchemas['UnmaskInput']) => call<AdminSchemas['UnmaskResult']>('POST', `/admin/v1/support/users/${seg(userId)}/unmask`, input),
  supportTrip: (tripId: string) => call<SupportTrip>('GET', `/admin/v1/support/trips/${seg(tripId)}`),
  mergeSupportMembers: (tripId: string, input: SupportMergeInput, key: string) => call<void>('POST', `/admin/v1/support/trips/${seg(tripId)}/member-merges`, input, false, idempotent(key)),
  requestSupportDeletion: (input: DeletionInput, key: string) => call<AdminSchemas['DeletionRequest']>('POST', '/admin/v1/support/deletion-requests', input, false, idempotent(key)),
  /** Kanıtın 60 saniyelik adresi; her açılış denetim kaydına yazılır. */
  evidenceUrl: async (mediaId: string) => ownMediaUrl((await call<AdminSchemas['SignedDownload']>('POST', `/admin/v1/media/${seg(mediaId)}/download-url`)).url),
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
