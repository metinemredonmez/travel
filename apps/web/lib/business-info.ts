// İşletmenin tesis bilgisi (G-107; docs/58 §5): alan adları, değerlerin okunur hâli, formdan öneri. Saf fonksiyonlar.
// Neyin kabul edildiğine sunucu ve yönetim karar verir; burada yalnız form ve gösterim vardır (INP-01).
import type { Schemas } from '@travel/contract';
import { documentReject, DOCUMENT_TYPES } from './business.ts';
import { formatDay, petSummary } from './places.ts';

export type PlaceDetail = Schemas['BusinessPlaceDetail'];
export type Change = Schemas['BusinessChange'];
export type Info = Schemas['BusinessInfo'];
export type Fields = Schemas['BusinessInfoFields'];
export type Field = keyof Fields;
export type Season = Schemas['BusinessSeason'];
export type Contact = Schemas['BusinessContact'];

export const FIELD_LABELS: Record<Field, string> = {
  name: 'Ad', description: 'Açıklama', addressText: 'Adres', location: 'Konum', capacityTotal: 'Kapasite', tags: 'Özellikler', petPolicy: 'Evcil hayvan',
  seasons: 'Açık olduğu dönemler', contacts: 'İletişim',
};
export const FIELDS = Object.keys(FIELD_LABELS) as Field[];
export const CONTACT_LABELS: Record<Contact['type'], string> = { phone: 'Telefon', whatsapp: 'WhatsApp', website: 'İnternet sitesi', instagram: 'Instagram', email: 'E-posta' };
export const CONTACT_HINTS: Record<Contact['type'], string> = { phone: '0264 000 00 00', whatsapp: '0555 000 00 00', website: 'https://…', instagram: 'hesap adı', email: 'bilgi@…' };
export const FEE_LABELS: Record<NonNullable<Schemas['BusinessPetPolicy']['feeBasis']>, string> = { per_pet_night: 'Hayvan başına, gecelik', per_pet_stay: 'Hayvan başına, konaklama boyunca', per_stay: 'Konaklama başına' };
export const LICENSE_STATES: Record<NonNullable<PlaceDetail['license']>['state'], string> = {
  unverified: 'Doğrulanıyor', verified: 'Doğrulandı', expired: 'Süresi doldu', invalid: 'Geçersiz',
};
export const CHANGE_REJECTS: Record<NonNullable<Change['rejectCode']>, string> = {
  unconfirmed: 'Bilgiyi başka bir kaynaktan doğrulayamadık.', content_rules: 'İçerik kurallarına uymuyor.', low_quality: 'Fotoğraf yeterince net değil.',
  wrong_place: 'Bu tesise ait görünmüyor.', rights_unclear: 'Fotoğrafın kullanım hakkı belirsiz.', people_visible: 'Fotoğrafta tanınabilir kişiler var.',
  document_unreadable: 'Belge okunmuyor.', document_mismatch: 'Belgedeki bilgi tesisle uyuşmuyor.', document_expired: 'Belgenin süresi dolmuş.',
  duplicate: 'Aynısı zaten var.', other: 'Bu hâliyle kabul edemedik.',
};

/** Alan sırası sonucu değiştirmesin diye anahtarlar sıralanır. */
const flat = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(flat) : typeof v === 'object' && v !== null ? Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, flat(x)]) : v;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(flat(a)) === JSON.stringify(flat(b));
/** Listelerin sırası anlam taşımaz; sunucu da sıralı döner. */
const ordered = (v: unknown): unknown => (Array.isArray(v) ? [...(v as unknown[])].sort((a, b) => (JSON.stringify(flat(a)) < JSON.stringify(flat(b)) ? -1 : 1)) : v);

/** Yalnız değişen alanlar gönderilir. */
export function changedFields(info: Info, next: Info): Fields {
  return Object.fromEntries(FIELDS.filter((f) => !same(ordered(info[f]), ordered(next[f]))).map((f) => [f, next[f]]));
}

