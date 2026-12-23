// Sistem durumu kararları (ADM-10, A-14): nabız ve kuyruk satırından panelin gösterdiği tek sözcük. Saf fonksiyonlar;
// eşik ve öncelik burada tek yerde (birim test: test/system-health.unit.test.ts).

/** api ve worker 30 saniyede bir yazar; üç yazım kaçarsa bilgi eskidir. */
export const HEARTBEAT_FRESH_SECONDS = 90;
/** Zamanlanmış çalışma bu kadar gecikirse `late`. */
export const LATE_AFTER_MS = 120_000;

export type ServiceState = 'up' | 'degraded' | 'down' | 'unknown';
export type QueueHealth = 'ok' | 'paused' | 'failing' | 'late' | 'no_consumer' | 'stale' | 'unknown';

export interface Heartbeat {
  readyInstances: number;
  freshInstances: number;
  lastSeenAt: Date | null;
}

export function serviceState(h: Heartbeat): ServiceState {
  if (h.lastSeenAt === null) return 'unknown';
  if (h.freshInstances === 0) return 'down';
  return h.readyInstances > 0 ? 'up' : 'degraded';
}

export interface QueueFacts {
  capturedAt: Date | null;
  hasConsumer: boolean;
  paused: boolean;
  scheduled: boolean;
  nextRunAt: Date | null;
  /** Son biten deneme başarısız mı (hiç deneme yoksa false). */
  lastRunFailed: boolean;
}

/**
 * Öncelik: bilgi yok → bilgi eski → tüketen yok → duraklatılmış → gecikmiş → son deneme hatalı → iyi.
 * Eski bilgiyle "çalışıyor" denmez (EXC-01): worker susarsa bütün kuyruklar `stale` olur.
 */
export function queueHealth(q: QueueFacts, now: Date): QueueHealth {
  if (q.capturedAt === null) return 'unknown';
  if (now.getTime() - q.capturedAt.getTime() > HEARTBEAT_FRESH_SECONDS * 1000) return 'stale';
  if (!q.hasConsumer) return 'no_consumer';
  if (q.paused) return 'paused';
  if (q.scheduled && (q.nextRunAt === null || now.getTime() - q.nextRunAt.getTime() > LATE_AFTER_MS)) return 'late';
  return q.lastRunFailed ? 'failing' : 'ok';
}
