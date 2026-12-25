// Rezervasyon mesajından taslak (AI-05, G-21) — 43-openapi parseBookingText. Kural tabanlı ve saf: dil modeli, ağ ve veritabanı yok.
// - Yalnız metinde yazan okunur; hesaplanan ya da tahmin edilen alan yoktur. Her alanın metindeki dayanağı `evidence`tadır.
// - Etiketi olmayan tarih ve tutar alana yazılmaz (hangi tarih olduğu bilinmez); bulunamayan alan null kalır.
// - Metin güvenilmez girdidir (AI-01): içindeki yönergelerin etkisi yok, uzunluğu sözleşmede 4000 ile sınırlı ve kalıplar geri
//   izlemesiz (RES-01). Metin saklanmaz, loglanmaz (LOG-02).
import type { Schemas } from '@travel/contract';
import { fold } from '../../platform/turkish.js';

type Draft = Schemas['BookingDraft'];
type Field = Draft['evidence'][number]['field'];
type Warning = Draft['warnings'][number];

export interface BookingContext {
  /** Bugün (Türkiye), karardaki giriş ve çıkış: `YYYY-MM-DD`. */
  today: string;
  startDate: string;
  endDate: string;
  going: number;
  placeName: string;
}

const SNIPPET = 80;
/** Etiketle değer arasında en çok bu kadar karakter olabilir. */
const REACH = 45;
const MONTHS = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
const MONTH = MONTHS.join('|');

interface Span {
  at: number;
  end: number;
}
interface DateHit extends Span {
  date: string;
  /** Aralıksa çıkış günü. */
  until?: string;
}
interface Label<K> extends Span {
  kind: K;
}

function iso(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}

/** Yılı yazılmamış gün: karardaki girişe en yakın yıl. */
function nearest(month: number, day: number, ref: string): string | null {
  const base = Number(ref.slice(0, 4));
  const all = [base - 1, base, base + 1].flatMap((y) => iso(y, month, day) ?? []);
  const far = (d: string): number => Math.abs(Date.parse(d) - Date.parse(ref));
  return all.sort((a, b) => far(a) - far(b))[0] ?? null;
}

const year = (raw: string | undefined): number | null => (raw === undefined ? null : raw.length === 2 ? 2000 + Number(raw) : Number(raw));

