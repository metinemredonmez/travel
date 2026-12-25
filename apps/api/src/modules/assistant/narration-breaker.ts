// Anlatım devre kesicisi (PRD AI-03 AC4; 42 §14; EXC-01, RES-01). Red oranı son 60 dakikada en az 50 anlatımda %5'i aşınca açılır ve
// kendiliğinden kapanmaz: yönetici panelden gerekçeyle kapatır (A-15, ADM-11; 0081).
// - Durum veritabanındadır: önbellek boşalınca kapanmaz. Okunamazsa açık sayılır.
// - Sayaçlar Valkey'de, 5 dakikalık 12 kova. Anahtar dönemi (`epoch`) taşır: kapatılınca sayım baştan başlar, önceki dönemin retleri
//   yeni dönemi açamaz.
// - Yalnız modelin yeni ürettiği anlatım sayılır: önbellekten gelen oranı seyreltmez. Aynı planın reddi aynı kişi için saatte bir kez
//   sayılır: tek kişi aynı planı yineleyerek anlatımı herkese kapatamaz (0084 incelemesi; RES-01, BUS-05).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { BREAKER } from '../../platform/ai-status.js';
import type { Db } from '../../platform/database.js';
import { KvCache } from '../../platform/kv-cache.js';
import { DATABASE } from '../../platform/tokens.js';

const BUCKET_MS = 5 * 60_000;
const WINDOW_BUCKETS = 12;

@Injectable()
export class NarrationBreaker {
  private readonly logger = new Logger('NarrationBreaker');

  constructor(
    @Inject(DATABASE) private readonly db: Db,
    private readonly kv: KvCache,
  ) {}

  protected async state(): Promise<{ epoch: number; open: boolean } | undefined> {
    const r = await sql<{ epoch: number; open: boolean }>`SELECT epoch, open FROM assistant.narration_breaker`.execute(this.db);
    return r.rows[0];
  }

  protected async trip(epoch: number, samples: number, rejected: number): Promise<boolean> {
    const r = await sql<{ opened: boolean }>`SELECT assistant.open_narration_breaker(${epoch}::int, ${samples}::int, ${rejected}::int) AS opened`.execute(this.db);
    return r.rows[0]?.opened === true;
  }

  /** Açık mı? Okunamayan ya da eksik durum açıktır: anlatım yerine şablon gösterilir. */
  async open(): Promise<boolean> {
    try {
      return (await this.state())?.open !== false;
    } catch (err) {
      this.logger.error({ event: 'ai.narration.breaker_unreadable', error: err instanceof Error ? err.name : 'unknown' });
      return true;
    }
  }

  /** Bir anlatımın sonucunu sayar, oran aşıldıysa açar. `sample`: reddedilen plan ve kişi. Hata anlatımı bozmaz. */
  async count(rejected: boolean, now: number, sample: string): Promise<void> {
    try {
      const state = await this.state();
      if (state === undefined || state.open) return;
      const bucket = Math.floor(now / BUCKET_MS);
      const ttl = (WINDOW_BUCKETS + 2) * BUCKET_MS;
      if (rejected && !(await this.kv.setIfAbsent(`ainarr:x:${state.epoch}:${sample}`, '1', WINDOW_BUCKETS * BUCKET_MS))) return;
      const key = (kind: 'n' | 'r', b: number) => `ainarr:${kind}:${state.epoch}:${b}`;
      await this.kv.increment(key('n', bucket), ttl);
      if (!rejected) return;
      await this.kv.increment(key('r', bucket), ttl);
      const buckets = Array.from({ length: WINDOW_BUCKETS }, (_, i) => bucket - i);
      const values = await this.kv.getMany([...buckets.map((b) => key('n', b)), ...buckets.map((b) => key('r', b))]);
      const sum = (xs: (string | null)[]) => xs.reduce((a, x) => a + Number(x ?? 0), 0);
      const total = sum(values.slice(0, WINDOW_BUCKETS));
      const bad = sum(values.slice(WINDOW_BUCKETS));
      if (total >= BREAKER.minSamples && bad / total > BREAKER.maxRejectRate && (await this.trip(state.epoch, total, bad))) {
        this.logger.error({ event: 'ai.narration.circuit_open', total, rejected: bad });
      }
    } catch (err) {
      this.logger.warn({ event: 'ai.narration.counter_failed', error: err instanceof Error ? err.name : 'unknown' });
    }
  }
}
