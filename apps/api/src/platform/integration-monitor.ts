// Dış bağlantı izleyicisi (ADM-12; panel A-16; 40 §11.2; ARC-05, KEY-01, LOG-02). Her süreç (api, worker, api-admin) kullandığı
// bağlantıları açılışta bildirir, dış çağrının sonucunu çağrıldığı yerde işaretler ve yarım dakikada bir veritabanına yazar (0082).
// Panel buradan okur: dış servise bağlanmaz, anahtar görmez. Yazılan yalnız sabit kod ve zamandır; adres, ileti, kişi ya da yanıt yoktur.
// Yazılamazsa süreç etkilenmez; panel bilginin eskidiğini görür (EXC-01).
//
// "Hata" sağlayıcının hatasıdır: bizim ya da kişinin verisinden doğan ret (yanlış numara, süresi geçmiş kod) çağıran tarafından başarı sayılır.
import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'kysely';
import type { BreakerState } from './circuit-breaker.js';
import type { Db } from './database.js';

/** Paneldeki sıra. Sözleşme `IntegrationId` ile aynı küme (test/unit/integrations.unit.test.ts). */
export const INTEGRATIONS = [
  'weather', 'air_quality', 'marine', 'earthquakes', 'routing', 'offers', 'email', 'sms', 'push', 'iys', 'captcha', 'site_google', 'site_apple', 'admin_google', 'admin_apple', 'admin_sso',
] as const;
export type IntegrationId = (typeof INTEGRATIONS)[number];

/** `panel`: ayarı panelden girilir; açık mı ve hangi sağlayıcı, panelin kendi satırı söyler. */
export type DeclaredMode = 'live' | 'test' | 'off' | 'panel';
export interface IntegrationDeclaration {
  integration: IntegrationId;
  provider: string;
  mode: DeclaredMode;
}
export type IntegrationService = 'api' | 'worker' | 'admin';

export interface IntegrationSnapshot extends IntegrationDeclaration {
  breaker: BreakerState | null;
  failures: number;
  lastOkMs: number | null;
  lastErrorMs: number | null;
  lastErrorCode: string | null;
}

interface Track {
  failures: number;
  lastOkMs: number | null;
  lastErrorMs: number | null;
  lastErrorCode: string | null;
}

const EVERY_MS = 30_000;
const MAX_FAILURES = 1_000_000;

/** Sabit kod biçimi: küçük harf, rakam, alt çizgi. Uymayan değer yazılmaz (LOG-02). */
export function errorCode(raw: string): string {
  const code = raw.replaceAll('-', '_');
  return /^[a-z0-9_]{1,60}$/.test(code) ? code : 'other';
}

const RECORD: Record<IntegrationService, (id: string, states: string) => ReturnType<typeof sql>> = {
  api: (id, states) => sql`SELECT platform.record_api_integrations(${id}::uuid, ${states}::jsonb)`,
  worker: (id, states) => sql`SELECT platform.record_worker_integrations(${id}::uuid, ${states}::jsonb)`,
  admin: (id, states) => sql`SELECT platform.record_admin_integrations(${id}::uuid, ${states}::jsonb)`,
};

export class IntegrationMonitor implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('IntegrationMonitor');

  readonly instanceId = randomUUID();

  private readonly tracks = new Map<IntegrationId, Track>();

  private readonly breakers = new Map<IntegrationId, () => BreakerState>();

  private timer: NodeJS.Timeout | undefined;

  private current: Promise<void> | undefined;

  private failing = false;

  constructor(
    private readonly db: Db,
    private readonly service: IntegrationService,
    private readonly declared: readonly IntegrationDeclaration[],
    private readonly now: () => number = Date.now,
  ) {}

  /** Devre kesicisi olan bağlantı durumunu buradan bildirir; süreçte bir bağlantının tek kesicisi vardır. */
  watch(integration: IntegrationId, state: () => BreakerState): void {
    this.breakers.set(integration, state);
  }

  /** Sağlayıcı yanıt verdi (isteği reddetmiş olsa da). */
  ok(integration: IntegrationId): void {
    const t = this.track(integration);
    t.failures = 0;
    t.lastOkMs = this.now();
  }

  fail(integration: IntegrationId, code: string): void {
    const t = this.track(integration);
    t.failures = Math.min(t.failures + 1, MAX_FAILURES);
    t.lastErrorMs = this.now();
    t.lastErrorCode = errorCode(code);
  }

  /** Çağrının sonucu tek yerden: `fault` null ise sağlayıcı yanıt vermiştir. */
  settle(integration: IntegrationId, fault: string | null): void {
    if (fault === null) this.ok(integration);
    else this.fail(integration, fault);
  }

  snapshot(): IntegrationSnapshot[] {
    return this.declared.map((d) => {
      const t = this.tracks.get(d.integration);
      return {
        ...d,
        breaker: d.mode === 'off' ? null : (this.breakers.get(d.integration)?.() ?? null),
        failures: t?.failures ?? 0,
        lastOkMs: t?.lastOkMs ?? null,
        lastErrorMs: t?.lastErrorMs ?? null,
        lastErrorCode: t?.lastErrorCode ?? null,
      };
    });
  }

  onApplicationBootstrap(): void {
    this.current = this.report();
    this.timer = setInterval(() => {
      this.current = this.report();
    }, EVERY_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.current;
    // Son çağrıların sonucu süreç kapanırken kaybolmasın.
    await this.report();
  }

  async report(): Promise<void> {
    try {
      await RECORD[this.service](this.instanceId, JSON.stringify(this.snapshot())).execute(this.db);
      this.failing = false;
    } catch (err) {
      // Kesinti sürerken yarım dakikada bir satır yazılmaz; yalnız ilk hata.
      if (!this.failing) this.logger.warn({ event: 'integration.report_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      this.failing = true;
    }
  }

  private track(integration: IntegrationId): Track {
    let t = this.tracks.get(integration);
    if (t === undefined) {
      t = { failures: 0, lastOkMs: null, lastErrorMs: null, lastErrorCode: null };
      this.tracks.set(integration, t);
    }
    return t;
  }
}
