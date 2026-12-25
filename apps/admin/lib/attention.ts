// Genel bakış sayılarından "bakılmalı" olanlar. A-01 kartlarının rozeti ve üst çubuktaki bildirim zili aynı kuraldan
// beslenir; ikisi ayrı şey söylemez. Saf fonksiyon: metin ve yetki süzgeci çağıranda.
import { aiAlerts } from './ai.ts';
import type { AdminOverview } from './api';
import { can } from './catalog.ts';

export type AttentionKey = 'aiService' | 'aiBudget' | 'aiFull' | 'aiClosed' | 'aiBreaker' | 'worker' | 'reports' | 'jobs' | 'paused' | 'outbox' | 'email' | 'retention' | 'revisions' | 'businessClaims' | 'businessChanges' | 'licenses' | 'freshness' | 'integrations' | 'security';
export type AttentionTile = 'reports' | 'revisions' | 'business' | 'licenses' | 'freshness' | 'jobs' | 'outbox' | 'email' | 'retention' | 'ai' | 'integrations';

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

/** Önem sırasıyla; sorun yoksa boş liste. Ekranı açabilen ama o listeyi göremeyen role sayı da gösterilmez. */
export function attentionItems(d: AdminOverview, roles: readonly string[]): AttentionItem[] {
  const ai = aiAlerts(d.ai);
  const all: ({ on: boolean } & AttentionItem)[] = [
    { key: 'worker', tile: 'jobs', on: !d.jobs.workerUp, count: 1, href: '/sistem', tone: 'neg' },
    { key: 'reports', tile: 'reports', on: d.reports.slaBreached > 0, count: d.reports.slaBreached, href: '/bildirimler', tone: 'neg' },
    { key: 'integrations', tile: 'integrations', on: d.integrations.failing > 0, count: d.integrations.failing, href: '/entegrasyonlar', tone: 'neg' },
    { key: 'security', tile: 'integrations', on: d.security.importantLast24h > 0, count: d.security.importantLast24h, href: '/entegrasyonlar#guvenlik/7/-/high', tone: 'neg' },
    { key: 'jobs', tile: 'jobs', on: d.jobs.deadLast24h > 0, count: d.jobs.deadLast24h, href: '/sistem#gecmis', tone: 'neg' },
    { key: 'outbox', tile: 'outbox', on: d.outbox.oldestSeconds > OUTBOX_LATE_SECONDS, count: d.outbox.pending, href: '/sistem', tone: 'neg' },
    { key: 'email', tile: 'email', on: d.email.failed > 0, count: d.email.failed, href: '/gonderimler', tone: 'neg' },
    { key: 'retention', tile: 'retention', on: d.retention.errorsLast24h > 0, count: d.retention.errorsLast24h, href: '/sistem#saklama', tone: 'neg' },
    { key: 'aiService', tile: 'ai', on: ai.service, count: 1, href: '/ai', tone: 'neg' },
    { key: 'aiClosed', tile: 'ai', on: ai.closed, count: 1, href: '/ai#butce', tone: 'neg' },
    { key: 'aiFull', tile: 'ai', on: ai.budget?.full === true, count: ai.budget?.percent ?? 0, href: '/ai#butce', tone: 'neg' },
    { key: 'aiBudget', tile: 'ai', on: ai.budget?.full === false, count: ai.budget?.percent ?? 0, href: '/ai#butce', tone: 'warn' },
    { key: 'aiBreaker', tile: 'ai', on: ai.breaker, count: 1, href: '/ai', tone: 'warn' },
    { key: 'paused', tile: 'jobs', on: d.jobs.pausedQueues > 0, count: d.jobs.pausedQueues, href: '/sistem', tone: 'warn' },
    { key: 'revisions', tile: 'revisions', on: d.revisions.pending > 0, count: d.revisions.pending, href: '/dogrulama', tone: 'warn' },
    { key: 'businessClaims', tile: 'business', on: d.business.claims > 0 && can('adminListBusinessClaims', roles), count: d.business.claims, href: '/isletmeler', tone: 'warn' },
    { key: 'businessChanges', tile: 'business', on: d.business.changes > 0, count: d.business.changes, href: '/isletmeler#oneriler', tone: 'warn' },
    { key: 'licenses', tile: 'licenses', on: d.licenses.expiringIn30Days > 0, count: d.licenses.expiringIn30Days, href: '/belgeler', tone: 'warn' },
    { key: 'freshness', tile: 'freshness', on: d.freshness.overdue > 0, count: d.freshness.overdue, href: '/tazelik', tone: 'warn' },
  ];
  return all.filter((i) => i.on).map(({ key, tile, count, href, tone }) => ({ key, tile, count, href, tone }));
}
