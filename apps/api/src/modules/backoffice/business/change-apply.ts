// Kabul edilen işletme önerisinin taslağa işlenmesi (G-107; ADM-01 AC2, ADM-02). Saf fonksiyonlar.
// - Alanın kaynağı işletmenin yazılı bildirimi (`owner_document`), tarihi önerinin tarihidir.
// - İletişim kanalı listesi değişince aynı kanal doğrulanmış kalır, yeni kanal doğrulanmamış girer (yayın eksiği olarak görünür).
// - Yalnız tesisin kendi sezonu değişir; birim ve aktivite sezonları yerinde kalır.
import { uuidv7 } from '../../../platform/uuidv7.js';
import { type ChannelType, type DraftSeason, type FieldSource, type PlaceDocument, reconcileSources } from '../catalog/place-document.js';

export const CHANGE_FIELDS = ['name', 'description', 'addressText', 'location', 'tags', 'petPolicy', 'capacityTotal', 'seasons', 'contacts'] as const;
export type ChangeField = (typeof CHANGE_FIELDS)[number];

const SOURCE_NOTE = 'Firma panelinden öneri';

export function applyInfo(doc: PlaceDocument, placeId: string, fields: Record<string, unknown>, accepted: readonly ChangeField[], proposedAt: string): PlaceDocument {
  const next: PlaceDocument = { ...doc };
  const given: Record<string, FieldSource> = {};
  // Alan adı istekten değil, sabit listeden okunur (INP-01).
  for (const field of CHANGE_FIELDS.filter((f) => accepted.includes(f))) {
    if (field === 'seasons') next.seasons = seasons(doc, placeId, fields.seasons as Season[], proposedAt);
    else if (field === 'contacts') next.contactChannels = contacts(doc, fields.contacts as { type: ChannelType; value: string }[]);
    else {
      Object.assign(next, { [field]: fields[field] });
      given[`/${field}`] = { source: 'owner_document', observedAt: proposedAt, note: SOURCE_NOTE };
    }
  }
  next.sources = reconcileSources(doc, next, given);
  return next;
}

type Season = Pick<DraftSeason, 'from' | 'to' | 'recurring' | 'state'>;

function seasons(doc: PlaceDocument, placeId: string, wanted: Season[], observedAt: string): DraftSeason[] {
  const own = doc.seasons.filter((s) => s.subjectType === 'place');
  const same = (a: Season, b: Season): boolean => a.from === b.from && a.to === b.to && a.recurring === b.recurring && a.state === b.state;
  return [
    ...doc.seasons.filter((s) => s.subjectType !== 'place'),
    ...wanted.map((w): DraftSeason => {
      const kept = own.find((s) => same(s, w));
      return kept ?? { id: uuidv7(), subjectType: 'place', subjectId: placeId, ...w, source: 'partner', observedAt, version: 1 };
    }),
  ];
}

function contacts(doc: PlaceDocument, wanted: { type: ChannelType; value: string }[]): PlaceDocument['contactChannels'] {
  const kept = doc.contactChannels.filter((c) => wanted.some((w) => w.type === c.type && w.value === c.value));
  const added = wanted.filter((w) => !kept.some((c) => c.type === w.type && c.value === w.value));
  return [...kept, ...added.map((w) => ({ id: uuidv7(), type: w.type, value: w.value, verifiedAt: null, version: 1 }))];
}
