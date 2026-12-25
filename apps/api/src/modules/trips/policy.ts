// Grup planı yetki politikası (GRP-C; PRD §6.2–6.3; 43-api §5 karar sırası; AZ-01, BUS-01).
// - Kaba kapı (rol ve durum) spec'teki `x-trip-roles` / `x-trip-states` değerlerinden üretilir
//   (@travel/contract/operations); uçlarda elle tekrar yazılmaz. Sıra: rol (403) → durum (409 invalid-state).
// - İnce kurallar (durum geçişinde rol, nesne koşulu) bu dosyadaki tablolardadır.
// - PRD §6.2 matrisi aşağıda kod olarak da durur; birim testi tabloyu PRD'deki tabloyla ve her plan ucunun spec
//   rolleriyle karşılaştırır (NFR-16). Biri değişirse test düşer.
// - Eşleşmeyen ya da eksik bağlam reddedilir: tanımsız rol, tanımsız durum ve kapısı olmayan uç geçemez.
import { clientOperations, type OperationMeta } from '@travel/contract/operations';
import type { TripRole, TripStatus } from '../../platform/database.js';

export const TRIP_ROLES: readonly TripRole[] = ['organizer', 'co_organizer', 'member', 'guest'];
export const TRIP_STATUSES: readonly TripStatus[] = ['draft', 'planning', 'decided', 'completed', 'archived', 'cancelled'];
/** Kullanıcı başına sınırda sayılan durumlar (GRP-01 AC3). */
export const ACTIVE_STATUSES: readonly TripStatus[] = ['draft', 'planning', 'decided'];
export const ACTIVE_TRIP_LIMIT = 20;

const ALL = TRIP_ROLES;
const ORGANIZERS: readonly TripRole[] = ['organizer', 'co_organizer'];
const OWNER: readonly TripRole[] = ['organizer'];

/**
 * PRD §6.2 işlem → izinli roller. "Koşullu" roller nesne koşuluyla (ör. ayar açıksa, kendi kaydıysa) izinlidir;
 * kaba kapıdan geçer, ince kural uçta uygulanır.
 */
export const PRD_ROLE_MATRIX = {
  'trip.view': { allowed: ALL, conditional: [] },
  'trip.edit': { allowed: ORGANIZERS, conditional: [] },
  'invite.manage': { allowed: ORGANIZERS, conditional: [] },
  // Ortak organizatör organizatörü çıkaramaz (nesne koşulu).
  'member.remove': { allowed: ORGANIZERS, conditional: [] },
  'role.manage': { allowed: OWNER, conditional: [] },
  'ownership.transfer': { allowed: OWNER, conditional: [] },
  'self.rsvp_constraints': { allowed: ALL, conditional: [] },
  'poll.option.add': { allowed: ORGANIZERS, conditional: ['member', 'guest'] },
  'poll.vote': { allowed: ALL, conditional: [] },
  'poll.close_decision': { allowed: ORGANIZERS, conditional: [] },
  'itinerary.edit': { allowed: ALL, conditional: [] },
  'itinerary.delete_others': { allowed: ORGANIZERS, conditional: [] },
  'expense.add': { allowed: ALL, conditional: [] },
  'expense.edit_own': { allowed: ALL, conditional: [] },
  'expense.edit_others': { allowed: ORGANIZERS, conditional: [] },
  'payout.share': { allowed: ['organizer', 'co_organizer', 'member'], conditional: [] },
  'trip.delete': { allowed: OWNER, conditional: [] },
} as const satisfies Record<string, { allowed: readonly TripRole[]; conditional: readonly TripRole[] }>;
export type TripAction = keyof typeof PRD_ROLE_MATRIX;

/** PRD §6.2 tablosunun satır başlığı → eylem (birim testi PRD'yi bu eşlemeyle okur). */
export const PRD_ROW_LABELS: Record<string, TripAction> = {
  'Planı görüntüleme': 'trip.view',
  'Plan adı, açıklama, tarih aralığı düzenleme': 'trip.edit',
  'Davet linki üretme, iptal, yenileme': 'invite.manage',
  'Üye çıkarma': 'member.remove',
  'Rol verme / alma': 'role.manage',
  'Sahipliği devretme': 'ownership.transfer',
  'RSVP ve kendi kısıtlarını girme': 'self.rsvp_constraints',
  'Oylama seçeneği ekleme': 'poll.option.add',
  'Oy verme': 'poll.vote',
  'Oylamayı kapatma, kararı kilitleme, kilidi açma': 'poll.close_decision',
  'Program öğesi ekleme/düzenleme': 'itinerary.edit',
  'Başkasının program öğesini silme': 'itinerary.delete_others',
  'Harcama ekleme': 'expense.add',
  'Kendi harcamasını düzenleme/silme': 'expense.edit_own',
  'Başkasının harcamasını düzenleme/silme': 'expense.edit_others',
  'IBAN paylaşma': 'payout.share',
  'Planı silme': 'trip.delete',
};

