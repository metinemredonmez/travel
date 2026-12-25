// Katalog ekranlarının (A-02 – A-05, A-07) saf kuralları: rol, sekme, form ↔ istek dönüşümü, kaynak, yayın eksiği ve
// fark satırı. Ağ ve React yok; lib/catalog.test.ts denetler. Karar her zaman sunucudadır, burası yalnız gösterir.
import type { AdminPlace, AdminRole, DiffEntry, FieldSource, FreshnessSummary, FreshnessTask, PlaceBlocker, PlaceCreateInput, PlacePatch } from './api';
import { type CatalogCodes, codeText } from './catalog-codes.ts';
import { formatKurus, parseTl, tlInput } from './money.ts';

export type PlaceCategory = AdminPlace['category'];
export type PlaceStatus = AdminPlace['status'];
export type MediaKind = 'place_photo' | 'license_evidence' | 'official_notice_evidence' | 'rights_document' | 'business_document';
/** Panelden yüklenebilen türler: işletme belgesini yalnız başvuran yükler (G-107). */
export type UploadKind = Exclude<MediaKind, 'business_document'>;

// ---- Rol ----

/**
 * İşlem → rol. Kaynak sözleşmedeki `x-admin-roles`; çalışan pakette sözleşme tablosu olmadığı için küçük kopya burada
 * ve lib/catalog.test.ts ikisini karşılaştırır. Düğme gösterimi içindir, yetkiyi api-admin verir (AZ-01).
 */
export const OPERATION_ROLES = {
  adminCreatePlace: ['ops_editor'],
  adminUpdatePlace: ['ops_editor'],
  adminCreateUnit: ['ops_editor'],
  adminUpdateUnit: ['ops_editor'],
  adminDeleteUnit: ['ops_editor'],
  adminCreateExperience: ['ops_editor'],
  adminUpdateExperience: ['ops_editor'],
  adminDeleteExperience: ['ops_editor'],
  adminCreateSeason: ['ops_editor'],
  adminUpdateSeason: ['ops_editor'],
  adminDeleteSeason: ['ops_editor'],
  adminCreateContactChannel: ['ops_editor'],
  adminUpdateContactChannel: ['ops_editor'],
  adminDeleteContactChannel: ['ops_editor'],
  adminCreatePriceObservation: ['ops_editor', 'ops_verifier'],
  adminRetractPriceObservation: ['ops_editor', 'ops_verifier'],
  adminPutLicense: ['ops_editor'],
  adminVerifyLicense: ['ops_verifier'],
  adminListLicenseVerifications: ['ops_verifier', 'admin'],
  adminSubmitRevision: ['ops_editor'],
  adminListRevisions: ['ops_editor', 'ops_verifier', 'admin'],
  adminApproveRevision: ['ops_verifier'],
  adminRejectRevision: ['ops_verifier'],
  adminWithdrawRevision: ['ops_editor'],
  adminSuspendPlace: ['ops_verifier', 'moderator'],
  adminArchivePlace: ['ops_verifier'],
  adminRequestUpload: ['ops_editor', 'ops_verifier', 'moderator', 'admin'],
  adminUpdateMedia: ['ops_editor'],
  adminDeleteMedia: ['ops_editor'],
  adminEraseMediaDocument: ['admin'],
  adminCreateMediaDownloadUrl: ['ops_verifier', 'moderator', 'admin'],
  adminReviewPlacePhotos: ['ops_editor', 'ops_verifier'],
  adminListAuditLogs: ['admin'],
  adminCreatePartner: ['admin'],
  adminUpdatePartner: ['admin'],
  adminCreateOutboundLink: ['ops_editor', 'ops_verifier'],
  adminUpdateOutboundLink: ['ops_editor', 'ops_verifier'],
  adminDeleteOutboundLink: ['ops_editor', 'ops_verifier'],
  adminListOutboundLinks: ['ops_editor', 'ops_verifier', 'admin'],
  adminRequestDomain: ['ops_editor', 'ops_verifier', 'admin'],
  adminApproveDomainRequest: ['ops_verifier', 'admin'],
  adminRejectDomainRequest: ['ops_verifier', 'admin'],
  adminWithdrawDomainRequest: ['ops_editor', 'ops_verifier', 'admin'],
  adminRevokeOutboundDomain: ['ops_verifier', 'admin'],
  adminUpdateProvider: ['admin'],
  adminCreateProviderRequest: ['ops_editor', 'ops_verifier', 'admin'],
  adminLinkProviderProduct: ['ops_editor', 'ops_verifier'],
  adminCreateImportRule: ['ops_editor', 'admin'],
  adminUpdateImportRule: ['ops_editor', 'admin'],
  adminDeleteImportRule: ['ops_editor', 'admin'],
  adminRunImportRule: ['ops_editor', 'admin'],
  adminRejectCandidate: ['ops_editor'],
  adminRestoreCandidate: ['ops_editor'],
  adminCreateHoliday: ['ops_editor', 'admin'],
  adminUpdateHoliday: ['ops_editor', 'admin'],
  adminCreateNatureAlert: ['ops_editor', 'admin'],
  adminUpdateNatureAlert: ['ops_editor', 'admin'],
  adminListBusinessClaims: ['ops_verifier', 'admin'],
  adminDecideBusinessClaim: ['ops_verifier'],
  adminCheckBusinessClaimPhone: ['ops_verifier'],
  adminRevokeBusinessMember: ['admin'],
  adminListReports: ['moderator', 'ops_verifier', 'admin'],
  adminCreateOfficialNotice: ['moderator', 'admin'],
  adminUpdateReport: ['moderator', 'admin'],
  adminBulkTakedown: ['moderator', 'admin'],
  adminSupportUnmask: ['admin'],
  adminSupportMergeMembers: ['support'],
  adminSupportRequestDeletion: ['support'],
} as const satisfies Record<string, readonly AdminRole[]>;

