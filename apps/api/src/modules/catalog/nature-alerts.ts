// Doğa uyarısı satırı → istemci şeması (WX-02; 43-openapi NatureAlert). Saf eşleme; veritabanı ve HTTP bilmez.
import type { Schemas } from '@travel/contract';
import type { Selectable } from 'kysely';
import type { Database } from '../../platform/database.js';

export type NatureAlert = Schemas['NatureAlert'];

/** Sözleşmedeki liste sınırı (`maxItems`). */
export const MAX_NATURE_ALERTS = 20;

const ORDER: Record<NatureAlert['severity'], number> = { critical: 0, warning: 1, info: 2 };

export function toNatureAlert(r: Omit<Selectable<Database['catalog.v_place_nature_alert']>, 'place_id'>): NatureAlert {
  return {
    id: r.id,
    kind: r.kind,
    severity: r.severity,
    title: r.title,
    detail: r.detail,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
    source: r.source,
    sourceUrl: r.source_url,
    magnitude: r.magnitude === null ? null : Number(r.magnitude),
    occurredAt: r.occurred_at?.toISOString() ?? null,
  };
}

/** Önem, sonra başlangıç; eşitlikte kimlik. Sınırı aşan en önemsizler düşer. */
export function sortNatureAlerts(list: readonly NatureAlert[]): NatureAlert[] {
  return [...list]
    .sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.startsOn.localeCompare(b.startsOn) || a.id.localeCompare(b.id))
    .slice(0, MAX_NATURE_ALERTS);
}
