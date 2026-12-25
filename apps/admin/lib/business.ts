// A-26 İşletmeler ekranının (G-107; docs/58) saf kuralları: hangi kanıt seçilebilir, onay için ne eksik, sıradaki adım.
// Ağ ve React yok; lib/business.test.ts denetler. Karar her zaman sunucudadır (0095), burası yalnız gösterir.
import type { AdminSchemas } from '@travel/contract';
import { type ValueContext, valueLines } from './catalog.ts';
import { codeText } from './catalog-codes.ts';

export type BusinessClaim = AdminSchemas['AdminBusinessClaim'];
export type BusinessClaimSummary = AdminSchemas['BusinessClaimSummary'];
export type BusinessMember = AdminSchemas['AdminBusinessMember'];
export type Proof = NonNullable<BusinessClaim['proofs']>[number];
export type ClaimRejectCode = NonNullable<BusinessClaim['rejectCode']>;
export type PhoneResult = NonNullable<BusinessClaim['phoneCheck']>['result'];
export type PhoneSource = NonNullable<BusinessClaim['phoneCheck']>['source'];
type Tone = 'pos' | 'warn' | 'neg' | 'neutral';

export const CLAIM_STATUSES: readonly BusinessClaim['status'][] = ['submitted', 'info_requested', 'approved', 'rejected', 'withdrawn'];
export const CLAIM_TONE: Record<BusinessClaim['status'], Tone> = { submitted: 'warn', info_requested: 'neutral', approved: 'pos', rejected: 'neutral', withdrawn: 'neutral' };
export const REJECT_CODES: readonly ClaimRejectCode[] = ['not_authorized', 'document_mismatch', 'document_unreadable', 'contact_unconfirmed', 'wrong_place', 'duplicate', 'other'];
export const PHONE_RESULTS: readonly PhoneResult[] = ['confirmed', 'denied', 'unreachable'];
export const PHONE_SOURCES: readonly PhoneSource[] = ['official_list', 'published_contact'];
export const PHONE_TONE: Record<PhoneResult, Tone> = { confirmed: 'pos', denied: 'neg', unreachable: 'warn' };
export const MEMBER_STATES = ['active', 'ended'] as const;
export const NOTE_MAX = 500;
export const NOTE_MIN = 5;
export const MESSAGE_MAX = 1000;
export const REVOKE_MIN = 10;

/** Biri belgeden, biri iletişimden: aynı kaynaktan iki kanıt yetmez (BUS-05). */
export const DOCUMENT_PROOFS: readonly Proof[] = ['license_match', 'document_reviewed'];
export const CONTACT_PROOFS: readonly Proof[] = ['email_domain', 'phone_call'];

/** Sistemin gördüğü kanıtlar; görülmeyen kanıt seçilemez. */
export function availableProofs(c: Pick<BusinessClaim, 'signals' | 'phoneCheck'>): Proof[] {
  return [
    ...(c.signals.licenseMatch ? ['license_match' as const] : []),
    ...(c.signals.cleanDocuments > 0 ? ['document_reviewed' as const] : []),
    ...(c.signals.emailDomain ? ['email_domain' as const] : []),
    ...(c.phoneCheck?.result === 'confirmed' ? ['phone_call' as const] : []),
  ];
}

export const enoughProofs = (proofs: readonly Proof[]): boolean => proofs.some((p) => DOCUMENT_PROOFS.includes(p)) && proofs.some((p) => CONTACT_PROOFS.includes(p));

/** Karar bekleyen başvuruda sıradaki adım; `ready`: onaylanabilir. */
export type ClaimStep = 'closed' | 'waiting_applicant' | 'other_person' | 'wait_owner' | 'no_document' | 'no_contact' | 'ready';
export function claimStep(c: Pick<BusinessClaim, 'status' | 'canDecide' | 'decidableAt' | 'signals' | 'phoneCheck'>, now: number): ClaimStep {
  if (c.status === 'info_requested') return 'waiting_applicant';
  if (c.status !== 'submitted') return 'closed';
  if (!c.canDecide) return 'other_person';
  const proofs = availableProofs(c);
  if (!proofs.some((p) => DOCUMENT_PROOFS.includes(p))) return 'no_document';
  if (!proofs.some((p) => CONTACT_PROOFS.includes(p))) return 'no_contact';
  return c.decidableAt !== null && Date.parse(c.decidableAt) > now ? 'wait_owner' : 'ready';
}

