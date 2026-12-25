// Dış bağlantıların panelde görünen durumu (ADM-12; A-16; ARC-05). Süreçlerin yazdığı satırlardan (0082) ve panelden girilen ayarlardan
// hesaplanır; dış servise istek gitmez. Durum kuralı `integrationStatus` içinde tek yerdedir (A-01 sayısı da buradan).
import { sql } from 'kysely';
import type { BreakerState } from '../../../platform/circuit-breaker.js';
import type { Db } from '../../../platform/database.js';
import { HEARTBEAT_FRESH_SECONDS } from '../../../platform/heartbeat.js';
import { STUB_PROVIDER } from '../../../platform/integration-declarations.js';
import { type DeclaredMode, type IntegrationId, type IntegrationService, INTEGRATIONS } from '../../../platform/integration-monitor.js';
import type { LoginProviders } from '../login-providers.js';

/** Arka arkaya bu kadar hata "son çağrılar hatalı" sayılır; tek kesinti durumu değiştirmez. */
export const FAILING_AFTER = 3;
/** Saklama süresi içinde okunacak en çok satır (yeniden başlatılan her kopya bir satır bırakır); en yeniler alınır. */
const MAX_ROWS = 2_000;

export interface IntegrationRow {
  integration: string;
  service: IntegrationService;
  provider: string;
  mode: DeclaredMode;
  breaker: BreakerState | null;
  failures: number;
  lastOkAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorCode: string | null;
  reportedAt: Date;
}

/** Panelden girilen ayar: açık mı, eksiksiz mi, hangi sağlayıcı, deneme ortamı mı. */
export interface PanelSetting {
  enabled: boolean;
  ready: boolean;
  provider: string | null;
  test: boolean;
}

export type IntegrationState = 'ok' | 'failing' | 'down' | 'idle' | 'off' | 'unknown';
export type OffReason = 'server' | 'panel' | 'incomplete';

export interface IntegrationProcess {
  service: IntegrationService;
  instances: number;
  breaker: BreakerState | null;
  failures: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  reportedAt: string;
}

export interface IntegrationStatus {
  integration: IntegrationId;
  provider: string | null;
  mode: 'live' | 'test' | 'off' | null;
  state: IntegrationState;
  offReason: OffReason | null;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  reportedAt: string | null;
  processes: IntegrationProcess[];
}

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;
const BREAKER_RANK: Record<BreakerState, number> = { closed: 0, half_open: 1, open: 2 };
const SERVICES: readonly IntegrationService[] = ['api', 'worker', 'admin'];

function latest<T extends IntegrationRow>(rows: readonly T[], at: (r: T) => Date | null): T | null {
  return rows.reduce<T | null>((best, r) => (at(r) !== null && (best === null || (at(r) as Date) > (at(best) as Date)) ? r : best), null);
}

function processOf(service: IntegrationService, rows: readonly IntegrationRow[], fresh: (r: IntegrationRow) => boolean): IntegrationProcess | null {
  const own = rows.filter((r) => r.service === service);
  const newest = latest(own, (r) => r.reportedAt);
  if (newest === null) return null;
  const live = own.filter(fresh);
  const error = latest(own, (r) => r.lastErrorAt);
  return {
    service,
    instances: live.length,
    breaker: live.reduce<BreakerState | null>((worst, r) => (r.breaker !== null && (worst === null || BREAKER_RANK[r.breaker] > BREAKER_RANK[worst]) ? r.breaker : worst), null),
    failures: live.reduce((n, r) => Math.max(n, r.failures), 0),
    lastOkAt: iso(latest(own, (r) => r.lastOkAt)?.lastOkAt ?? null),
    lastErrorAt: iso(error?.lastErrorAt ?? null),
    lastErrorCode: error?.lastErrorCode ?? null,
    reportedAt: newest.reportedAt.toISOString(),
  };
}

/**
 * Tek bağlantının durumu. `rows`: bu bağlantının bütün satırları; `panel`: ayarı panelden girilen bağlantıda o ayar.
 * - Güncel satır yoksa `unknown` (son bilinenler yine görünür): süreç durmuş olabilir, "çalışıyor" denmez.
 * - Sağlayıcı değiştiyse eskisinin sonuçları sayılmaz.
 * - `failing`: son hata son başarıdan yeni ve arka arkaya en az FAILING_AFTER hata var ya da hiç başarı yok.
 */
