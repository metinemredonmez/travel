import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { sql } from 'kysely';
import type pg from 'pg';
import { type ApiConfig, type EmailKeys, loadConfig } from './config.js';
import { CursorCodec } from './cursor.js';
import { createDatabase, type Db } from './database.js';
import { FeatureFlags } from './feature-flags.js';
import { ClientVersionGuard, RateLimitTuningGuard, RuntimeSettings } from './runtime-settings.js';
import { ProblemFilter } from './problem.filter.js';
import { QueryParamsGuard } from './query-params.js';
import { EnvelopeKey } from './envelope.js';
import { API_CONFIG, DATABASE, EMAIL_KEYS, SEALED_RESPONSE_KEY, VALKEY } from './tokens.js';
import { CaptchaGate, CaptchaGuard } from './captcha.js';
import { RateLimitGuard, RateLimiter } from './rate-limit.js';
import { Idempotency } from './idempotency.js';
import { IdempotencyKeyGuard } from './idempotency-guard.js';
import { KvCache } from './kv-cache.js';
import { connectValkey, createValkey } from './valkey.js';
import type { Redis } from 'ioredis';
import { AccessGuard, PrincipalGuard } from './access.js';
import { AuditRecorder } from './audit.js';
import { BodyGuard } from './body.js';
import { Outbox } from './outbox.js';
import { Analytics } from './analytics.js';
import { ApiHeartbeat } from './api-heartbeat.js';
import { apiIntegrations } from './integration-declarations.js';
import { IntegrationMonitor } from './integration-monitor.js';
import { SecurityEvents } from './security-events.js';
import { assertNoSyntheticData } from './synthetic-guard.js';

const DB_POOL = Symbol('DB_POOL');

@Global()
@Module({
  providers: [
    { provide: API_CONFIG, useFactory: (): ApiConfig => loadConfig() },
    { provide: EMAIL_KEYS, inject: [API_CONFIG], useFactory: (c: ApiConfig): EmailKeys => c.emailKeys },
    // KMS seçilene kadar KEK tek kök sırdan amaç etiketiyle ayrı türetilir (envelope.ts; 41 §13.1, KEY-01).
    {
      provide: SEALED_RESPONSE_KEY,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig): EnvelopeKey =>
        new EnvelopeKey(c.emailKeys.secretKek, 'idempotency.response', c.emailKeys.secretKekVersion),
    },
    {
      provide: DB_POOL,
      inject: [API_CONFIG],
      useFactory: (config: ApiConfig) => createDatabase(config.databaseUrl),
    },
    {
      provide: DATABASE,
      inject: [DB_POOL, API_CONFIG],
      useFactory: async (h: { db: Db }, config: ApiConfig): Promise<Db> => {
        await assertNoSyntheticData(h.db, config.profile);
        return h.db;
      },
    },
    { provide: CursorCodec, inject: [API_CONFIG], useFactory: (c: ApiConfig) => new CursorCodec(c.cursorKey) },
    {
      provide: VALKEY,
      inject: [API_CONFIG],
      useFactory: async (config: ApiConfig): Promise<Redis> => {
        const redis = createValkey(config.valkeyUrl);
        await connectValkey(redis);
        return redis;
      },
    },
    { provide: APP_FILTER, useClass: ProblemFilter },
    // Sıra önemli (access.ts başı): kimlik çözülür → hız sınırı (panelde değişen değerle) sayar → sürüm kapısı →
    // erişim/CSRF kararı → girdi doğrulama.
    { provide: APP_GUARD, useClass: PrincipalGuard },
    { provide: APP_GUARD, useClass: RateLimitTuningGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: ClientVersionGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_GUARD, useClass: QueryParamsGuard },
    { provide: APP_GUARD, useClass: BodyGuard },
    { provide: APP_GUARD, useClass: IdempotencyKeyGuard },
    // AUT-02: kapıda ertelenen CAPTCHA kararı en son, gövde doğrulandıktan sonra (captcha.ts).
    { provide: APP_GUARD, useClass: CaptchaGuard },
    RateLimiter,
    CaptchaGate,
    Idempotency,
    SecurityEvents,
    AuditRecorder,
    Outbox,
    Analytics,
    KvCache,
    FeatureFlags,
    RuntimeSettings,
    ApiHeartbeat,
    {
      provide: IntegrationMonitor,
      inject: [DATABASE, API_CONFIG],
      useFactory: (db: Db, config: ApiConfig) => new IntegrationMonitor(db, 'api', apiIntegrations(config)),
    },
  ],
  // VALKEY (ham istemci) dışarı verilmez; modüller yalnız KvCache'in get/set yüzeyini kullanır.
  exports: [API_CONFIG, EMAIL_KEYS, DATABASE, CursorCodec, SecurityEvents, AuditRecorder, RateLimiter, CaptchaGate, Idempotency, Outbox, KvCache, FeatureFlags, RuntimeSettings, Analytics, IntegrationMonitor],
})
export class PlatformModule implements OnApplicationShutdown {
  private readonly handle: { db: Db; pool: pg.Pool };

  private readonly valkey: Redis;

  private readonly analytics: Analytics;

  constructor(@Inject(DB_POOL) handle: { db: Db; pool: pg.Pool }, @Inject(VALKEY) valkey: Redis, analytics: Analytics) {
    this.handle = handle;
    this.valkey = valkey;
    this.analytics = analytics;
  }

  async isReady(): Promise<boolean> {
    try {
      await sql`SELECT 1`.execute(this.handle.db);
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // Yanıtı gönderilmiş isteklerin analitik yazımı bağlantı kapanmadan biter (PLT-01).
    await this.analytics.idle();
    this.valkey.disconnect();
    await this.handle.db.destroy();
  }
}
