// Pazarlama izninin panel mantığı (G-26): karar elle çözüm bekliyorsa hangi düğmeler açık.
import type { IysDelivery } from './api.ts';

export type IysCommandKind = 'retry' | 'request_void' | 'approve_void' | 'reject_void';

/** Talebi açan kişi onaylayamaz (sunucu da reddeder); kendi talebini kapatabilir. */
export function iysActions(row: Pick<IysDelivery, 'needsDecision' | 'voidRequest'>, me: string | null): IysCommandKind[] {
  if (!row.needsDecision) return [];
  if (row.voidRequest === null) return ['retry', 'request_void'];
  return row.voidRequest.requestedBy === me ? ['retry', 'reject_void'] : ['approve_void', 'reject_void', 'retry'];
}

/** `monthly_news:2026-12-20` → şablon ve gün; biçim uymuyorsa null. */
export function messageRef(ref: string | null): { template: string; day: string } | null {
  const m = /^([a-z0-9_]{1,40}):([0-9]{4}-[0-9]{2}-[0-9]{2})$/.exec(ref ?? '');
  return m ? { template: m[1] as string, day: m[2] as string } : null;
}
