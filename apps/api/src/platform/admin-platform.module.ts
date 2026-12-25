// api-admin platform bileşimi (ADM-S; 40 §8.7). İstemci API'sinin PlatformModule'ünü yüklemez: kendi yapılandırması
// (`loadAdminConfig`), kendi veritabanı rolü (`app_admin`), kendi kapıları. Paylaşılan parçalar (hız sınırı, olay,
// denetim, hata biçimi) aynı koddur; yalnız admin yapılandırmasıyla kurulur.
import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { sql } from 'kysely';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { AdminAccessGuard, AdminIdempotencyKeyGuard, AdminPrincipalGuard, AdminRateLimitGuard } from './admin-access.js';
import { AuditRecorder } from './audit.js';
import { AdminBodyGuard } from './body.js';
import { type AdminConfig, loadAdminConfig } from './config.js';
import { createDatabase, type Db } from './database.js';
import { EnvelopeKey } from './envelope.js';
import { Idempotency } from './idempotency.js';
import { adminIntegrations } from './integration-declarations.js';
import { IntegrationMonitor } from './integration-monitor.js';
import { Outbox } from './outbox.js';
import { ProblemFilter } from './problem.filter.js';
import { QueryParamsGuard } from './query-params.js';
import { RateLimiter } from './rate-limit.js';
import { SecurityEvents } from './security-events.js';
import { assertNoSyntheticData } from './synthetic-guard.js';
import { ADMIN_CONFIG, DATABASE, SEALED_RESPONSE_KEY, VALKEY, VALKEY_READY } from './tokens.js';
import { connectValkey, createValkey } from './valkey.js';

const ADMIN_DB_POOL = Symbol('ADMIN_DB_POOL');

@Global()
@Module({
  providers: [
    { provide: ADMIN_CONFIG, useFactory: (): AdminConfig => loadAdminConfig() },
    {
      provide: ADMIN_DB_POOL,
      inject: [ADMIN_CONFIG],
      useFactory: (config: AdminConfig) => createDatabase(config.databaseUrl, 'admin'),
    },
    {
      provide: DATABASE,
      inject: [ADMIN_DB_POOL, ADMIN_CONFIG],
      useFactory: async (h: { db: Db }, config: AdminConfig): Promise<Db> => {
        // OPS-01: üretimde sentetik fikstür varsa admin süreci de başlamaz.
        await assertNoSyntheticData(h.db, config.profile);
        return h.db;
      },
    },
    {
      provide: VALKEY,
      inject: [ADMIN_CONFIG],
      useFactory: async (config: AdminConfig): Promise<Redis> => {
        const redis = createValkey(config.valkeyUrl);
        await connectValkey(redis);
        return redis;
      },
    },
    { provide: VALKEY_READY, inject: [VALKEY], useFactory: (redis: Redis) => () => redis.status === 'ready' },
    SecurityEvents,
    AuditRecorder,
    // Davet kodu gibi bir kez gösterilen yanıtlar tekrar deposunda şifreli durur (KEY-01). E-posta anahtarları tanımlı değilse
    // anahtar yoktur ve bu uçlar çalışmaz.
    {
      provide: SEALED_RESPONSE_KEY,
      inject: [ADMIN_CONFIG],
      useFactory: ({ emailKeys: k }: AdminConfig) => (k === null ? undefined : new EnvelopeKey(k.secretKek, 'idempotency.response', k.secretKekVersion)),
    },
    // G-29: tekrarlanan istek deposu (satır düzeyi güvenlikle yalnız admin satırları) ve yayın olayları kutusu.
    Idempotency,
    Outbox,
    // ADM-12: panelin kendi dış çağrıları (kurumsal giriş, Google, Apple).
    {
      provide: IntegrationMonitor,
      inject: [DATABASE, ADMIN_CONFIG],
      useFactory: (db: Db, config: AdminConfig) => new IntegrationMonitor(db, 'admin', adminIntegrations(config)),
    },
    {
      provide: RateLimiter,
      inject: [VALKEY, ADMIN_CONFIG, SecurityEvents],
      useFactory: (redis: Redis, config: AdminConfig, security: SecurityEvents) => new RateLimiter(redis, config, security),
    },
    { provide: APP_FILTER, inject: [ADMIN_CONFIG], useFactory: (config: AdminConfig) => new ProblemFilter(config) },
    // Sıra önemli (admin-access.ts başı).
    { provide: APP_GUARD, useClass: AdminPrincipalGuard },
    { provide: APP_GUARD, useClass: AdminRateLimitGuard },
    { provide: APP_GUARD, useClass: AdminAccessGuard },
    { provide: APP_GUARD, useClass: QueryParamsGuard },
    { provide: APP_GUARD, useClass: AdminIdempotencyKeyGuard },
    { provide: APP_GUARD, useClass: AdminBodyGuard },
  ],
  exports: [ADMIN_CONFIG, DATABASE, VALKEY_READY, SecurityEvents, AuditRecorder, Idempotency, Outbox, RateLimiter, IntegrationMonitor],
})
export class AdminPlatformModule implements OnApplicationShutdown {
  constructor(
    @Inject(ADMIN_DB_POOL) private readonly handle: { db: Db; pool: pg.Pool },
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  async isReady(): Promise<boolean> {
    try {
      await sql`SELECT 1`.execute(this.handle.db);
      return this.valkey.status === 'ready';
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.valkey.disconnect();
    await this.handle.db.destroy();
  }
}
