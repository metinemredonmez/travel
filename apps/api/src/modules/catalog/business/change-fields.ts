// İşletmenin bilgi önerisinin temizliği (G-107; INP-01, PRS-01, EXT-01). Saf: panelin taslak düzenlemesiyle aynı alan kuralları
// (`platform/place-fields`). Biçim `catalog.business_info` ile birebir aynıdır; aynı kalan alanı veritabanı eler.
import type { Schemas } from '@travel/contract';
import { channelValue, isoDate, petPolicy, plainText, sortedTags } from '../../../platform/place-fields.js';
import type { FieldError } from '../../../platform/problem.js';

type Fields = Schemas['BusinessInfoFields'];

/** Veritabanı listeleri "C" sırasıyla döner; karşılaştırma için aynı sıra. */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function normalizeInfo(raw: Fields, errors: FieldError[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (raw.name !== undefined) out.name = plainText(raw.name, '/fields/name', 'Ad', 2, 120, false, errors);
  if (raw.description !== undefined) out.description = plainText(raw.description, '/fields/description', 'Açıklama', 0, 4000, true, errors);
  if (raw.addressText !== undefined) out.addressText = plainText(raw.addressText, '/fields/addressText', 'Adres', 0, 200, false, errors);
  if (raw.location !== undefined) out.location = { lat: raw.location.lat, lon: raw.location.lon };
  if (raw.tags !== undefined) out.tags = sortedTags(raw.tags);
  if (raw.petPolicy !== undefined) {
    const found: FieldError[] = [];
    out.petPolicy = petPolicy(raw.petPolicy, found);
    errors.push(...found.map((e) => ({ ...e, pointer: `/fields${e.pointer}` })));
  }
  if (raw.capacityTotal !== undefined) out.capacityTotal = raw.capacityTotal;
  if (raw.seasons !== undefined) out.seasons = seasons(raw.seasons, errors);
  if (raw.contacts !== undefined) out.contacts = contacts(raw.contacts, errors);
  return out;
}

function seasons(raw: NonNullable<Fields['seasons']>, errors: FieldError[]): unknown[] {
  const seen = new Set<string>();
  const list = raw.map((s, i) => {
    const at = `/fields/seasons/${i}`;
    const from = isoDate(s.from, `${at}/from`, errors);
    const to = isoDate(s.to, `${at}/to`, errors);
    // Her yıl tekrarlanan sezon yıl sonunu aşabilir (1 Aralık – 1 Mart).
    if (!s.recurring && to < from) errors.push({ pointer: `${at}/to`, code: 'invariant', detail: 'Bitiş, başlangıçtan önce olamaz.' });
    const key = [from, to, s.state, String(s.recurring)].join('|');
    if (seen.has(key)) errors.push({ pointer: at, code: 'duplicate', detail: 'Bu dönem listede zaten var.' });
    seen.add(key);
    return { key, value: { from, to, recurring: s.recurring, state: s.state } };
  });
  return list.sort((a, b) => byText(a.key, b.key)).map((x) => x.value);
}

function contacts(raw: NonNullable<Fields['contacts']>, errors: FieldError[]): unknown[] {
  const seen = new Set<string>();
  const list = raw.map((c, i) => {
    const at = `/fields/contacts/${i}`;
    const value = channelValue(c.type, c.value, `${at}/value`, errors);
    const key = `${c.type}|${value}`;
    if (seen.has(key)) errors.push({ pointer: at, code: 'duplicate', detail: 'Bu iletişim bilgisi listede zaten var.' });
    seen.add(key);
    return { type: c.type, value };
  });
  return list.sort((a, b) => byText(a.type, b.type) || byText(a.value, b.value));
}
