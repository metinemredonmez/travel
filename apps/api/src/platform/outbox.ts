// Olay üreticisi (41 §12.1; 40 §4.3). Olay, durum değişikliğiyle AYNI transaction'da yazılır: commit olmazsa
// olay da yoktur, commit olursa kaybolmaz. Bu yüzden `add` yalnız transaction kabul eder. Kuyruğa taşıma
// worker sürecindeki rölenin işidir; api Redis'e iş eklemez.
import { Injectable } from '@nestjs/common';
import { sql, type Transaction } from 'kysely';
import type { Database } from './database.js';
import { EVENTS, type EventPayloads, type EventType, validateEventPayload } from './events.js';
import { currentRequest, currentTrace } from './request-context.js';
import { childSpan, formatTraceparent } from './trace-context.js';
import { uuidv7 } from './uuidv7.js';

@Injectable()
export class Outbox {
  async add<T extends EventType>(
    trx: Transaction<Database>,
    type: T,
    aggregateId: string,
    payload: EventPayloads[T],
    opts: { availableAt?: Date } = {},
  ): Promise<string> {
    // Kayda uymayan yük programlama hatasıdır: transaction geri alınır (LOG-02: kişisel veri olaya giremez).
    const errors = validateEventPayload(type, payload);
    if (errors.length > 0) throw new Error(`Olay yükü kayda uymuyor: ${type} (${errors.join('; ')})`);
    const def = EVENTS[type];
    const meta = currentRequest();
    const trace = currentTrace();
    const id = uuidv7();
    await trx
      .insertInto('platform.outbox')
      .values({
        id,
        aggregate_type: def.aggregate,
        aggregate_id: aggregateId,
        event_type: type,
        event_version: def.version,
        payload: JSON.stringify(payload),
        // İz olayla taşınır; worker işi aynı izde yeni span açar (P-08; 40 §12.1, §16.1).
        metadata: JSON.stringify({
          ...(meta?.requestId === undefined ? {} : { requestId: meta.requestId }),
          ...(trace === undefined ? {} : { traceparent: formatTraceparent(childSpan(trace)) }),
        }),
        available_at: opts.availableAt ?? sql<Date>`now()`,
      })
      .execute();
    return id;
  }
}