export const claimPlaceName = (c: Pick<BusinessClaim, 'placeName' | 'proposed'>): string => c.placeName ?? c.proposed?.name ?? '';

/** Listede olmayan tesis: önce katalogda açılır, onaylarken başvuruya bağlanır. */
export const needsPlace = (c: Pick<BusinessClaim, 'placeId'>): boolean => c.placeId === null;

// ---- Öneriler (docs/58 §5) ----
export type BusinessChange = AdminSchemas['AdminBusinessChange'];
export type BusinessChangeSummary = AdminSchemas['BusinessChangeSummary'];
export type ChangeField = BusinessChangeSummary['fieldNames'][number];
export type ChangeRejectCode = NonNullable<BusinessChange['rejectCode']>;

export const CHANGE_STATUSES: readonly BusinessChange['status'][] = ['pending', 'accepted', 'rejected'];
export const CHANGE_TONE: Record<BusinessChange['status'], Tone> = { pending: 'warn', accepted: 'pos', rejected: 'neutral' };
export const CHANGE_KINDS: readonly BusinessChange['kind'][] = ['info', 'photo', 'document'];
/** Ekrandaki sıra. */
export const CHANGE_FIELDS: readonly ChangeField[] = ['name', 'description', 'addressText', 'location', 'capacityTotal', 'tags', 'petPolicy', 'seasons', 'contacts'];
/** Nedenler türe göre: fotoğrafa belge nedeni, belgeye fotoğraf nedeni önerilmez. */
export const CHANGE_REJECTS: Record<BusinessChange['kind'], readonly ChangeRejectCode[]> = {
  info: ['unconfirmed', 'content_rules', 'wrong_place', 'duplicate', 'other'],
  photo: ['low_quality', 'people_visible', 'rights_unclear', 'wrong_place', 'content_rules', 'duplicate', 'other'],
  document: ['document_unreadable', 'document_mismatch', 'document_expired', 'wrong_place', 'duplicate', 'other'],
};

const flat = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? '';

export interface ChangeRow { field: ChangeField; current: string[]; proposed: string[]; /** Öneri anındaki değer; yalnız taslak bu arada değiştiyse. */ then: string[] | null }

/** Önerilen alanlar: bugünkü ve önerilen değer. Karara bağlanan öneride bugünkü değerin yerini o zamanki alır. */
export function changeRows(c: ValueContext, change: Pick<BusinessChange, 'status' | 'fields' | 'before' | 'current'>, everyYear: string): ChangeRow[] {
  const { fields, before } = change;
  const current = change.status === 'pending' ? change.current : before;
  if (fields === null) return [];
  return CHANGE_FIELDS.filter((f) => f in fields).map((field) => ({
    field, current: changeLines(c, field, current?.[field], everyYear), proposed: changeLines(c, field, fields[field], everyYear),
    then: flat(before?.[field] ?? null) === flat(current?.[field] ?? null) ? null : changeLines(c, field, before?.[field], everyYear),
  }));
}

function changeLines(c: ValueContext, field: ChangeField, value: unknown, everyYear: string): string[] {
  if (field === 'seasons' && Array.isArray(value)) {
    return (value as { from: string; to: string; recurring: boolean; state: string }[]).map((s) => `${c.day(s.from)} – ${c.day(s.to)}: ${codeText(c.codes.seasonState, s.state)}${s.recurring ? `, ${everyYear}` : ''}`);
  }
  if (field === 'contacts' && Array.isArray(value)) return (value as { type: string; value: string }[]).map((x) => `${codeText(c.codes.channel, x.type)}: ${x.value}`);
  return valueLines(c, field, value);
}

export type ChangeStep = 'info' | 'photo' | 'document' | 'accepted' | 'acceptedDocument' | 'live' | 'rejected';
export const changeStep = (c: Pick<BusinessChange, 'kind' | 'status' | 'live'>): ChangeStep =>
  c.status === 'pending' ? c.kind : c.status === 'rejected' ? 'rejected' : c.kind === 'document' ? 'acceptedDocument' : c.live ? 'live' : 'accepted';