export type CatalogOperation = keyof typeof OPERATION_ROLES;

export function can(operation: CatalogOperation, roles: readonly string[]): boolean {
  return (OPERATION_ROLES[operation] as readonly string[]).some((r) => roles.includes(r));
}

/** Dosya türüne göre yükleyebilen rol (sözleşme: `adminRequestUpload` açıklaması). */
export const UPLOAD_ROLES: Record<UploadKind, readonly AdminRole[]> = {
  place_photo: ['ops_editor'],
  rights_document: ['ops_editor'],
  license_evidence: ['ops_verifier'],
  official_notice_evidence: ['ops_verifier', 'moderator', 'admin'],
};

/** Kanıtı açabilen roller. Moderatör yalnız resmî yazının görüntüsünü açar (ADM-06). */
export const canOpenEvidence = (kind: MediaKind, roles: readonly string[]): boolean =>
  roles.includes('ops_verifier') || roles.includes('admin') || (kind === 'official_notice_evidence' && roles.includes('moderator'));

export function uploadKinds(roles: readonly string[]): UploadKind[] {
  return (Object.keys(UPLOAD_ROLES) as UploadKind[]).filter((k) => UPLOAD_ROLES[k].some((r) => roles.includes(r)));
}

// ---- Sekmeler ----

export const PLACE_TABS = ['genel', 'birimler', 'aktiviteler', 'sezonlar', 'iletisim', 'fiyatlar', 'belge', 'medya', 'dis-baglantilar', 'bildirimler', 'revizyonlar', 'denetim'] as const;
export type PlaceTab = (typeof PLACE_TABS)[number];

/** Birim ve belge yalnız konaklamada, aktivite listesi yalnız aktivitede vardır. */
export function placeTabs(category: PlaceCategory): PlaceTab[] {
  return PLACE_TABS.filter((t) => (t === 'birimler' || t === 'belge' ? category === 'accommodation' : t === 'aktiviteler' ? category === 'activity' : true));
}

// ---- Tazelik (A-09; PRD Ek A.6) ----

export type FreshnessField = FreshnessTask['field'];
export const FRESHNESS_FIELDS: readonly FreshnessField[] = ['license', 'price', 'season', 'contact', 'pet_policy', 'photo'];
/** Bilginin yenilendiği sekme; satır orayı açar. */
export const FRESHNESS_TAB: Record<FreshnessField, PlaceTab> = {
  license: 'belge', price: 'fiyatlar', season: 'sezonlar', contact: 'iletisim', pet_policy: 'genel', photo: 'medya',
};

interface FreshnessCounts {
  overdue: number;
  dueSoon: number;
}
export interface FreshnessRow {
  regionId: string;
  regionName: string;
  fields: Record<FreshnessField, FreshnessCounts>;
  total: FreshnessCounts;
}
/** Özet satırları → bölge × alan; sıra sunucunun sırasıdır (bölge adı). */
export function freshnessMatrix(items: FreshnessSummary['items']): FreshnessRow[] {
  const rows = new Map<string, FreshnessRow>();
  for (const i of items) {
    let row = rows.get(i.regionId);
    if (row === undefined) {
      const fields = Object.fromEntries(FRESHNESS_FIELDS.map((f) => [f, { overdue: 0, dueSoon: 0 }])) as FreshnessRow['fields'];
      row = { regionId: i.regionId, regionName: i.regionName, fields, total: { overdue: 0, dueSoon: 0 } };
      rows.set(i.regionId, row);
    }
    for (const n of [row.fields[i.field], row.total]) {
      n.overdue += i.overdue;
      n.dueSoon += i.dueSoon;
    }
  }
  return [...rows.values()];
}