/** "40.6905, 30.2700" ya da "40,6905 30,2700" → konum. Türkiye dışı ve okunamayan metin `null`. */
export function parseLocation(text: string): Info['location'] | null {
  const m = /^\s*(\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(\d{1,2}(?:[.,]\d+)?)\s*$/.exec(text);
  if (m === null) return null;
  const [lat, lon] = [m[1], m[2]].map((x) => Number((x as string).replace(',', '.'))) as [number, number];
  return lat >= 35.5 && lat <= 42.5 && lon >= 25.5 && lon <= 45 ? { lat, lon } : null;
}
export const locationText = (l: Info['location']): string => `${l.lat}, ${l.lon}`;

const yearLess = (day: string): string => formatDay(day).replace(/ \d{4}$/, '');
export function seasonText(s: Season): string {
  const state = s.state === 'open' ? 'açık' : 'kapalı';
  if (s.recurring && s.from.slice(5) === '01-01' && s.to.slice(5) === '12-31') return `Bütün yıl ${state}`;
  return s.recurring ? `Her yıl ${yearLess(s.from)} – ${yearLess(s.to)}: ${state}` : `${formatDay(s.from)} – ${formatDay(s.to)}: ${state}`;
}

/** Alanın okunur hâli, satır satır. Tanınmayan ya da boş değer "Yazılmamış" görünür. */
export function fieldLines(field: Field, value: unknown, tags: Readonly<Record<string, string>>): string[] {
  const none = ['Yazılmamış'];
  if (value === null || value === undefined || value === '') return none;
  switch (field) {
    case 'location': return [locationText(value as Info['location'])];
    case 'capacityTotal': return [`${value as number} kişi`];
    case 'tags': return (value as string[]).length === 0 ? none : [(value as string[]).map((t) => tags[t] ?? t).join(', ')];
    case 'petPolicy': {
      const p = value as Schemas['BusinessPetPolicy'];
      return [petSummary(p), ...(p.notes ? [p.notes] : [])];
    }
    case 'seasons': return (value as Season[]).length === 0 ? none : (value as Season[]).map(seasonText);
    case 'contacts': return (value as Contact[]).length === 0 ? none : (value as Contact[]).map((c) => `${CONTACT_LABELS[c.type]}: ${c.value}`);
    default: return [value as string];
  }
}

/** Önerinin kısa adı: listede ne olduğu bir bakışta anlaşılsın. */
export function changeTitle(c: Pick<Change, 'kind' | 'fields' | 'alt' | 'docType'>): string {
  if (c.kind === 'photo') return c.alt ?? 'Fotoğraf';
  if (c.kind === 'document') return c.docType === null ? 'Belge' : DOCUMENT_TYPES[c.docType];
  return FIELDS.filter((f) => c.fields !== null && f in c.fields).map((f) => FIELD_LABELS[f]).join(', ');
}

/** Önerinin durumu: etiket ve gerekiyorsa ne olduğu. */
export function changeState(c: Pick<Change, 'kind' | 'status' | 'live' | 'file' | 'rejectCode'>): { label: string; note: string | null; bad: boolean } {
  if (c.status === 'withdrawn') return { label: 'Geri çekildi', note: null, bad: false };
  if (c.status === 'rejected') return { label: 'Kabul edilmedi', note: CHANGE_REJECTS[c.rejectCode ?? 'other'], bad: true };
  if (c.status === 'accepted') {
    if (c.kind === 'document') return { label: 'Kabul edildi', note: null, bad: false };
    return c.live ? { label: 'Yayında', note: null, bad: false } : { label: 'Kabul edildi', note: 'Son denetimden sonra yayına girer.', bad: false };
  }
  if (c.file?.state === 'rejected') return { label: 'Dosya kullanılamadı', note: documentReject(c.file), bad: true };
  if (c.file?.state === 'uploading' || c.file?.state === 'pending') return { label: 'Kontrol ediliyor', note: null, bad: false };
  return { label: 'İnceleniyor', note: null, bad: false };
}

export const waitingFile = (c: Pick<Change, 'status' | 'file'>): boolean => c.status === 'pending' && (c.file?.state === 'uploading' || c.file?.state === 'pending');

export interface Todo { text: string; href: string; label: string }
/** Sayfayı ziyaretçi için tamamlayan eksikler, önem sırasıyla. `href` tesis sayfasına görelidir. */
export function placeTodos(p: Pick<PlaceDetail, 'info' | 'photos' | 'license' | 'pending' | 'openInfo' | 'status'>, now: number): Todo[] {
  const out: Todo[] = [];
  const l = p.license;
  if (p.pending.document === 0) {
    if (l === null || l.state === 'invalid') out.push({ text: 'Geçerli bir işletme belgesi kayıtlı değil.', href: '/belgeler', label: 'Belge gönder' });
    else if (l.state === 'expired') out.push({ text: 'İşletme belgesinin süresi doldu.', href: '/belgeler', label: 'Yenisini gönder' });
    else if (l.expiresAt !== null && Date.parse(l.expiresAt) - now < 30 * 86_400_000) out.push({ text: 'İşletme belgesinin süresi bir ay içinde doluyor.', href: '/belgeler', label: 'Yenisini gönder' });
  }
  if (p.openInfo === null) {
    const missing = ([['contacts', 'iletişim'], ['description', 'açıklama'], ['seasons', 'açık olduğu dönem'], ['capacityTotal', 'kapasite']] as const)
      .filter(([f]) => { const v = p.info[f]; return v === null || (Array.isArray(v) && v.length === 0); });
    if (missing.length > 0) out.push({ text: `Eksik bilgi var: ${missing.map(([, t]) => t).join(', ')}.`, href: '/bilgiler', label: 'Tamamla' });
  }
  if (p.photos.length + p.pending.photo < 5) out.push({ text: p.photos.length === 0 && p.pending.photo === 0 ? 'Tesisin hiç fotoğrafı yok.' : 'Beş fotoğraf, tesisi karar vermeye yetecek kadar gösterir.', href: '/fotograflar', label: 'Fotoğraf ekle' });
  return out;
}
