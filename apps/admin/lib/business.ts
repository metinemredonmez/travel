// A-26 İşletmeler ekranının (G-107; docs/58) saf kuralları: hangi kanıt seçilebilir, onay için ne eksik, sıradaki adım.
// Ağ ve React yok; lib/business.test.ts denetler. Karar her zaman sunucudadır (0095), burası yalnız gösterir.
import type { AdminSchemas } from '@travel/contract';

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