/** İstanbul takvimiyle kaç gün var: bugün 0, geçmişte eksi. */
export function dayGap(iso: string, now: Date): number {
  return Math.round((Date.parse(istanbulDay(iso)) - Date.parse(istanbulDay(now))) / 86_400_000);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isId(v: string | undefined): v is string {
  return v !== undefined && UUID.test(v);
}

// ---- JSON Pointer ----

function segments(pointer: string): string[] {
  return pointer.split('/').slice(1).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

/** `/sources/~1name/observedAt` → `name`. */
function sourcedName(pointer: string): string {
  return (segments(pointer)[1] ?? '').replace(/^\//, '');
}

// ---- Yayın eksikleri ----

export interface BlockerTarget {
  tab: PlaceTab;
  /** Sekmede açılacak kayıt ya da odaklanacak alan. */
  item?: string;
  /** Alanın adı için sözlük anahtarı (`codes.field`). */
  field: string;
}

const LIST_TABS: Record<string, PlaceTab> = { units: 'birimler', experiences: 'aktiviteler', contactChannels: 'iletisim', photos: 'medya', license: 'belge', seasons: 'sezonlar' };

/** Eksik satırı hangi sekmeye ve alana götürür. Tanınmayan alan Genel sekmesine gider. */
export function blockerTarget(pointer: string): BlockerTarget {
  const [head = '', id] = segments(pointer);
  if (head === 'sources') {
    const field = sourcedName(pointer);
    return { tab: 'genel', item: field, field };
  }
  const tab = LIST_TABS[head];
  if (tab !== undefined) return { tab, field: head, ...(isId(id) ? { item: id } : {}) };
  const field = head === 'districtId' ? 'district' : head;
  return { tab: 'genel', item: field, field };
}

export function blockerText(codes: CatalogCodes, b: PlaceBlocker): string {
  return `${codeText(codes.field, blockerTarget(b.pointer).field)}: ${codeText(codes.blocker, b.code)}`;
}

/** Aynı metin ve aynı yere giden satır bir kez yazılır; gönderimi engelleyenler önce. */
export function splitBlockers(blockers: readonly PlaceBlocker[]): { submit: PlaceBlocker[]; approve: PlaceBlocker[] } {
  const seen = new Set<string>();
  const unique = blockers.filter((b) => {
    const key = `${b.stage}|${b.code}|${JSON.stringify(blockerTarget(b.pointer))}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { submit: unique.filter((b) => b.stage === 'submit'), approve: unique.filter((b) => b.stage === 'approve') };
}

// ---- Yayına gönderme ----

export type RevisionKind = 'publish' | 'update' | 'republish';

export function submitKind(status: PlaceStatus): RevisionKind | null {
  return status === 'draft' ? 'publish' : status === 'published' ? 'update' : status === 'suspended' ? 'republish' : null;
}

export type SubmitBlock = 'archived' | 'pending' | 'blockers' | 'no_changes';

/** Gönderilebilir mi; değilse nedeni. Sıra önemlidir: önce hiç mümkün olmayan, sonra düzeltilebilir neden. */
export function submitBlock(p: Pick<AdminPlace, 'status' | 'pendingRevisionId' | 'blockers' | 'hasUnpublishedChanges'>): SubmitBlock | null {
  if (p.status === 'archived') return 'archived';
  if (p.status === 'in_review' || (p.pendingRevisionId !== null && p.pendingRevisionId !== undefined)) return 'pending';
  if (p.blockers.some((b) => b.stage === 'submit')) return 'blockers';
  if (p.status === 'published' && !p.hasUnpublishedChanges) return 'no_changes';
  return null;
}

export function canSuspend(status: PlaceStatus): boolean {
  return status === 'published';
}
export function canArchive(status: PlaceStatus): boolean {
  return status === 'published' || status === 'suspended' || status === 'draft';
}

// ---- Tarih (İstanbul, UTC+3) ----

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AGE_MS = 3 * 366 * 86_400_000;
const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' });

/** İstanbul günü, tarih alanının beklediği biçimde (YYYY-AA-GG). */
export function istanbulDay(at: Date | string): string {
  return stamp.format(new Date(at)).slice(0, 10);
}
/** `datetime-local` alanının değeri (İstanbul saati). */
export function istanbulMinute(at: Date | string): string {
  return stamp.format(new Date(at)).replace(' ', 'T').slice(0, 16);
}
export function fromIstanbulMinute(v: string): string | null {
  const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? Date.parse(`${v}:00+03:00`) : Number.NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// ---- Form hataları ----

export type IssueCode = 'required' | 'number' | 'whole' | 'range' | 'short' | 'long' | 'money' | 'together' | 'petClosed' | 'date' | 'future' | 'old' | 'source' | 'ktb' | 'order';
export interface Issue {
  code: IssueCode;
  min?: number;
  max?: number;
}
export type Issues = Record<string, Issue>;

/** Bugün seçilirse şu an yazılır; geçmiş gün için günün ortası (saat bilinmiyor). */
export function observedAt(day: string, now: Date): string | Issue {
  if (day === '') return { code: 'date' };
  const at = DAY.test(day) ? Date.parse(`${day}T12:00:00+03:00`) : Number.NaN;
  if (Number.isNaN(at)) return { code: 'date' };
  const today = istanbulDay(now);
  if (day === today) return now.toISOString();
  if (day > today) return { code: 'future' };
  if (at < now.getTime() - MAX_AGE_MS) return { code: 'old' };
  return new Date(at).toISOString();
}

/** Boş metin `null`, tam sayı değilse ya da sınır dışındaysa hata. */
export function wholeNumber(raw: string, min: number, max: number): number | null | Issue {
  const s = raw.trim();
  if (s === '') return null;
  if (!/^-?\d+$/.test(s)) return { code: 'whole' };
  const n = Number(s);
  return n < min || n > max ? { code: 'range', min, max } : n;
}

/** Enlem ya da boylam; ondalık ayracı nokta ya da virgül. */
export function coordinate(raw: string, min: number, max: number): number | Issue {
  const s = raw.trim().replace(',', '.');
  if (s === '') return { code: 'required' };
  if (!/^\d{1,2}(\.\d{1,15})?$/.test(s)) return { code: 'number' };
  const n = Number(s);
  return n < min || n > max ? { code: 'range', min, max } : n;
}

export function isIssue(v: unknown): v is Issue {
  return typeof v === 'object' && v !== null && typeof (v as Issue).code === 'string';
}

// ---- Kaynak (ADM-01 AC2) ----

export const SOURCED_FIELDS = ['name', 'district', 'location', 'addressText', 'description', 'tags', 'capacityTotal', 'water', 'petPolicy', 'bookingPolicy'] as const;
export type SourcedField = (typeof SOURCED_FIELDS)[number];

export interface SourceDraft {
  source: string;
  /** İstanbul günü. */
  day: string;
  note: string;
}
export const EMPTY_SOURCE: SourceDraft = { source: '', day: '', note: '' };

/** Bakanlık sorgusu yalnız işletme kimliği alanlarının kaynağı olabilir; etiket, birim ve aktivitede seçilemez. */
export function sourceKinds(field: SourcedField | 'unit' | 'experience' | null): FieldSource['source'][] {
  const all: FieldSource['source'][] = ['phone', 'website', 'onsite', 'owner_document', 'ktb_query'];
  return field === 'tags' || field === 'unit' || field === 'experience' ? all.filter((k) => k !== 'ktb_query') : all;
}

export function toSource(d: SourceDraft, field: Parameters<typeof sourceKinds>[0], now: Date): FieldSource | Issue {
  if (d.source === '') return { code: 'source' };
  const source = sourceKinds(field).find((k) => k === d.source);
  if (source === undefined) return { code: 'ktb' };
  const at = observedAt(d.day, now);
  if (isIssue(at)) return at;
  const note = d.note.trim();
  return { source, observedAt: at, ...(note === '' ? {} : { note }) };
}

export function sourceDraft(s: FieldSource | null | undefined): SourceDraft {
  return s ? { source: s.source, day: istanbulDay(s.observedAt), note: s.note ?? '' } : EMPTY_SOURCE;
}

/** Kaynak satırına dokunulmadıysa kayıtlı değer aynen gider: gün alanı saati taşımaz, kaydetmek tarihi değiştirmesin. */
export function keepSource(d: SourceDraft, saved: FieldSource | null | undefined, field: Parameters<typeof sourceKinds>[0], now: Date): FieldSource | Issue {
  const was = sourceDraft(saved);
  return saved && d.source === was.source && d.day === was.day && d.note.trim() === was.note ? saved : toSource(d, field, now);
}

export interface SourceInputs {
  /** Tek kez girilen kaynak: ayrı kaynağı olmayan alanlara yazılır. */
  base: SourceDraft;
  own: Partial<Record<SourcedField, SourceDraft>>;
}
export const NO_SOURCES: SourceInputs = { base: EMPTY_SOURCE, own: {} };

/** `required`: kaynağı bu istekte verilmesi gereken alanlar; `wanted`: kaynağı varsa yazılacak alanlar. */
function collectSources(required: readonly SourcedField[], wanted: readonly SourcedField[], inputs: SourceInputs, now: Date): { sources: Record<string, FieldSource>; issues: Issues } {
  const sources: Record<string, FieldSource> = {};
  const issues: Issues = {};
  for (const field of SOURCED_FIELDS) {
    const must = required.includes(field);
    if (!must && !wanted.includes(field)) continue;
    const own = inputs.own[field];
    if (own === undefined && !must && inputs.base.source === '') continue;
    const value = toSource(own ?? inputs.base, field, now);
    if (!isIssue(value)) sources[`/${field}`] = value;
    // Ortak kaynak eksikse hata bir kez, ortak alanda; alanın kendi kaynağı ya da uymayan tür alanın altında.
    else if (own === undefined && value.code !== 'ktb') issues.source = value;
    else issues[`source:${field}`] = value;
  }
  return { sources, issues };
}

// ---- Tesis formu ----

export interface PlaceForm {
  subtype: string;
  name: string;
  description: string;
  lat: string;
  lon: string;
  districtId: string;
  tags: string[];
  petAllowed: '' | 'yes' | 'no';
  petMaxCount: string;
  petMaxWeightKg: string;
  petFee: string;
  petFeeBasis: string;
  petNotes: string;
  addressText: string;
  waterBody: string;
  waterDistance: string;
  depositPercent: string;
  depositDueDays: string;
  freeCancellationDays: string;
  capacityTotal: string;
}

export const EMPTY_PLACE: PlaceForm = {
  subtype: '', name: '', description: '', lat: '', lon: '', districtId: '', tags: [], petAllowed: '', petMaxCount: '', petMaxWeightKg: '', petFee: '', petFeeBasis: '',
  petNotes: '', addressText: '', waterBody: '', waterDistance: '', depositPercent: '', depositDueDays: '', freeCancellationDays: '', capacityTotal: '',
};

const text = (v: string | number | null | undefined): string => (v === null || v === undefined ? '' : String(v));

export function placeForm(p: AdminPlace): PlaceForm {
  const pet = p.petPolicy;
  return {
    subtype: p.subtype,
    name: p.name,
    description: text(p.description),
    lat: text(p.location.lat),
    lon: text(p.location.lon),
    districtId: p.districtId,
    tags: [...p.tags],
    petAllowed: pet?.allowed === true ? 'yes' : pet?.allowed === false ? 'no' : '',
    petMaxCount: text(pet?.maxCount),
    petMaxWeightKg: text(pet?.maxWeightKg),
    petFee: tlInput(pet?.feeKurus),
    petFeeBasis: text(pet?.feeBasis),
    petNotes: text(pet?.notes),
    addressText: text(p.addressText),
    waterBody: text(p.water?.body),
    waterDistance: text(p.water?.distanceM),
    depositPercent: text(p.bookingPolicy?.depositPercent),
    depositDueDays: text(p.bookingPolicy?.depositDueDays),
    freeCancellationDays: text(p.bookingPolicy?.freeCancellationDays),
    capacityTotal: text(p.capacityTotal),
  };
}

/** Kaynağı tutulan alan → formdaki parçaları. */
export const FIELD_KEYS: Record<SourcedField, readonly (keyof PlaceForm)[]> = {
  name: ['name'],
  location: ['lat', 'lon'],
  district: ['districtId'],
  description: ['description'],
  addressText: ['addressText'],
  tags: ['tags'],
  petPolicy: ['petAllowed', 'petMaxCount', 'petMaxWeightKg', 'petFee', 'petFeeBasis', 'petNotes'],
  capacityTotal: ['capacityTotal'],
  water: ['waterBody', 'waterDistance'],
  bookingPolicy: ['depositPercent', 'depositDueDays', 'freeCancellationDays'],
};

const canonical = (v: unknown): string => JSON.stringify(Array.isArray(v) ? [...(v as unknown[])].sort() : v);
const differ = <T extends object>(a: T, b: T, keys: readonly (keyof T)[]): boolean => keys.some((k) => canonical(a[k]) !== canonical(b[k]));

export function changedFields(form: PlaceForm, base: PlaceForm): SourcedField[] {
  return SOURCED_FIELDS.filter((f) => differ(form, base, FIELD_KEYS[f]));
}
export function filled(form: PlaceForm, field: SourcedField): boolean {
  return FIELD_KEYS[field].some((k) => form[k].length > 0);
}

// ---- Başkasının değişikliğiyle birleştirme (BUS-02) ----

/** Birlikte anlam taşıyan alanlar: biri bir kişiden, öteki başkasından alınmaz (enlem ile boylam, numara ile doğrulaması). */
export interface FormGroup<T> {
  id: string;
  keys: readonly (keyof T & string)[];
  /** Grubun anlattığı alanlar: biri değişince grup da değişmiş sayılır (kaynak, kaydın tamamını anlatır). */
  about?: readonly (keyof T & string)[];
}

/** Verilen gruplar ve hiçbir gruba girmeyen alanlar (her biri tek başına). */
export function allGroups<T extends object>(groups: readonly FormGroup<T>[], form: T): FormGroup<T>[] {
  const grouped = new Set<string>(groups.flatMap((g) => g.keys));
  return [...groups, ...(Object.keys(form) as (keyof T & string)[]).filter((k) => !grouped.has(k)).map((k) => ({ id: k, keys: [k] }))];
}

/**
 * Kayıt başkası tarafından değiştiyse (409) kişinin yazdığı korunur, dokunmadığı grup yeni değeri alır. İki taraf aynı
 * grubu farklı değiştirdiyse kişinin yazdığı formda kalır ve grup `conflicts` içinde döner: hangisinin kalacağını kişi
 * seçer, o zamana kadar kaydedilmez (D7-01).
 * `base`: kişinin gördüğü kayıt, `next`: güncel kayıt, `touched`: form dışında dokunulan gruplar (alana yazılan ayrı
 * kaynak), `open`: önceki birleştirmeden kalan ve henüz seçilmemiş gruplar.
 */
export function mergeForm<T extends object>(groups: readonly FormGroup<T>[], form: T, base: T, next: T, touched: readonly string[] = [], open: readonly string[] = []): { form: T; conflicts: string[] } {
  const merged = { ...next };
  const conflicts: string[] = [];
  for (const g of allGroups(groups, next)) {
    const about = g.about ?? g.keys;
    if (!touched.includes(g.id) && !differ(form, base, about)) continue;
    for (const k of g.keys) merged[k] = form[k];
    if ((open.includes(g.id) || differ(next, base, about)) && differ(form, next, g.keys)) conflicts.push(g.id);
  }
  return { form: merged, conflicts };
}

/** Seçilmemiş gruplardan değeri hâlâ farklı olanlar: kişi güncel değeri elle yazdıysa seçim gerekmez. */
export function openConflicts<T extends object>(groups: readonly FormGroup<T>[], form: T, current: T, open: readonly string[]): FormGroup<T>[] {
  return allGroups(groups, current).filter((g) => open.includes(g.id) && differ(form, current, g.keys));
}

/** Tesis formunun grupları kaynağı tutulan alanlardır: konum, evcil hayvan ve kapora birer bütündür. */
export const PLACE_GROUPS: readonly FormGroup<PlaceForm>[] = SOURCED_FIELDS.map((id) => ({ id, keys: FIELD_KEYS[id] }));

type PlaceValues = Pick<Required<PlacePatch>, 'name' | 'description' | 'location' | 'districtId' | 'tags' | 'petPolicy' | 'addressText' | 'water' | 'bookingPolicy' | 'capacityTotal' | 'subtype'>;

/** Formu API değerlerine çevirir; alan hataları alan anahtarıyla döner. */
export function readForm(f: PlaceForm): { values: PlaceValues; issues: Issues } {
  const issues: Issues = {};
  const number = (key: keyof PlaceForm, min: number, max: number): number | null => {
    const v = wholeNumber(f[key] as string, min, max);
    if (!isIssue(v)) return v;
    issues[key] = v;
    return null;
  };
  const limited = (key: keyof PlaceForm, max: number): string | null => {
    const v = (f[key] as string).trim();
    if (v.length > max) issues[key] = { code: 'long', max };
    return v === '' ? null : v;
  };
  const axis = (key: 'lat' | 'lon', min: number, max: number): number => {
    const v = coordinate(f[key], min, max);
    if (!isIssue(v)) return v;
    issues[key] = v;
    return 0;
  };
  const name = f.name.trim();
  if (name === '') issues.name = { code: 'required' };
  else if (name.length < 2) issues.name = { code: 'short', min: 2 };
  else if (name.length > 120) issues.name = { code: 'long', max: 120 };
  if (f.subtype === '') issues.subtype = { code: 'required' };
  if (f.districtId === '') issues.districtId = { code: 'required' };

  const fee = f.petFee.trim() === '' ? null : parseTl(f.petFee);
  if (f.petFee.trim() !== '' && fee === null) issues.petFee = { code: 'money' };
  else if (fee !== null && fee > 10_000_000) issues.petFee = { code: 'range', min: 0, max: 100_000 };
  if (!issues.petFee && (fee === null) !== (f.petFeeBasis === '')) issues[fee === null ? 'petFee' : 'petFeeBasis'] = { code: 'together' };
  const pet = {
    allowed: f.petAllowed === 'yes' ? true : f.petAllowed === 'no' ? false : null,
    maxCount: number('petMaxCount', 0, 10),
    maxWeightKg: number('petMaxWeightKg', 1, 100),
    feeKurus: fee,
    feeBasis: (f.petFeeBasis === '' ? null : f.petFeeBasis) as NonNullable<PlaceValues['petPolicy']>['feeBasis'],
    notes: limited('petNotes', 280),
  };
  if (pet.allowed === false && (pet.maxCount !== null || pet.maxWeightKg !== null || pet.feeKurus !== null)) issues.petAllowed = { code: 'petClosed' };

  const distance = number('waterDistance', 0, 100_000);
  if (!issues.waterDistance && (f.waterBody === '') !== (distance === null)) issues[distance === null ? 'waterDistance' : 'waterBody'] = { code: 'together' };
  const booking = { depositPercent: number('depositPercent', 0, 100), depositDueDays: number('depositDueDays', 0, 365), freeCancellationDays: number('freeCancellationDays', 0, 365) };
  const empty = (o: object): boolean => Object.values(o).every((v) => v === null);

  return {
    values: {
      subtype: f.subtype,
      name,
      districtId: f.districtId,
      location: { lat: axis('lat', 35.5, 42.5), lon: axis('lon', 25.5, 45) },
      description: limited('description', 4000),
      addressText: limited('addressText', 200),
      tags: f.tags as PlaceValues['tags'],
      capacityTotal: number('capacityTotal', 0, 2000),
      petPolicy: empty(pet) ? null : pet,
      water: f.waterBody === '' || distance === null ? null : { body: f.waterBody as 'lake' | 'sea' | 'river', distanceM: distance },
      bookingPolicy: empty(booking) ? null : booking,
    },
    issues,
  };
}

export function createBody(head: { regionId: string; category: string }, form: PlaceForm, inputs: SourceInputs, now: Date): { body: PlaceCreateInput | null; issues: Issues } {
  const { values, issues } = readForm(form);
  if (head.regionId === '') issues.regionId = { code: 'required' };
  if (head.category === '') issues.category = { code: 'required' };
  const required = SOURCED_FIELDS.filter((f) => f === 'name' || f === 'location' || f === 'district' || filled(form, f));
  const s = collectSources(required, [], inputs, now);
  Object.assign(issues, s.issues);
  if (Object.keys(issues).length > 0) return { body: null, issues };
  const { description, addressText, tags, petPolicy, water, bookingPolicy, capacityTotal, ...rest } = values;
  return {
    body: {
      regionId: head.regionId,
      category: head.category as PlaceCategory,
      ...rest,
      ...(description === null ? {} : { description }),
      ...(addressText === null ? {} : { addressText }),
      ...(tags.length === 0 ? {} : { tags }),
      ...(petPolicy === null ? {} : { petPolicy }),
      ...(water === null ? {} : { water }),
      ...(bookingPolicy === null ? {} : { bookingPolicy }),
      ...(capacityTotal === null ? {} : { capacityTotal }),
      sources: s.sources,
    },
    issues,
  };
}

/**
 * Yalnız değişen alanlar gönderilir. Değişen dolu alanın kaynağı zorunludur (sunucu, değeri değişen alanın eski
 * kaynağını düşürür); kaynağı eksik ya da kaynağı yeniden yazılan alana da kaynak eklenir. Değişiklik yoksa gövde `null`.
 */
export function patchBody(place: AdminPlace, form: PlaceForm, inputs: SourceInputs, now: Date): { body: PlacePatch | null; issues: Issues } {
  const { values, issues } = readForm(form);
  const base = placeForm(place);
  const changed = changedFields(form, base);
  const present = SOURCED_FIELDS.filter((f) => filled(form, f));
  const required = changed.filter((f) => present.includes(f));
  const wanted = present.filter((f) => inputs.own[f] !== undefined || place.sources[`/${f}`] === undefined);
  const s = collectSources(required, wanted, inputs, now);
  Object.assign(issues, s.issues);
  if (Object.keys(issues).length > 0) return { body: null, issues };
  const body: PlacePatch = { version: place.version };
  if (form.subtype !== base.subtype) body.subtype = values.subtype;
  for (const f of changed) {
    if (f === 'district') body.districtId = values.districtId;
    else Object.assign(body, { [f]: values[f] });
  }
  if (Object.keys(s.sources).length > 0) body.sources = s.sources;
  return { body: Object.keys(body).length > 1 ? body : null, issues };
}

const POINTER_KEYS: Record<string, string> = {
  '/location': 'lat', '/location/lat': 'lat', '/location/lon': 'lon', '/district': 'districtId', '/petPolicy': 'petAllowed', '/petPolicy/allowed': 'petAllowed',
  '/petPolicy/maxCount': 'petMaxCount', '/petPolicy/maxWeightKg': 'petMaxWeightKg', '/petPolicy/feeKurus': 'petFee', '/petPolicy/feeBasis': 'petFeeBasis', '/petPolicy/notes': 'petNotes',
  '/water': 'waterBody', '/water/body': 'waterBody', '/water/distanceM': 'waterDistance', '/bookingPolicy': 'depositPercent',
};

/** Sunucunun alan hatası (`errors[].pointer`) formun hangi alanında yazılır. */
export function formKey(pointer: string): string {
  const [head = '', second] = segments(pointer);
  if (head === 'sources') return second === undefined ? 'source' : `source:${sourcedName(pointer)}`;
  if (POINTER_KEYS[pointer] !== undefined) return POINTER_KEYS[pointer];
  return head === 'bookingPolicy' && second !== undefined ? second : head;
}

// ---- İletişim ----

/** "0532 000 00 00" ya da "532 000 00 00" → "+905320000000". Başka biçim olduğu gibi (sunucu denetler). */
export function phoneValue(raw: string): string {
  const s = raw.replace(/[\s\-.()]/g, '');
  if (/^0[1-9]\d{9}$/.test(s)) return `+90${s.slice(1)}`;
  if (/^[1-9]\d{9}$/.test(s)) return `+90${s}`;
  if (/^90\d{10}$/.test(s)) return `+${s}`;
  return s;
}

// ---- Dosya (ADM-03; FIL-01) ----

export const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const UPLOAD_MAX_BYTES = 15_728_640;

export function fileIssue(file: { type: string; size: number }): 'type' | 'size' | 'empty' | null {
  if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size === 0) return 'empty';
  return file.size > UPLOAD_MAX_BYTES ? 'size' : null;
}

/** Önizleme yalnız taranmış ve genel depodaki görselde; kanıt 60 saniyelik adresle açılır. */
export function hasPreview(m: { storage: string; scanState: string }): boolean {
  return m.storage === 'media' && m.scanState === 'clean';
}

// ---- Belge sorgusu ----

/** Bakanlığın sorgu sayfaları (docs/10-api-feasibility.md, docs/12-legal.md §belge sorgulama; erişim 10.12.2026). */
export const LICENSE_QUERY_URL = 'https://www.ktb.gov.tr/genel/searchhotelgenel.aspx?lang=tr';
export const LICENSE_INFO_URL = 'https://yigm.ktb.gov.tr/TR-9579/turizm-tesisleri.html';

// ---- Fark (ADM-02 AC4) ----

export interface ValueContext {
  codes: CatalogCodes;
  lang: 'tr' | 'en';
  yes: string;
  no: string;
  /** Gün (saat yok). */
  day: (iso: string) => string;
}

export function diffTitle(codes: CatalogCodes, e: Pick<DiffEntry, 'pointer' | 'label'>, day?: (iso: string) => string): string {
  const [head = '', id, key] = segments(e.pointer);
  const name = (k: string) => codeText(codes.field, k);
  if (head === 'sources') return `${name('sources')} · ${name(sourcedName(e.pointer))}`;
  if (id === undefined) return name(head === 'districtId' ? 'district' : head);
  // Sezonun adı sunucudan `2026-05-01 – 2026-10-31` gelir.
  const label = head === 'seasons' && day !== undefined ? (e.label ?? '').replace(/\d{4}-\d{2}-\d{2}/g, (iso) => day(iso)) : (e.label ?? '');
  return [name(head), label, key === undefined ? '' : name(key)].filter(Boolean).join(' · ');
}

/** Yayına çıkacak fotoğrafın kimliği (`/photos/<id>` ve altı); kaldırılan fotoğrafta ve öteki alanlarda `null`. */
export function diffPhoto(e: Pick<DiffEntry, 'pointer' | 'after'>): string | null {
  const [head = '', id] = segments(e.pointer);
  return head === 'photos' && id !== undefined && e.after !== null && e.after !== undefined ? id : null;
}

/** Değerin türünü belirleyen alan adı: `/units/<id>/count` → `count`, `/sources/~1name` → `source`, `/units/<id>` → `''`. */
export function diffKey(pointer: string): string {
  const [head = '', id, key] = segments(pointer);
  if (head === 'sources') return 'source';
  return id === undefined ? head : (key ?? '');
}

/** Değeri okunur satırlara çevirir; boş değer boş liste. Nesnede yalnız dolu alanlar yazılır. */
export function valueLines(c: ValueContext, key: string, value: unknown): string[] {
  if (value === null || value === undefined || value === '') return [];
  const codes = c.codes;
  if (typeof value === 'boolean') return [value ? c.yes : c.no];
  if (typeof value === 'number') return [key === 'feeKurus' ? formatKurus(value, c.lang) : key === 'depositPercent' ? (c.lang === 'tr' ? `%${value}` : `${value}%`) : String(value)];
  if (typeof value === 'string') {
    const map = ({ category: codes.category, status: codes.placeStatus, suspensionReason: codes.suspension, licenseType: codes.licenseType, subtype: codes.subtype, unitType: codes.unitType, type: codes.channel, state: codes.seasonState, subjectType: codes.subject, feeBasis: codes.petFeeBasis, source: codes.source, body: codes.water } as Record<string, Record<string, string>>)[key];
    if (map !== undefined) return [codeText(map, value)];
    if ((key === 'observedAt' || key === 'verifiedAt' || key === 'from' || key === 'to') && !Number.isNaN(Date.parse(value))) return [c.day(value)];
    return [value];
  }
  if (Array.isArray(value)) return value.length === 0 ? [] : [value.map((v) => (key === 'tags' && typeof v === 'string' ? codeText(codes.tag, v) : String(v))).join(', ')];
  const o = value as Record<string, unknown>;
  if (key === 'location') return [`${String(o.lat)}, ${String(o.lon)}`];
  if (key === 'water') return [`${codeText(codes.water, String(o.body))}, ${String(o.distanceM)} m`];
  if (key === 'source' && typeof o.source === 'string') {
    const at = typeof o.observedAt === 'string' ? ` · ${c.day(o.observedAt)}` : '';
    return [`${codeText(codes.source, o.source)}${at}`, ...(typeof o.note === 'string' && o.note !== '' ? [o.note] : [])];
  }
  return Object.entries(o).flatMap(([k, v]) => {
    const lines = valueLines(c, k, v);
    return lines.length === 0 ? [] : [`${codeText(codes.field, k)}: ${lines.join(', ')}`];
  });
}

/** Formdaki alanın okunur hâli (çakışma seçimi). Yazımı hatalı değer yazıldığı gibi gösterilir. */
export function fieldText(c: ValueContext, form: PlaceForm, field: Exclude<SourcedField, 'district'>): string {
  const { values, issues } = readForm(form);
  if (FIELD_KEYS[field].some((k) => issues[k] !== undefined)) return FIELD_KEYS[field].map((k) => String(form[k])).filter((x) => x !== '').join(', ');
  return valueLines(c, field, values[field]).join(' · ');
}

/**
 * Denetim kaydındaki önce/sonra fark satırlarına. Taslak yazmaları alanı işaretçiyle (`"/name"`), durum ve belge
 * yazmaları düz adla (`status`, `licenseNumber`) kaydeder; adı sözlükte olmayan iç değer (sürüm, kimlik) yazılmaz.
 */
export function auditDiff(codes: CatalogCodes, before: unknown, after: unknown): DiffEntry[] {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => k.startsWith('/') || Object.hasOwn(codes.field, k)).map((k) => ({ pointer: k.startsWith('/') ? k : `/${k}`, before: b[k] ?? null, after: a[k] ?? null }));
}
