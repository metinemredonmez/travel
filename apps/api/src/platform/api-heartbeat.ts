// api sürecinin nabzı (ADM-10, A-14; 0063): yarım dakikada bir hazır olup olmadığını veritabanına yazar; panel "api
// çalışıyor mu" sorusunu buradan yanıtlar. Nabız yazılamazsa api etkilenmez: panel son görülme anının eskidiğini görür.
import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'kysely';
import type { Redis } from 'ioredis';
import type { Db } from './database.js';
import { DATABASE, VALKEY } from './tokens.js';

const EVERY_MS = 30_000;

@Injectable()
export class ApiHeartbeat implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('ApiHeartbeat');

  readonly instanceId = randomUUID();

  private timer: NodeJS.Timeout | undefined;

  private current: Promise<void> | undefined;

  private failing = false;

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  onApplicationBootstrap(): void {
    this.current = this.beat();
    this.timer = setInterval(() => {
      this.current = this.beat();
    }, EVERY_MS);
    this.timer.unref();
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.current;
  }

  async beat(): Promise<void> {
    try {
      const uptime = Math.floor(process.uptime());
      await sql`SELECT platform.record_api_heartbeat(${this.instanceId}::uuid, ${uptime}::int, ${this.valkey.status === 'ready'})`.execute(this.db);
      this.failing = false;
    } catch (err) {
      // Kesinti sürerken yarım dakikada bir satır yazılmaz; yalnız ilk hata.
      if (!this.failing) this.logger.warn({ event: 'api.heartbeat_failed', code: (err as { code?: string }).code ?? (err as Error).name });
      this.failing = true;
    }
  }
}