/** Metindeki tarihler ve tarih aralıkları (katlanmış metinde). */
function findDates(text: string, ref: string): DateHit[] {
  const out: DateHit[] = [];
  const free = (s: Span): boolean => !out.some((o) => s.at < o.end && o.at < s.end);
  const add = (m: RegExpMatchArray, date: string | null, until?: string | null): void => {
    const span = { at: m.index ?? 0, end: (m.index ?? 0) + m[0].length };
    if (date === null || until === null || !free(span)) return;
    out.push({ ...span, date, ...(until === undefined ? {} : { until }) });
  };
  const on = (y: string | undefined, month: number, day: string | undefined): string | null => {
    const full = year(y);
    return full === null ? nearest(month, Number(day), ref) : iso(full, month, Number(day));
  };
  const month = (name: string | undefined): number => MONTHS.indexOf(name ?? '') + 1;
  // 28 Mayıs - 1 Haziran 2027; 15-17 Mayıs 2027; 15.05.2027 - 17.05.2027
  for (const m of text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2}) (${MONTH})(?: (20\\d\\d))? ?[-–/] ?(\\d{1,2}) (${MONTH})(?: (20\\d\\d))?(?![a-z0-9])`, 'gu'))) {
    add(m, on(m[3] ?? m[6], month(m[2]), m[1]), on(m[6] ?? m[3], month(m[5]), m[4]));
  }
  for (const m of text.matchAll(new RegExp(`(?<![\\d.])(\\d{1,2}) ?[-–/] ?(\\d{1,2}) (${MONTH})(?: (20\\d\\d))?`, 'gu'))) {
    add(m, on(m[4], month(m[3]), m[1]), on(m[4], month(m[3]), m[2]));
  }
  for (const m of text.matchAll(/(?<![\d.])(\d{1,2})[./](\d{1,2})[./](20\d\d) ?[-–] ?(\d{1,2})[./](\d{1,2})[./](20\d\d)(?!\d)/gu)) {
    add(m, on(m[3], Number(m[2]), m[1]), on(m[6], Number(m[5]), m[4]));
  }
  // Tek gün: 2027-05-15; 15.05.2027; 15 Mayıs 2027
  for (const m of text.matchAll(/(?<!\d)(20\d\d)-(\d{2})-(\d{2})(?!\d)/gu)) add(m, iso(Number(m[1]), Number(m[2]), Number(m[3])));
  for (const m of text.matchAll(/(?<![\d.,])(\d{1,2})[./](\d{1,2})[./](20\d\d|\d\d)(?![\d.])/gu)) add(m, on(m[3], Number(m[2]), m[1]));
  for (const m of text.matchAll(new RegExp(`(?<!\\d)(\\d{1,2}) (${MONTH})(?: (20\\d\\d))?`, 'gu'))) add(m, on(m[3], month(m[2]), m[1]));
  return out.sort((a, b) => a.at - b.at);
}

interface MoneyHit extends Span {
  kurus: number;
}

/** Yalnız para birimi yazan tutar: "5.000 TL", "₺12.500,50", "12 bin TL". */
function findMoney(text: string): MoneyHit[] {
  const out: MoneyHit[] = [];
  const number = String.raw`(\d{1,3}(?:[.,]\d{3}){1,2}|\d{1,7})(?:[.,](\d{2}))?(?!\d)( ?bin)?`;
  const patterns = [new RegExp(`(?<![\\d.,])${number} ?(?:tl|try|lira|₺)(?![a-z0-9])`, 'gu'), new RegExp(`₺ ?${number}`, 'gu')];
  for (const p of patterns) {
    for (const m of text.matchAll(p)) {
      const span = { at: m.index, end: m.index + m[0].length };
      if (out.some((o) => span.at < o.end && o.at < span.end)) continue;
      const whole = Number((m[1] ?? '').replace(/[.,]/gu, '')) * (m[3] === undefined ? 1 : 1_000);
      const kurus = whole * 100 + Number(m[2] ?? 0);
      if (kurus > 0 && kurus <= 1_000_000_000) out.push({ ...span, kurus });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

function labels<K extends string>(text: string, words: Record<K, string>): Label<K>[] {
  return (Object.entries(words) as [K, string][]).flatMap(([kind, pattern]) =>
    [...text.matchAll(new RegExp(`(?<![a-z0-9])(?:${pattern})`, 'gu'))].map((m) => ({ kind, at: m.index, end: m.index + m[0].length })),
  );
}

/** Aynı cümle parçasındaki en yakın etiketler, yakından uzağa. Eşitlikte ve iki noktalı yazımda önce gelen etiket öndedir. */
function around<K>(text: string, hit: Span, all: readonly Label<K>[]): Label<K>[] {
  return all
    .flatMap((l) => {
      const before = l.end <= hit.at;
      const gap = before ? text.slice(l.end, hit.at) : text.slice(hit.end, l.at);
      if ((!before && l.at < hit.end) || gap.length > REACH || /[\n;!?]|\. /u.test(gap)) return [];
      const rank = before && /^[a-z ]{0,12}[:=] ?$/u.test(gap) ? 0 : gap.length + (before ? 0 : 0.5);
      return [{ l, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.l);
}

const DATE_LABELS = {
  checkIn: 'giris|gelis|check[ -]?in|girip|girecek',
  checkOut: 'cikis|ayrilis|check[ -]?out|cikip|cikacak',
  depositDueOn: 'kapora|depozito|on odeme',
  freeCancelUntil: 'iptal|iade',
} as const;
const MONEY_LABELS = {
  totalKurus: 'genel toplam|toplam|tutar|konaklama bedeli',
  depositKurus: 'kapora|depozito|on odeme',
  other: 'kalan|kisi basi|gecelik|gece basi|indirim|temizlik|hasar',
} as const;

const STATUS: [NonNullable<Draft['status']>, RegExp][] = [
  ['confirmed', /(?<![a-z])rezervasyon[a-z]* (?:[a-z]+ ){0,2}(?:onaylandi|onaylanmistir|kesinlesti|kesinlesmistir|tamamlandi|konfirme edildi)(?![a-z])/u],
  ['deposit_paid', /(?<![a-z])(?:kapora|depozito|on odeme)[a-z]* (?:[a-z]+ ){0,2}(?:alindi|alinmistir|ulasti|ulasmistir|gecti|yatti|odendi)(?![a-z])/u],
];
const PAID_AFTER = /^[^\n]{0,30}?(?:alindi|alinmistir|odendi|ulasti|yatti|gecti)(?![a-z])/u;
const GUESTS = /(?<![\d.,])(\d{1,3}) ?(?:kisi(?!lik|[a-z]* bas)|yetiskin|misafir)|(?<![a-z])(?:kisi|misafir) sayisi ?[:=]? ?(\d{1,3})(?!\d)/u;
const CHILDREN = /^ ?(?:,|ve|\+)? ?(\d{1,2}) ?cocuk/u;
const REFERENCE =
  /(?<![a-z])(?:rezervasyon|onay|referans|konfirmasyon|booking|pnr)(?: ?(?:no|numara(?:si|niz)?|kod(?:u|unuz)?|number|id)(?![a-z]))? ?[:#=]+ ?#?([a-z0-9][a-z0-9-]{3,39})(?![a-z0-9])/gu;

export function parseBookingText(raw: string, ctx: BookingContext): Draft {
  // Boşluk türleri tek boşluğa eşlenir; satır sonu ayırıcı olarak kalır. Uzunluk değişmez: konumlar asıl metinle aynıdır.
  const source = raw.normalize('NFC').replace(/[^\S\n]/gu, ' ');
  const text = fold(source);
  const draft: Draft = {
    status: null, checkIn: null, checkOut: null, guests: null, totalKurus: null, depositKurus: null, depositDueOn: null, freeCancelUntil: null, reference: null, evidence: [], warnings: [],
  };
  const cite = (field: Field, span: Span): void => {
    const snippet = source.slice(span.at, Math.min(span.end, span.at + SNIPPET)).trim();
    draft.evidence.push({ field, snippet });
  };
  /** Etiket ile değeri birlikte gösteren parça; uzunsa yalnız değer. */
  const joined = (a: Span, b: Span): Span => {
    const span = { at: Math.min(a.at, b.at), end: Math.max(a.end, b.end) };
    return span.end - span.at <= SNIPPET ? span : b;
  };

  const dates = findDates(text, ctx.startDate);
  const dateLabels = labels(text, DATE_LABELS);
  const range = dates.find((d) => d.until !== undefined);
  if (range?.until !== undefined && range.until > range.date) {
    draft.checkIn = range.date;
    draft.checkOut = range.until;
    cite('checkIn', range);
    cite('checkOut', range);
  }
  for (const d of dates) {
    if (d.until !== undefined) continue;
    for (const label of around(text, d, dateLabels)) {
      if (draft[label.kind] !== null) continue;
      // "Kaporanız 3 Mayıs'ta alındı": ödeme günüdür, son gün değil.
      if (label.kind === 'depositDueOn' && PAID_AFTER.test(text.slice(d.end))) break;
      draft[label.kind] = d.date;
      cite(label.kind, joined(label, d));
      break;
    }
  }
  // Giriş ve çıkış birbirini tutmuyorsa hangisinin doğru olduğu bilinmez: çıkış boş kalır.
  if (draft.checkIn !== null && draft.checkOut !== null && draft.checkOut < draft.checkIn) {
    draft.checkOut = null;
    draft.evidence = draft.evidence.filter((e) => e.field !== 'checkOut');
  }

  const moneyLabels = labels(text, MONEY_LABELS);
  for (const m of findMoney(text)) {
    const label = around(text, m, moneyLabels)[0];
    if (label === undefined || label.kind === 'other' || draft[label.kind] !== null) continue;
    draft[label.kind] = m.kurus;
    cite(label.kind, joined(label, m));
  }

  const guests = GUESTS.exec(text);
  if (guests) {
    const end = guests.index + guests[0].length;
    const children = CHILDREN.exec(text.slice(end));
    const count = Number(guests[1] ?? guests[2]) + Number(children?.[1] ?? 0);
    if (count >= 1 && count <= 200) {
      draft.guests = count;
      cite('guests', { at: guests.index, end: end + (children?.[0].length ?? 0) });
    }
  }

  for (const m of text.matchAll(REFERENCE)) {
    const code = m[1] ?? '';
    // Rakamsız sözcük numara değildir ("Onay: bekleniyor"); tarih de değildir.
    if (!/\d/u.test(code) || /^20\d\d-\d\d-\d\d$/u.test(code)) continue;
    const at = m.index + m[0].length - code.length;
    draft.reference = source.slice(at, at + code.length);
    cite('reference', { at: m.index, end: m.index + m[0].length });
    break;
  }

  for (const [status, pattern] of STATUS) {
    const m = pattern.exec(text);
    if (!m) continue;
    draft.status = status;
    cite('status', { at: m.index, end: m.index + m[0].length });
    break;
  }

  draft.warnings = warningsOf(draft, text, ctx);
  return draft;
}

function warningsOf(d: Draft, text: string, ctx: BookingContext): Warning[] {
  if (d.evidence.length === 0) return ['nothing_found'];
  const out: Warning[] = [];
  if ((d.checkIn !== null && d.checkIn !== ctx.startDate) || (d.checkOut !== null && d.checkOut !== ctx.endDate)) out.push('dates_differ');
  if (d.guests !== null && d.guests !== ctx.going) out.push('guests_differ');
  const name = fold(ctx.placeName.normalize('NFC')).replace(/[^a-z0-9]+/gu, ' ').trim();
  if (name !== '' && !text.replace(/[^a-z0-9]+/gu, ' ').includes(name)) out.push('place_not_mentioned');
  if (d.depositKurus !== null && d.totalKurus !== null && d.depositKurus > d.totalKurus) out.push('deposit_over_total');
  if ([d.checkIn, d.depositDueOn, d.freeCancelUntil].some((x) => x !== null && x < ctx.today)) out.push('date_in_past');
  return out;
}
