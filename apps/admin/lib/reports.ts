// A-06 Bildirimler ekranının (ADM-06) saf kuralları: kalan süre, sıradaki adım, sonuç ↔ karar, devir ve toplu kaldırma.
// Ağ ve React yok; lib/reports.test.ts denetler. Karar her zaman sunucudadır (0078), burası yalnız gösterir.
import type { AdminReport, TakedownResult } from './api';
import type { PlaceTab } from './catalog.ts';
import { duration } from './providers.ts';

type Tone = 'pos' | 'warn' | 'neg' | 'neutral';

export type ReportReason = NonNullable<AdminReport['reason']>;
export type ReportPriority = AdminReport['priority'];
export type ReportStatus = AdminReport['status'];
export type SlaState = AdminReport['slaState'];
export type Resolution = NonNullable<AdminReport['resolution']>;
export type TakedownReason = 'official_notice' | 'license_issue' | 'other';
export type TakedownOutcome = TakedownResult['results'][number]['outcome'];

export const REPORT_REASONS: readonly ReportReason[] = ['price', 'closed', 'license', 'contact', 'photo', 'other'];
export const REPORT_PRIORITIES: readonly ReportPriority[] = ['p0', 'p1', 'p2'];
export const OPEN_STATUSES = ['open', 'in_progress'] as const;
export const CLOSED_STATUSES = ['resolved', 'rejected'] as const;
export const RESOLUTIONS: readonly Resolution[] = ['data_corrected', 'content_removed', 'no_action', 'duplicate'];
export const TAKEDOWN_REASONS: readonly TakedownReason[] = ['official_notice', 'license_issue', 'other'];
/** Bir istekte en çok bu kadar tesis (sözleşme `BulkTakedownInput.placeIds`). */
export const TAKEDOWN_MAX = 100;
/** Resmî yazının geldiği an bundan eski olamaz (sözleşme `OfficialNoticeInput`). */
export const NOTICE_MAX_DAYS = 90;
export const REFERENCE_MAX = 120;
export const TEXT_MAX = 1000;

export const PRIORITY_TONE: Record<ReportPriority, Tone> = { p0: 'neg', p1: 'warn', p2: 'neutral' };
export const REPORT_TONE: Record<ReportStatus, Tone> = { open: 'warn', in_progress: 'neutral', resolved: 'pos', rejected: 'neutral' };
export const SLA_TONE: Record<SlaState, Tone> = { on_time: 'neutral', warning: 'warn', critical: 'neg', breached: 'neg', met: 'pos', missed: 'neg' };
export const OUTCOME_TONE: Record<TakedownOutcome, Tone> = { suspended: 'pos', already_suspended: 'neutral', not_published: 'neutral', not_found: 'neg' };

/** Bildirimin konusuna göre bilginin düzeltildiği sekme; resmî yazıda genel sekme. */
export const REASON_TAB: Record<ReportReason, PlaceTab> = { price: 'fiyatlar', closed: 'genel', license: 'belge', contact: 'iletisim', photo: 'medya', other: 'genel' };

export const isOpenReport = (r: Pick<AdminReport, 'status'>): boolean => r.status === 'open' || r.status === 'in_progress';

/** Üstlenilip kuyruğa bırakılmış: durum `in_progress`, ilgilenen yok. */
export const isReleased = (r: Pick<AdminReport, 'status' | 'assigneeAdminId'>): boolean => r.status === 'in_progress' && r.assigneeAdminId === null;

/** Son ana kalan ya da geçen süre, dakikaya yuvarlanır. */
export function timeLeft(slaDueAt: string, now: number): { late: boolean; days: number; hours: number; minutes: number } {
  const minutes = Math.round((Date.parse(slaDueAt) - now) / 60_000);
  return { late: minutes < 0, ...duration(Math.abs(minutes)) };
}

/** Sonuç kararı belirler: düzeltme ve kaldırma "çözüldü", öteki ikisi "reddedildi". */
export const statusFor = (resolution: Resolution): 'resolved' | 'rejected' => (resolution === 'data_corrected' || resolution === 'content_removed' ? 'resolved' : 'rejected');

export const noteRequired = (r: Pick<AdminReport, 'kind'>, resolution: Resolution): boolean => r.kind === 'official_notice' || resolution === 'no_action';

/** "Yayından kaldırıldı" sonucu tesis yayındayken yazılamaz. */
export const mustTakeDown = (r: Pick<AdminReport, 'placeStatus'>, resolution: Resolution): boolean => resolution === 'content_removed' && r.placeStatus === 'published';

/** Sıradaki adım: kim ne yapmalı. */
export type NextStep = 'closed' | 'take' | 'work' | 'other';
export function nextStep(r: Pick<AdminReport, 'status' | 'assigneeAdminId'>, me: string | undefined): NextStep {
  if (!isOpenReport(r)) return 'closed';
  if (r.assigneeAdminId === null) return 'take';
  if (r.assigneeAdminId !== me) return 'other';
  return r.status === 'open' ? 'take' : 'work';
}

/** Başkasına vermek ya da boşa çıkarmak: üstlenen kişi ya da admin. Moderatör herkesten kendine alabilir. */
export const canHandOver = (r: Pick<AdminReport, 'assigneeAdminId'>, me: string | undefined, roles: readonly string[]): boolean =>
  roles.includes('admin') || (me !== undefined && r.assigneeAdminId === me);

/** Üstlenme isteği: beklemedeki bildirim işleme alınır, başkasındaki bana geçer. */
export const takeBody = (r: Pick<AdminReport, 'status' | 'version'>, me: string): { status?: 'in_progress'; assigneeAdminId: string; version: number } => ({
  ...(r.status === 'open' ? { status: 'in_progress' as const } : {}), assigneeAdminId: me, version: r.version,
});

/** Konu süzgecinin tek listesi: resmî yazı türdür, ötekiler neden. */
export const subjectQuery = (subject: string): { kind?: string; reason?: string } => (subject === '' ? {} : subject === 'official_notice' ? { kind: subject } : { reason: subject });

/** Bildirimden açılan kaldırmanın nedeni. */
export const takedownReason = (r: Pick<AdminReport, 'kind' | 'reason'>): TakedownReason => (r.kind === 'official_notice' ? 'official_notice' : r.reason === 'license' ? 'license_issue' : 'other');

/** Seçime ekler: yinelenen ve sınırı aşan tesis eklenmez. */
export function addPlaces<T extends { id: string }>(selected: readonly T[], more: readonly T[]): T[] {
  const out = new Map(selected.map((x) => [x.id, x]));
  for (const x of more) if (out.size < TAKEDOWN_MAX && !out.has(x.id)) out.set(x.id, x);
  return [...out.values()];
}

export function countOutcomes(results: TakedownResult['results']): Record<TakedownOutcome, number> {
  const n: Record<TakedownOutcome, number> = { suspended: 0, already_suspended: 0, not_published: 0, not_found: 0 };
  for (const x of results) n[x.outcome] += 1;
  return n;
}

export type NoticeIssue = 'required' | 'future' | 'old';
/** Resmî yazının geldiği an: boş, gelecekte ya da 90 günden eski olamaz. */
export function noticeTimeIssue(at: string | null, now: number): NoticeIssue | null {
  if (at === null) return 'required';
  const t = Date.parse(at);
  return t > now + 60_000 ? 'future' : t < now - NOTICE_MAX_DAYS * 86_400_000 ? 'old' : null;
}