export function integrationStatus(integration: IntegrationId, rows: readonly IntegrationRow[], panel: PanelSetting | null, now: Date): IntegrationStatus {
  const fresh = (r: IntegrationRow): boolean => now.getTime() - r.reportedAt.getTime() <= HEARTBEAT_FRESH_SECONDS * 1000;
  const live = rows.filter(fresh);
  // Bir süreçte kapalı, ötekinde açık olabilir: açık olan esastır.
  const current = latest(live.filter((r) => r.mode !== 'off'), (r) => r.reportedAt) ?? latest(live, (r) => r.reportedAt) ?? latest(rows, (r) => r.reportedAt);
  if (current === null) {
    return { integration, provider: null, mode: null, state: 'unknown', offReason: null, lastOkAt: null, lastErrorAt: null, lastErrorCode: null, reportedAt: null, processes: [] };
  }
  let provider: string | null = current.provider === 'none' ? null : current.provider;
  let mode: 'live' | 'test' | 'off' = current.mode === 'panel' ? 'off' : current.mode;
  let offReason: OffReason | null = current.mode === 'off' ? 'server' : null;
  if (current.mode === 'panel') {
    provider = panel?.provider ?? null;
    if (panel === null || !panel.enabled) offReason = 'panel';
    else if (!panel.ready) offReason = 'incomplete';
    else mode = current.provider === STUB_PROVIDER || panel.test ? 'test' : 'live';
  }

  const history = rows.filter((r) => r.provider === current.provider && r.mode === current.mode);
  const okAt = latest(history, (r) => r.lastOkAt)?.lastOkAt ?? null;
  const error = latest(history, (r) => r.lastErrorAt);
  const errorAt = error?.lastErrorAt ?? null;
  const errorIsLast = error !== null && errorAt !== null && (okAt === null || errorAt > okAt);

  let state: IntegrationState;
  if (live.length === 0) state = 'unknown';
  else if (mode === 'off') state = 'off';
  else if (live.some((r) => r.breaker === 'open')) state = 'down';
  else if (errorIsLast && (okAt === null || error.failures >= FAILING_AFTER)) state = 'failing';
  else if (okAt === null && errorAt === null) state = 'idle';
  else state = 'ok';

  return {
    integration,
    provider,
    mode,
    state,
    offReason: mode === 'off' ? offReason : null,
    lastOkAt: iso(okAt),
    lastErrorAt: iso(errorAt),
    lastErrorCode: error?.lastErrorCode ?? null,
    reportedAt: iso(latest(rows, (r) => r.reportedAt)?.reportedAt ?? null),
    processes: SERVICES.map((s) => processOf(s, history, fresh)).filter((p) => p !== null),
  };
}

async function panelSettings(db: Db, login: LoginProviders): Promise<Map<IntegrationId, PanelSetting>> {
  const [views, offers] = await Promise.all([
    login.list(),
    // Birden çok sağlayıcı olursa açık olan gösterilir; tek tek durum A-23'te.
    sql<{ code: string; enabled: boolean; key_set: boolean; environment: string }>`
      SELECT code, enabled, key_set, environment FROM outbound.v_admin_provider ORDER BY enabled DESC, code LIMIT 1`.execute(db),
  ]);
  const out = new Map<IntegrationId, PanelSetting>();
  for (const v of views) {
    const id: IntegrationId = v.provider === 'sms' ? 'sms' : `admin_${v.provider}`;
    const provider = v.provider === 'sms' ? (v.settings.provider ?? null) : v.provider;
    out.set(id, { enabled: v.enabled, ready: v.ready, provider, test: false });
  }
  const offer = offers.rows[0];
  if (offer !== undefined) out.set('offers', { enabled: offer.enabled, ready: offer.key_set, provider: offer.code, test: offer.environment !== 'production' });
  return out;
}

export async function integrationStatuses(db: Db, login: LoginProviders, now: Date): Promise<IntegrationStatus[]> {
  const [{ rows }, panel] = await Promise.all([
    sql<IntegrationRow>`
      SELECT integration, service, provider, mode, breaker, failures, last_ok_at AS "lastOkAt", last_error_at AS "lastErrorAt",
             last_error_code AS "lastErrorCode", reported_at AS "reportedAt"
        FROM platform.integration_state ORDER BY reported_at DESC LIMIT ${MAX_ROWS}`.execute(db),
    panelSettings(db, login),
  ]);
  return INTEGRATIONS.map((id) => integrationStatus(id, rows.filter((r) => r.integration === id), panel.get(id) ?? null, now));
}

/** A-01: ilgilenilmesi gereken bağlantı sayısı. */
export const failingCount = (items: readonly IntegrationStatus[]): number => items.filter((i) => i.state === 'failing' || i.state === 'down').length;
