// `iys-sync` (15 dakikada bir; ACC-06 AC3; 6563 md. 11(5)). Pazarlama rızası satırlarını (onay ve ret) eskiden yeniye
// İYS'ye aktarır. worker rıza tablosunu okuyamaz: bekleyen satırları `identity.due_iys_consents`, sonucu
// `identity.mark_iys_consents` ile. Taşıyıcı kapalıysa (İYS bağlantısı yok) hiçbir şey yapmaz; satırlar bekler.
// Partiye yanıt alınamazsa satırlar `unreachable` işaretlenir: sonraki çalışma yeniden dener ve deneme sayılmaz. İYS'nin geri
// çevirdiği satır sayılır; beşincide karar panelde elle çözüm bekler (0087, G-26). Log'a adres ve kimlik yazılmaz.
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { sql } from 'kysely';
import type { Db } from '../../platform/database.js';
import { IntegrationMonitor } from '../../platform/integration-monitor.js';
import { DATABASE } from '../../platform/tokens.js';
import { type JobHandler, JobRegistry } from '../../platform/worker/jobs.js';
import { IYS_TRANSPORT, type IysTransport } from './iys-transport.js';

const BATCH = 500;

export interface IysSyncResult {
  synced: number;
  failed: number;
}

@Injectable()
export class IysSyncHandler implements JobHandler<'iys-sync'>, OnModuleInit {
  readonly queue = 'iys-sync' as const;

  private readonly logger = new Logger('IysSync');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(IYS_TRANSPORT) private readonly transport: IysTransport,
    private readonly registry: JobRegistry,
    private readonly integrations: IntegrationMonitor,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(): Promise<void> {
    const r = await this.run();
    if (r.failed > 0) this.logger.warn({ event: 'iys_sync.failed', ...r });
    else if (r.synced > 0) this.logger.log({ event: 'iys_sync.done', ...r });
  }

  async run(limit = BATCH): Promise<IysSyncResult> {
    if (!this.transport.enabled) return { synced: 0, failed: 0 };
    const { rows } = await sql<{ consent_id: string; email: string; granted: boolean; consented_at: Date; channel: string }>`
      SELECT * FROM identity.due_iys_consents(${limit}::integer)`.execute(this.db);
    if (rows.length === 0) return { synced: 0, failed: 0 };
    let accepted: string[] = [];
    let rejected: string[] = rows.map((r) => r.consent_id);
    let answered = false;
    try {
      ({ accepted, rejected } = await this.transport.send(
        rows.map((r) => ({
          id: r.consent_id,
          email: r.email,
          granted: r.granted,
          consentedAt: r.consented_at,
          channel: r.channel === 'mobile' ? 'mobile' : 'web',
        })),
      ));
      answered = true;
      this.integrations.ok('iys');
    } catch (err) {
      this.integrations.fail('iys', 'transport_error');
      this.logger.warn({ event: 'iys_sync.transport_error', error: (err as Error).name, batch: rows.length });
    }
    const synced = await this.mark(accepted, 'synced');
    const failed = await this.mark(rejected, answered ? 'failed' : 'unreachable');
    return { synced, failed };
  }

  private async mark(ids: readonly string[], status: 'synced' | 'failed' | 'unreachable'): Promise<number> {
    if (ids.length === 0) return 0;
    const { rows } = await sql<{ n: number }>`
      SELECT identity.mark_iys_consents(${sql.val(ids)}::uuid[], ${status}) AS n`.execute(this.db);
    return rows[0]?.n ?? 0;
  }
}
