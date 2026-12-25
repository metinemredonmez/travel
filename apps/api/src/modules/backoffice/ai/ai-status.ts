// AI servisinin durum satırı (0081): A-15 bütününü, A-14 ve A-01 yalnız tek sözcüğü gösterir (ADM-11).
import { sql } from 'kysely';
import { type AiReport, type AiServiceRecord, type AiServiceState, aiServiceState } from '../../../platform/ai-status.js';
import type { Db } from '../../../platform/database.js';

interface Row {
  state: AiServiceRecord;
  error_code: string | null;
  configured_model: string | null;
  /** api yazarken `readAiReport` ile denetler; burada aynı biçimdedir. */
  report: AiReport | null;
  checked_at: Date;
  last_ok_at: Date | null;
}

export interface AiServiceFacts {
  state: AiServiceState;
  errorCode: string | null;
  checkedAt: Date | null;
  lastReportAt: Date | null;
  expectedModel: string | null;
  report: AiReport | null;
}

export async function aiServiceFacts(db: Db, now: Date): Promise<AiServiceFacts> {
  const { rows } = await sql<Row>`SELECT state, error_code, configured_model, report, checked_at, last_ok_at FROM assistant.service_state`.execute(db);
  const r = rows[0];
  const state = aiServiceState(r === undefined ? null : { state: r.state, checkedAt: r.checked_at }, now);
  return {
    state,
    errorCode: state === 'unknown' ? null : (r?.error_code ?? null),
    checkedAt: r?.checked_at ?? null,
    lastReportAt: r?.last_ok_at ?? null,
    expectedModel: r?.configured_model ?? null,
    report: r?.report ?? null,
  };
}
