// A-12 Kapalı beta (ADM-09): saf kurallar. lib/beta.test.ts denetler.
import type { Tone } from '@/components/ingot/shell/kit';
import type { BetaInvite, WaitlistEntry, WaitlistInviteResult } from './api';
import { istanbulDay } from './catalog.ts';

export const BETA_TABS = ['davet-kodlari', 'bekleme-listesi'] as const;
export type BetaTab = (typeof BETA_TABS)[number];

export const INVITE_STATES = ['active', 'used_up', 'expired', 'revoked'] as const satisfies readonly BetaInvite['state'][];
export const INVITE_SOURCES = ['panel', 'waitlist', 'operator'] as const satisfies readonly BetaInvite['source'][];
export const INVITE_TONE: Record<BetaInvite['state'], Tone> = { active: 'pos', used_up: 'neutral', expired: 'neutral', revoked: 'neg' };
/** Listede kodun başı: kişinin elindeki `BETA-K7QM-…` ile eşleşsin. */
export const codeHead = (prefix: string): string => `BETA-${prefix}…`;
export const MAX_USES = 1000;
/** Sunucu en çok 365 gün kabul eder; gün sonu yazıldığı için bir gün eksiği seçtirilir. */
export const MAX_CODE_DAYS = 364;
export const CODE_DAYS = 30;
export const NOTE_MAX = 200;

const DAY_MS = 86_400_000;
export const dayAfter = (days: number, now: number): string => istanbulDay(new Date(now + days * DAY_MS));
/** Seçilen günün sonu (İstanbul). Bozuk gün null. */
export function endOfDay(day: string): string | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T23:59:59+03:00`) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

export const WAITLIST_STATUSES = ['waiting', 'invited', 'removed'] as const satisfies readonly WaitlistEntry['status'][];
export const MARKETING = ['none', 'pending', 'confirmed', 'withdrawn'] as const satisfies readonly WaitlistEntry['marketing'][];
export const INVITE_BATCH = 50;
export const INVITE_DAYS = { default: 14, max: 60 } as const;

export type EntryState = 'waiting' | 'preparing' | 'active' | 'used' | 'expired' | 'removed';
export const entryState = (x: Pick<WaitlistEntry, 'status' | 'inviteState'>): EntryState => (x.status === 'invited' ? (x.inviteState ?? 'preparing') : x.status);
export const ENTRY_TONE: Record<EntryState, Tone> = { waiting: 'warn', preparing: 'neutral', active: 'neutral', used: 'pos', expired: 'neg', removed: 'neutral' };
/** Kullanılmadan süresi geçen davet yenilenebilir. */
export const canInvite = (x: Pick<WaitlistEntry, 'status' | 'inviteState'>): boolean => ['waiting', 'expired'].includes(entryState(x));

/** En uzun bekleyenler önce (sunucunun sırası); en çok 50 kişi bir kerede davet edilir. */
export const firstInvitable = (rows: readonly WaitlistEntry[], n: number): string[] => rows.filter(canInvite).slice(0, Math.min(n, INVITE_BATCH)).map((x) => x.id);

export type InviteOutcome = WaitlistInviteResult['results'][number]['outcome'];
export const INVITE_OUTCOMES = ['invited', 'already_invited', 'has_account', 'removed', 'not_found'] as const satisfies readonly InviteOutcome[];
export const countInvites = (results: WaitlistInviteResult['results']): Record<InviteOutcome, number> => {
  const out: Record<InviteOutcome, number> = { invited: 0, already_invited: 0, has_account: 0, removed: 0, not_found: 0 };
  for (const r of results) out[r.outcome] += 1;
  return out;
};
