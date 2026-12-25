// worker sürecinin platform katmanı (40 §12; 41 §16.1). api'nin PlatformModule'ünden ayrıdır: HTTP kapıları,
// istek bağlamı ve hız sınırı yoktur; veritabanına app_worker rolüyle bağlanır.
import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { sql } from 'kysely';
import type pg from 'pg';
import { AuditRecorder } from '../audit.js';
import { type EmailKeys, loadWorkerConfig, type WorkerConfig } from '../config.js';
import { createDatabase, type Db } from '../database.js';
import { workerIntegrations } from '../integration-declarations.js';
import { IntegrationMonitor } from '../integration-monitor.js';
import { Outbox } from '../outbox.js';
import { SecurityEvents } from '../security-events.js';
import { assertNoSyntheticData } from '../synthetic-guard.js';
import { DATABASE, DB_POOL, EMAIL_KEYS, WORKER_CONFIG } from '../tokens.js';
import { AnalyticsRetentionHandler } from './analytics-retention.js';
import { DataRetentionHandler } from './data-retention.js';
import { JOB_PUBLISHER, JobQueues } from './bull.js';
import { JobHistory } from './job-history.js';
import { JobMonitor } from './job-monitor.js';
import { JobRegistry, JobRunner } from './jobs.js';
import { OutboxRelay } from './outbox-relay.js';
import { PartitionMaintenanceHandler } from './partition-maintenance.js';
import { ScheduleReconciler } from './scheduler.js';

const DB_HANDLE = Symbol('DB_HANDLE');

@Global()
@Module({
  providers: [
    { provide: WORKER_CONFIG, useFactory: (): WorkerConfig => loadWorkerConfig() },
    { provide: EMAIL_KEYS, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig): EmailKeys => c.emailKeys },
    { provide: DB_HANDLE, inject: [WORKER_CONFIG], useFactory: (c: WorkerConfig) => createDatabase(c.databaseUrl, 'worker') },
    {
      provide: DATABASE,
      inject: [DB_HANDLE, WORKER_CONFIG],
      useFactory: async (h: { db: Db }, config: WorkerConfig): Promise<Db> => {
        await assertNoSyntheticData(h.db, config.profile);
        return h.db;
      },
    },
    { provide: DB_POOL, inject: [DB_HANDLE], useFactory: (h: { pool: pg.Pool }) => h.pool },
    JobQueues,
    { provide: JOB_PUBLISHER, useExisting: JobQueues },
    JobRegistry,
    JobHistory,
    JobRunner,
    JobMonitor,
    OutboxRelay,
    PartitionMaintenanceHandler,
    AnalyticsRetentionHandler,
    DataRetentionHandler,
    ScheduleReconciler,
    Outbox,
    SecurityEvents,
    AuditRecorder,
    {
      provide: IntegrationMonitor,
      inject: [DATABASE, WORKER_CONFIG],
      useFactory: (db: Db, config: WorkerConfig) => new IntegrationMonitor(db, 'worker', workerIntegrations(config)),
    },
  ],
  exports: [WORKER_CONFIG, EMAIL_KEYS, DATABASE, JobQueues, JOB_PUBLISHER, JobRegistry, Outbox, SecurityEvents, AuditRecorder, IntegrationMonitor],
})
export class WorkerPlatformModule implements OnApplicationShutdown {
  constructor(
    @Inject(DB_HANDLE) private readonly handle: { db: Db; pool: pg.Pool },
    private readonly queues: JobQueues,
  ) {}

  async isReady(): Promise<boolean> {
    try {
      await sql`SELECT 1`.execute(this.handle.db);
      return await this.queues.ping();
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.handle.db.destroy();
  }
}