/**
 * Plan kapsamlı her ucun PRD karşılığı. Spec'teki `x-trip-roles`, buradaki eylemlerin (izinli + koşullu)
 * birleşimine eşit olmalıdır. Matriste satırı olmayan kendi-kaydı işlemleri (`self`) bütün rollere açıktır;
 * nesne koşulu (yalnız kendi kaydı) uçta uygulanır.
 */
export const OPERATION_ACTIONS: Record<string, readonly (TripAction | 'self')[]> = {
  getTrip: ['trip.view'],
  updateTrip: ['trip.edit'],
  deleteTrip: ['trip.delete'],
  // Geçişlerin rolü aşağıdaki TRIP_TRANSITIONS tablosundan; birleşimi organizatörler.
  transitionTrip: ['poll.close_decision'],
  listInvites: ['invite.manage'],
  createInvite: ['invite.manage'],
  revokeInvite: ['invite.manage'],
  listMembers: ['trip.view'],
  // Kendi profili herkes; rol değişikliği yalnız organizatör (nesne koşulu).
  updateMember: ['self', 'role.manage'],
  // Planden ayrılma herkes; başkasını çıkarma organizatörler.
  removeMember: ['self', 'member.remove'],
  putMyRsvp: ['self.rsvp_constraints'],
  putMyConstraints: ['self.rsvp_constraints'],
  createDeviceLinkCode: ['self'],
  // Organizatörler önerir; misafir e-posta doğrulamasıyla kendisi başlatabilir (PRD §6.5).
  proposeMemberMerge: ['self', 'member.remove'],
  acceptMemberMerge: ['self'],
  runGroupRadar: ['trip.view'],
  listPolls: ['trip.view'],
  // Karar özeti (AI-04): oylamaları görebilen herkes.
  summarizeTripDecisions: ['trip.view'],
  // AI işlem kaydı (BE-A G-02): kaydı her katılımcı görür; gruba yayımlama ve geri alma plan düzenleme yetkisiyle.
  listTripAiActions: ['trip.view'],
  approveTripAiAction: ['trip.edit'],
  undoTripAiAction: ['trip.edit'],
  createPoll: ['poll.close_decision'],
  updatePoll: ['poll.close_decision'],
  addPollOption: ['poll.option.add'],
  putMyVotes: ['poll.vote'],
  lockDecision: ['poll.close_decision'],
  listDecisions: ['trip.view'],
  // Rezervasyonun durumu ve son günleri (G-12): organizatörler ya da planın rezervasyon sorumlusu; koşul serviste ve satır
  // politikasında.
  putTripBooking: ['self'],
  parseBookingText: ['self'],
  // B planı (GRP-15): kararı yeniden açmak ve oylama başlatmak aynı yetki.
  getBackupPlan: ['poll.close_decision'],
  openBackupPoll: ['poll.close_decision'],
  getCostEstimate: ['trip.view'],
  putCostAllocation: ['trip.edit'],
  createCostManualItem: ['trip.edit'],
  updateCostManualItem: ['trip.edit'],
  deleteCostManualItem: ['trip.edit'],
  listItineraryItems: ['trip.view'],
  createItineraryItem: ['itinerary.edit'],
  updateItineraryItem: ['itinerary.edit'],
  deleteItineraryItem: ['itinerary.edit', 'itinerary.delete_others'],
  listChecklistItems: ['trip.view'],
  createChecklistItem: ['itinerary.edit'],
  updateChecklistItem: ['itinerary.edit'],
  deleteChecklistItem: ['itinerary.edit', 'itinerary.delete_others'],
  getTripCalendar: ['trip.view'],
  listExpenses: ['trip.view'],
  createExpense: ['expense.add'],
  updateExpense: ['expense.edit_own', 'expense.edit_others'],
  deleteExpense: ['expense.edit_own', 'expense.edit_others'],
  getSettlement: ['trip.view'],
  createTransfer: ['self'],
  confirmTransfer: ['self'],
  disputeTransfer: ['self'],
  cancelTransfer: ['self'],
  remarkTransferSent: ['self'],
  // Alacaklının ödeme bilgisini borçlu görür (misafir de borçlu olabilir); paylaşma ayrı uç (`/v1/me`).
  getMemberPayoutInfo: ['self'],
  // Defter dışa aktarımı (LED-05 "yalnız organizatör"): herkesin harcamasını kapsar; harcamaları yönetebilen
  // organizatör ve ortak organizatör.
  createLedgerExport: ['expense.edit_others'],
  // Borç bağlantısı (LED-07): kim için açılabileceği ve hangilerinin görüneceği serviste ve satır politikasında.
  listSettlementLinks: ['self'],
  createSettlementLink: ['self'],
  revokeSettlementLink: ['self'],
};

