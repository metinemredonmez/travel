// AI servisinin durum bildirimi (ADM-11; EKSIKLER G-07; panel A-15, A-14). api yarım dakikada bir ai'a sorar, yanıtı kapalı kümeyle
// denetler ve veritabanına yazar: panel süreci ai'a bağlanmaz ve servis imza anahtarını taşımaz (KEY-01, ARC-05). Model çağrılmaz,
// bütçe harcanmaz. Yazılamazsa api etkilenmez; panel bilginin eskidiğini görür (EXC-01).
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'kysely';
import { type AiReport, type AiServiceRecord, readAiReport } from '../../platform/ai-status.js';
import type { ApiConfig } from '../../platform/config.js';
import type { Db } from '../../platform/database.js';
import { API_CONFIG, DATABASE } from '../../platform/tokens.js';
import { AiServiceClient, AiServiceUnavailable } from './ai-client.js';

const EVERY_MS = 30_000;

interface Observation {
  state: AiServiceRecord;
  error: string | null;
  report: AiReport | null;
}

@Injectable()
export class AiStateReporter implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('AiStateReporter');

  private readonly stop = new AbortController();

  private timer: NodeJS.Timeout | undefined;

  private current: Promise<void> | undefined;

  private failing = false;

  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DATABASE) private readonly db: Db,
    private readonly ai: AiServiceClient,
  ) {}

  onApplicationBootstrap(): void {
    this.current = this.report();
    this.timer = setInterval(() => {
      this.current = this.report();
    }, EVERY_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.stop.abort();
    await this.current;
  }

  async observe(): Promise<Observation> {
    if (!this.ai.configured) return { state: 'not_configured', error: null, report: null };
    let body: unknown;
    try {
      body = await this.ai.status(this.stop.signal);
    } catch (err) {
      if (!(err instanceof AiServiceUnavailable)) throw err;
      // 503: süreç ayakta ama açılış penceresinde ya da hazır değil. Diğerleri ulaşılamıyor sayılır.
      if (err.status === 503) return { state: 'not_ready', error: 'http_503', report: null };
      return { state: 'unreachable', error: err.status === undefined ? err.reason : `http_${err.status}`, report: null };
    }
    const report = readAiReport(body);
    if (report === null) return { state: 'unreachable', error: 'response_shape', report: null };
    return report.ready ? { state: 'ready', error: null, report } : { state: 'not_ready', error: 'snapshot_unavailable', report };
  }

  async report(): Promise<void> {
    try {
      const o = await this.observe();
      if (this.stop.signal.aborted) return;
      await sql`SELECT assistant.record_service_state(${o.state}, ${o.error}, ${this.config.aiService?.modelId ?? null},
            ${o.report === null ? null : JSON.stringify(o.report)}::jsonb)`.execute(this.db);
      this.failing = false;
    } catch (err) {
      if (!this.failing) this.logger.warn({ event: 'ai.state_report_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      this.failing = true;
    }
  }
}
