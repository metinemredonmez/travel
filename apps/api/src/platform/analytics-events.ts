// Yalnız veri: istemci analitiğini (platform/analytics.ts) yüklemeden okunur; api-admin raporu da bu listeyi kullanır (ADM-10).

/** PRD §13 olay sözlüğü. Veritabanındaki `platform.analytics_name_ok` ile aynı küme (birim test karşılaştırır). */
export const ANALYTICS_EVENTS = [
  'radar_search_submitted',
  'plan_viewed',
  'plan_reason_expanded',
  'trip_created',
  'invite_link_created',
  'invite_opened',
  'trip_joined',
  'rsvp_set',
  'vote_cast',
  'trip_decided',
  'trip_reopened',
  'itinerary_item_added',
  'expense_added',
  'expense_edited',
  'transfer_marked_sent',
  'transfer_confirmed',
  'transfer_disputed',
  'trip_archived',
  'guest_upgraded',
  'cost_estimate_viewed',
  'outbound_clicked',
  'report_submitted',
  'ai_parse_used',
  'ai_parse_corrected',
] as const;
export type AnalyticsEvent = (typeof ANALYTICS_EVENTS)[number];