/** Eylemin (izinli + koşullu) rolleri. */
export function actionRoles(action: TripAction | 'self'): readonly TripRole[] {
  if (action === 'self') return ALL;
  const row = PRD_ROLE_MATRIX[action];
  return TRIP_ROLES.filter(
    (r) => (row.allowed as readonly TripRole[]).includes(r) || (row.conditional as readonly TripRole[]).includes(r),
  );
}

export type GateResult = { ok: true } | { ok: false; reason: 'forbidden' | 'invalid-state' };

const BY_OPERATION_ID = new Map<string, OperationMeta>(
  Object.values(clientOperations as Record<string, OperationMeta>)
    .filter((op) => op.operationId !== undefined)
    .map((op) => [op.operationId as string, op]),
);

/** Spec'teki kapı; uç plan kapsamlı değilse (kapısı yoksa) çağrı programlama hatasıdır. */
export function tripGate(operationId: string): { roles: readonly TripRole[]; states: readonly TripStatus[] } {
  const op = BY_OPERATION_ID.get(operationId);
  if (!op?.tripRoles || !op.tripStates) throw new Error(`${operationId}: plan kapısı (x-trip-roles/x-trip-states) yok`);
  return { roles: op.tripRoles, states: op.tripStates };
}

/** Kaba kapı: önce rol (403), sonra durum (409). Tanımsız değer reddedilir. */
export function checkGate(operationId: string, role: string, status: string): GateResult {
  const gate = tripGate(operationId);
  if (!(gate.roles as readonly string[]).includes(role)) return { ok: false, reason: 'forbidden' };
  if (!(gate.states as readonly string[]).includes(status)) return { ok: false, reason: 'invalid-state' };
  return { ok: true };
}

/**
 * PRD §6.3 durum makinesi. `actor: system` geçişleri yalnız worker'ın işidir; kullanıcı ucu onları yapamaz.
 * `planning → decided` karar kilitleme ucundadır (GRP-08), durum ucunda değil. Veritabanı tetikleyicisi aynı
 * çiftleri ikinci bariyer olarak denetler (0014 trip_status_guard).
 */
export interface TripTransitionRule {
  from: TripStatus;
  to: TripStatus;
  roles: readonly TripRole[];
  actor: 'member' | 'system';
  via: 'status' | 'decision' | 'system';
  reasonRequired: boolean;
}

export const TRIP_TRANSITIONS: readonly TripTransitionRule[] = [
  { from: 'draft', to: 'planning', roles: OWNER, actor: 'member', via: 'status', reasonRequired: false },
  { from: 'planning', to: 'decided', roles: ORGANIZERS, actor: 'member', via: 'decision', reasonRequired: false },
  { from: 'decided', to: 'planning', roles: ORGANIZERS, actor: 'member', via: 'status', reasonRequired: true },
  { from: 'decided', to: 'completed', roles: [], actor: 'system', via: 'system', reasonRequired: false },
  { from: 'completed', to: 'archived', roles: OWNER, actor: 'member', via: 'status', reasonRequired: false },
  { from: 'draft', to: 'cancelled', roles: OWNER, actor: 'member', via: 'status', reasonRequired: false },
  { from: 'planning', to: 'cancelled', roles: OWNER, actor: 'member', via: 'status', reasonRequired: false },
  { from: 'decided', to: 'cancelled', roles: OWNER, actor: 'member', via: 'status', reasonRequired: false },
];

export type TransitionResult =
  | { ok: true; rule: TripTransitionRule }
  | { ok: false; reason: 'forbidden' | 'invalid-state' | 'reason-required' };

/**
 * Durum ucundaki geçiş (BUS-01): mevcut durum + hedef + rol. Hiçbir rolün bu uçtan yapamadığı çift
 * `invalid-state`; çift var ama rol yetmiyorsa `forbidden` (karar sırası: rol, durumdan önce).
 */
export function findTransition(
  role: TripRole,
  from: TripStatus,
  to: TripStatus,
): { ok: true; rule: TripTransitionRule } | { ok: false; reason: 'forbidden' | 'invalid-state' } {
  const rule = TRIP_TRANSITIONS.find((t) => t.from === from && t.to === to && t.via === 'status');
  if (!rule) return { ok: false, reason: 'invalid-state' };
  if (!rule.roles.includes(role)) return { ok: false, reason: 'forbidden' };
  return { ok: true, rule };
}

/** Geçiş kararı ve gerekçe kuralı birlikte (`decided → planning` gerekçesiz olamaz, PRD §6.3). */
export function decideTransition(role: TripRole, from: TripStatus, to: TripStatus, reason: string | null): TransitionResult {
  const found = findTransition(role, from, to);
  if (!found.ok) return found;
  if (found.rule.reasonRequired && (reason === null || reason.length === 0)) return { ok: false, reason: 'reason-required' };
  return found;
}
