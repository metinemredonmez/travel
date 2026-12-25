// Bildirimlerin saf kuralları (NOT-01, U-25): bildirim hangi sayfayı açar, rozet ne yazar. Metin sunucuda yazılır.
import type { Schemas } from '@travel/contract';

export type Notice = Schemas['Notification'];

/** Planın hangi bölümü; `null` planın açılamayacağı ya da bağlantısı olmayan bildirim. */
const SECTION: Record<Notice['type'], string | null> = {
  member_joined: '/uyeler',
  member_merge_requested: '/uyeler',
  member_removed: null,
  poll_opened: '/oylama',
  poll_closing_soon: '/oylama',
  poll_closed: '/oylama',
  decision_locked: '/karar',
  decision_reopened: '/oylama',
  booking_deadline: '/karar',
  place_unpublished: '/karar',
  place_relisted: '/karar',
  rsvp_confirmation_requested: '',
  weather_alert: '',
  nature_alert: '',
  trip_reminder: '',
  expense_added: '/masraflar',
  expense_updated: '/masraflar',
  expense_deleted: '/masraflar',
  transfer_marked_sent: '/hesaplasma',
  transfer_confirmed: '/hesaplasma',
  transfer_disputed: '/hesaplasma',
  transfer_cancelled: '/hesaplasma',
  trip_deleted: null,
  report_reviewed: null,
  business_claim: null,
  business_dispute: null,
  business_access: null,
  business_change: null,
  support_access: null,
};

/** İşletme bildirimi panele, sonuçlanan başvuru kendi sayfasına gider (G-107). */
const BUSINESS: Partial<Record<Notice['type'], (id: string | null) => string>> = {
  business_claim: (id) => (id === null ? '/isletme' : `/isletme/basvuru/${encodeURIComponent(id)}`),
  business_dispute: () => '/isletme',
  business_access: () => '/isletme',
  business_change: (id) => (id === null ? '/isletme' : `/isletme/${encodeURIComponent(id)}`),
};

export function noticeHref(n: Pick<Notice, 'type' | 'tripId' | 'subjectId'>): string | null {
  const business = BUSINESS[n.type];
  if (business !== undefined) return business(n.subjectId ?? null);
  const section = SECTION[n.type] ?? null;
  if (!n.tripId || section === null) return null;
  const query = n.type === 'member_merge_requested' && n.subjectId ? `?birlestir=${encodeURIComponent(n.subjectId)}` : '';
  return `/planlar/${n.tripId}${section}${query}`;
}

export const BADGE_MAX = 9;
export const badgeText = (count: number): string => (count > BADGE_MAX ? `${BADGE_MAX}+` : String(count));
