// Genel bakış sayılarından "bakılmalı" olanlar. A-01 kartlarının rozeti ve üst çubuktaki bildirim zili aynı kuraldan
// beslenir; ikisi ayrı şey söylemez. Saf fonksiyon: metin ve yetki süzgeci çağıranda.
import type { AdminOverview } from './api';

export type AttentionKey = 'worker' | 'reports' | 'jobs' | 'paused' | 'outbox' | 'email' | 'retention' | 'revisions' | 'licenses' | 'freshness';
export type AttentionTile = 'reports' | 'revisions' | 'licenses' | 'freshness' | 'jobs' | 'outbox' | 'email' | 'retention';

export interface AttentionItem {
  key: AttentionKey;
  /** A-01'deki kart. */
  tile: AttentionTile;
  count: number;
  href: string;
  tone: 'neg' | 'warn';
}

/** Olay kutusu bu süreden uzun bekliyorsa bakılmalı. */
const OUTBOX_LATE_SECONDS = 300;

/** Önem sırasıyla; sorun yoksa boş liste. */
export function attentionItems(d: AdminOverview): AttentionItem[] {
  const all: ({ on: boolean } & AttentionItem)[] = [
    { key: 'worker', tile: 'jobs', on: !d.jobs.workerUp, count: 1, href: '/sistem', tone: 'neg' },
    { key: 'reports', tile: 'reports', on: d.reports.slaBreached > 0, count: d.reports.slaBreached, href: '/bildirimler', tone: 'neg' },
    { key: 'jobs', tile: 'jobs', on: d.jobs.deadLast24h > 0, count: d.jobs.deadLast24h, href: '/sistem#gecmis', tone: 'neg' },
    { key: 'outbox', tile: 'outbox', on: d.outbox.oldestSeconds > OUTBOX_LATE_SECONDS, count: d.outbox.pending, href: '/sistem', tone: 'neg' },
    { key: 'email', tile: 'email', on: d.email.failed > 0, count: d.email.failed, href: '/gonderimler', tone: 'neg' },
    { key: 'retention', tile: 'retention', on: d.retention.errorsLast24h > 0, count: d.retention.errorsLast24h, href: '/sistem#saklama', tone: 'neg' },
    { key: 'paused', tile: 'jobs', on: d.jobs.pausedQueues > 0, count: d.jobs.pausedQueues, href: '/sistem', tone: 'warn' },
    { key: 'revisions', tile: 'revisions', on: d.revisions.pending > 0, count: d.revisions.pending, href: '/dogrulama', tone: 'warn' },
    { key: 'licenses', tile: 'licenses', on: d.licenses.expiringIn30Days > 0, count: d.licenses.expiringIn30Days, href: '/belgeler', tone: 'warn' },
    { key: 'freshness', tile: 'freshness', on: d.freshness.overdue > 0, count: d.freshness.overdue, href: '/tazelik', tone: 'warn' },
  ];
  return all.filter((i) => i.on).map(({ key, tile, count, href, tone }) => ({ key, tile, count, href, tone }));
}
