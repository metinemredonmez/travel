// AI bütçe defteri sahtesi (AI-03): rezervasyon sonucu sabit, kapanışlar kaydedilir. Birim testleri için.
import type { AiUsage } from '../../src/modules/assistant/ai-client.js';
import type { AiBudget, Reservation, ReserveResult } from '../../src/modules/assistant/budget.js';
import type { Principal } from '../../src/platform/principal.js';

export const RSV: Reservation = { rsv: '01938a30-0000-7000-8000-00000000r5v1', maxCostMicros: 1234, createdAt: new Date(), startedAt: 0 };

export function fakeBudget(
  result: 'reserved' | 'denied' | 'price_missing' | 'unavailable',
  log: { reserves: string[]; settles: { status: string; usage?: AiUsage; code?: string }[]; prompts?: (string | undefined)[] },
  opts: { optedOut?: boolean; costMicros?: number } = {},
): AiBudget {
  return {
    modelId: 'scripted',
    userOptedOut: (p: Principal): Promise<boolean> => Promise.resolve(p.kind === 'user' && (opts.optedOut ?? false)),
    reserve: (_p: Principal, purpose: string): Promise<ReserveResult> => {
      log.reserves.push(purpose);
      if (result === 'denied') return Promise.resolve({ kind: 'denied', by: 'actor_cost' });
      if (result === 'price_missing') return Promise.resolve({ kind: 'price_missing' });
      if (result === 'unavailable') return Promise.resolve({ kind: 'unavailable' });
      return Promise.resolve({ kind: 'reserved', reservation: RSV });
    },
    settle: (_r: Reservation, status: string, usage?: AiUsage, code?: string, promptVersion?: string) => {
      log.prompts?.push(promptVersion);
      log.settles.push({ status, ...(usage ? { usage } : {}), ...(code ? { code } : {}) });
      return Promise.resolve(opts.costMicros ?? 0);
    },
  } as unknown as AiBudget;
}

