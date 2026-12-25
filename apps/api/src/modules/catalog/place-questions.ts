// Tesis soru-cevabı (AI-06, G-22; 42 §5 ilkesi: yanıt yalnız kayıttan). Kural tabanlıdır; dil modeli yok, metin üretilmez.
// - Soru sabit konu kümesine ayrılır (kelime kökü, sözcük başından). En çok dört konu; sıra sorudaki yere göre.
// - "Hayır" yalnız "yok" diye doğrulanmış bilgide. Kayıtta olmayan bilgi `unknown`dur: yok sayılmaz (RAD-04 AC2).
// - Her yanıt kaynağını ve doğrulama gününü taşır. Fiyat, tesis sayfasıyla aynı tazelik kuralından geçer (PLC-02 AC2).
// - Serbest metin kullanıcıya geri yazılmaz, saklanmaz ve loglanmaz (LOG-02); metnin içindeki yönergeler etkisizdir (AI-01).
import type { Schemas } from '@travel/contract';
import { fold } from '../../platform/turkish.js';
import type { BookingPolicyRow } from './place-view.js';

export type Topic = Schemas['PlaceQuestionTopic'];
type Answer = Schemas['PlaceAnswer'];
type Detail = Schemas['PlaceDetail'];

export const MAX_TOPICS = 4;
export const QUESTION_NOTE = 'Yanıtlar yalnız doğrulanmış tesis bilgisinden, kurallarla hazırlanır. Karar vermeden önce tesisle teyit et.';
export const UNKNOWN_TEXT = 'Bu bilgi kayıtlarımızda yok. Tesise sor.';

interface TopicRule {
  label: string;
  /** Katlanmış metinde sözcük başı kökleri; sonundaki boşluk "sözcük burada biter" demektir ("dus " ≠ "dusunuyorum"). */
  words: readonly string[];
  /** Tek etiketle yanıtlanan konu: "var" ve "yok" cümleleri. */
  tag?: { code: string; yes: string; no: string };
}

// Sıra önemlidir: aynı sözcük iki konuya uyuyorsa ilk konu alır (ör. "iptal" fiyattan önce).
export const TOPICS: Record<Topic, TopicRule> = {
  pets: { label: 'Evcil hayvan', words: ['kopek', 'kopeg', 'kedi', 'evcil', 'hayvan', 'patili'] },
  kids: { label: 'Çocuk', words: ['cocuk', 'cocug', 'bebek', 'bebeg'], tag: { code: 'kids', yes: 'Çocuklu aileler için uygun.', no: 'Çocuklu aileler için uygun değil.' } },
  accessible: { label: 'Erişilebilirlik', words: ['engelli', 'tekerlekli', 'erisilebilir', 'rampa'], tag: { code: 'accessible', yes: 'Erişilebilir.', no: 'Erişilebilir değil.' } },
  parking: { label: 'Otopark', words: ['otopark', 'park yer', 'arac park', 'araba park', 'arabam', 'parking'], tag: { code: 'parking', yes: 'Otopark var.', no: 'Otopark yok.' } },
  breakfast: { label: 'Kahvaltı', words: ['kahvalti'], tag: { code: 'breakfast', yes: 'Kahvaltı fiyata dahil.', no: 'Kahvaltı fiyata dahil değil.' } },
  kitchen: { label: 'Mutfak', words: ['mutfak', 'mutfag', 'ocak var', 'buzdolab', 'yemek yap'], tag: { code: 'kitchen', yes: 'Mutfak var.', no: 'Mutfak yok.' } },
  vegetarian: { label: 'Vejetaryen', words: ['vejetaryen', 'vegan'], tag: { code: 'vegetarian', yes: 'Vejetaryen seçenek var.', no: 'Vejetaryen seçenek yok.' } },
  pool: { label: 'Havuz', words: ['havuz'], tag: { code: 'pool', yes: 'Havuz var.', no: 'Havuz yok.' } },
  hot_tub: { label: 'Jakuzi', words: ['jakuzi', 'jacuzzi'], tag: { code: 'hot_tub', yes: 'Jakuzi var.', no: 'Jakuzi yok.' } },
  fireplace: { label: 'Şömine', words: ['somine', 'soba'], tag: { code: 'fireplace', yes: 'Şömine var.', no: 'Şömine yok.' } },
  bbq: { label: 'Mangal', words: ['mangal', 'barbeku', 'barbecue'], tag: { code: 'bbq', yes: 'Mangal yapılabiliyor.', no: 'Mangal yapılamıyor.' } },
  campfire: { label: 'Ateş yakma', words: ['ates', 'kamp ates'], tag: { code: 'campfire', yes: 'Ateş yakılabiliyor; ilçedeki orman yasağını ayrıca kontrol et.', no: 'Ateş yakılamıyor.' } },
  tent: { label: 'Çadır', words: ['cadir'], tag: { code: 'tent_pitch', yes: 'Çadır alanı var.', no: 'Çadır alanı yok.' } },
  caravan: { label: 'Karavan', words: ['karavan'], tag: { code: 'caravan', yes: 'Karavan kabul ediyor.', no: 'Karavan kabul etmiyor.' } },
  electricity: { label: 'Elektrik', words: ['elektrig', 'elektrik', 'priz'], tag: { code: 'electricity', yes: 'Elektrik var.', no: 'Elektrik yok.' } },
  shower_wc: { label: 'Duş ve tuvalet', words: ['dus ', 'dusu ', 'dusa', 'duslar', 'tuvalet', 'wc', 'banyo'], tag: { code: 'shower_wc', yes: 'Duş ve tuvalet var.', no: 'Duş ve tuvalet yok.' } },
  waterside: { label: 'Su kenarı', words: ['deniz', 'gol ', 'gole ', 'golu', 'golde', 'nehir', 'dere ', 'derede', 'dereye', 'deresi', 'plaj', 'sahil', 'su kenar', 'yuzme', 'yuzul'] },
  activities: { label: 'Aktiviteler', words: ['aktivite', 'etkinlik', 'etkinlig', 'ne yapilir', 'neler yap', 'bisiklet', 'yuruyus', 'parkur', 'tur '] },
  cancellation: { label: 'İptal', words: ['iptal', 'iade', 'vazgec'] },
  deposit: { label: 'Kapora', words: ['kapora', 'depozito', 'on odeme'] },
  payment: { label: 'Ödeme yolu', words: ['odeme yol', 'kredi kart', 'kartla', 'havale', 'nakit', 'taksit', 'pos '] },
  price: { label: 'Fiyat', words: ['fiyat', 'ucret', 'kac para', 'kac tl', 'ne kadar', 'kaca '] },
  capacity: { label: 'Kapasite', words: ['kac kisi', 'kisilik', 'kapasite', 'kac oda', 'kalabalik', 'sigar', 'yatak'] },
  opening: { label: 'Açık olduğu dönem', words: ['acik oldug', 'acik mi', 'acik misiniz', 'kapali', 'sezon', 'kisin ', 'yazin ', 'ne zaman acil', 'hangi ay'] },
  check_in: { label: 'Giriş ve çıkış saati', words: ['giris saat', 'cikis saat', 'check in', 'check-in', 'checkin', 'check out', 'check-out', 'kacta gir', 'kacta cik', 'saat kacta'] },
  contact: { label: 'İletişim', words: ['telefon', 'whatsapp', 'iletisim', 'numara', 'nasil ulas', 'instagram', 'web site'] },
  license: { label: 'Belge', words: ['belge', 'ruhsat', 'lisans', 'yasal mi', 'resmi mi'] },
  wifi: { label: 'İnternet', words: ['wifi', 'wi-fi', 'wi fi', 'internet', 'kablosuz', 'telefon cek'] },
  transport: { label: 'Ulaşım', words: ['nasil gidil', 'ulasim', 'otobus', 'servis', 'transfer', 'toplu tasima', 'taksi', 'yol nasil', 'yol bozuk'] },
  alcohol: { label: 'Alkol', words: ['alkol', 'icki', 'bira ', 'sarap', 'raki '] },
};

/** Kaydımızda alanı olmayan konular: yanıtı her zaman `unknown`; sayısı panelde eksik bilgiyi gösterir. */
export const NO_FIELD: ReadonlySet<Topic> = new Set(['wifi', 'check_in', 'payment', 'transport', 'alcohol']);

const ENTRIES = Object.entries(TOPICS) as [Topic, TopicRule][];
const PATTERNS = ENTRIES.map(([topic, r]) => [topic, new RegExp(`(?<![a-z0-9])(?:${r.words.join('|')})`, 'gu')] as const);

/** Sorudaki konular, geçtikleri sırayla. Aynı yer iki konuya sayılmaz ("telefon çekiyor mu" iletişim değildir). */
export function matchTopics(question: string): Topic[] {
  // Noktalama boşluk sayılır; böylece "duş?" ile "duş" aynıdır.
  const text = `${fold(question.normalize('NFC')).replace(/[^a-z0-9-]+/gu, ' ')} `;
  const found: { topic: Topic; at: number; end: number }[] = [];
  for (const [topic, pattern] of PATTERNS) {
    for (const m of text.matchAll(pattern)) found.push({ topic, at: m.index, end: m.index + m[0].length });
  }
  // Aynı yerde en uzun eşleşme kazanır.
  found.sort((a, b) => a.at - b.at || b.end - b.at - (a.end - a.at));
  const out: Topic[] = [];
  let covered = -1;
  for (const f of found) {
    if (f.at < covered) continue;
    covered = f.end;
    if (!out.includes(f.topic)) out.push(f.topic);
  }
  return out.slice(0, MAX_TOPICS);
}

export interface Facts {
  detail: Detail;
  policy: BookingPolicyRow | null;
  /** Yayındaki etiketlerin "var / yok" değeri ve gözlem anı. */
  tags: ReadonlyMap<string, { value: boolean; observedAt: Date }>;
  /** En yakın su (deniz, göl, nehir) ve uzaklığı. */
  water: { body: string; distanceM: number | null } | null;
}

const DAY_TYPES: Record<string, string> = { weekday: 'hafta içi', weekend: 'hafta sonu', holiday: 'bayram ve tatil', any: 'her gün' };
const BASIS: Record<string, string> = { per_unit_night: 'gecelik', per_person: 'kişi başı', per_person_night: 'kişi başı gecelik', per_group: 'grup' };
const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const WATERSIDE: [string, string][] = [['seaside', 'deniz kenarında'], ['lakeside', 'göl kenarında'], ['river', 'dere ya da nehir kenarında'], ['waterfall', 'şelale yakınında']];

const WATER: Record<string, string> = { sea: 'denize', lake: 'göle', river: 'nehre' };

const lira = (kurus: number): string => `${(kurus / 100).toLocaleString('tr-TR', { maximumFractionDigits: 2 })} TL`;
const dayMonth = (d: string): string => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const join = (parts: string[]): string => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} ve ${parts[parts.length - 1]}`);

type Body = Pick<Answer, 'status' | 'text' | 'source' | 'verifiedAt'>;
const unknown: Body = { status: 'unknown', text: UNKNOWN_TEXT, source: null, verifiedAt: null };
const record = (status: 'yes' | 'no' | 'info', text: string, at: Date | string | null): Body => ({
  status,
  text,
  source: 'place_record',
  verifiedAt: at instanceof Date ? at.toISOString() : at,
});

function pets({ detail }: Facts): Body {
  const p = detail.petPolicy ?? null;
  if (p === null || p.allowed === null) return unknown;
  if (!p.allowed) return record('no', 'Evcil hayvan kabul etmiyor.', p.verifiedAt ?? null);
  const limits = [
    ...(p.maxCount ? [`en çok ${p.maxCount}`] : []),
    ...(p.maxWeightKg ? [`${p.maxWeightKg} kg'a kadar`] : []),
    ...(p.feeKurus ? [`ücreti ${lira(p.feeKurus)}`] : []),
  ];
  return record('yes', `Evcil hayvan kabul ediyor${limits.length > 0 ? `; ${join(limits)}` : ''}.`, p.verifiedAt ?? null);
}

function byTag(f: Facts, tag: NonNullable<TopicRule['tag']>): Body {
  const fact = f.tags.get(tag.code);
  if (fact?.value === true) return record('yes', tag.yes, fact.observedAt);
  const units = f.detail.units.filter((u) => (u.tags as string[]).includes(tag.code)).map((u) => u.name);
  if (units.length > 0) return record('yes', `Bazı ünitelerde var: ${join(units.slice(0, 5))}.`, null);
  return fact === undefined ? unknown : record('no', tag.no, fact.observedAt);
}

function waterside(f: Facts): Body {
  const hits = WATERSIDE.filter(([code]) => f.tags.get(code)?.value === true);
  const name = f.water === null ? undefined : WATER[f.water.body];
  const metres = f.water?.distanceM ?? null;
  const near = name === undefined || metres === null ? null : `${name} uzaklığı ${metres.toLocaleString('tr-TR')} m`;
  if (hits.length === 0) return near === null ? unknown : record('info', `${near.replace(/^./u, (c) => c.toLocaleUpperCase('tr-TR'))}.`, null);
  return record('info', `Tesis ${join(hits.map(([, text]) => text))}${near === null ? '' : `; ${near}`}.`, f.tags.get(hits[0]?.[0] ?? '')?.observedAt ?? null);
}

function activities(f: Facts): Body {
  const names = f.detail.experiences.map((e) => e.name);
  return names.length === 0 ? unknown : record('info', `Tesisteki aktiviteler: ${join(names.slice(0, 6))}.`, null);
}

function price(f: Facts): Body {
  const all = [...f.detail.units.flatMap((u) => u.prices), ...f.detail.experiences.flatMap((e) => e.prices)];
  // 90 günü aşan tutar gösterilmez (PLC-02 AC2); 45 günü aşan "güncel olmayabilir" notuyla verilir.
  const shown = all.filter((p): p is typeof p & { amountKurus: number } => p.amountKurus !== null && p.amountKurus !== undefined && p.freshness !== 'hidden');
  if (shown.length === 0) return unknown;
  const basis = shown.some((p) => p.basis === 'per_unit_night') ? 'per_unit_night' : (shown[0]?.basis ?? '');
  const groups = new Map<string, number[]>();
  const same = shown.filter((p) => p.basis === basis);
  for (const p of same) groups.set(p.dayType, [...(groups.get(p.dayType) ?? []), p.amountKurus]);
  const parts = [...groups].map(([day, v]) => {
    const [lo, hi] = [Math.min(...v), Math.max(...v)];
    return `${DAY_TYPES[day] ?? day} ${lo === hi ? lira(lo) : `${lira(lo)} – ${lira(hi)}`}`;
  });
  const oldest = same.map((p) => p.observedAt).sort()[0] ?? null;
  const stale = same.some((p) => p.freshness === 'stale') ? ' Fiyat güncel olmayabilir.' : '';
  return { status: 'info', text: `${BASIS[basis] ?? 'fiyat'}: ${parts.join('; ')}.${stale}`.replace(/^./u, (c) => c.toLocaleUpperCase('tr-TR')), source: 'price_observation', verifiedAt: oldest };
}

function deposit({ policy }: Facts): Body {
  if (policy === null || policy.deposit_percent === null) return unknown;
  if (policy.deposit_percent === 0) return record('no', 'Kapora istemiyor.', null);
  const due = policy.deposit_due_days === null ? '' : policy.deposit_due_days === 0 ? '; giriş gününe kadar' : `; girişten en geç ${policy.deposit_due_days} gün önce`;
  return record('yes', `Kapora yüzde ${policy.deposit_percent}${due}.`, null);
}

function cancellation({ policy }: Facts): Body {
  const days = policy?.free_cancellation_days ?? null;
  if (days === null) return unknown;
  return record('info', days === 0 ? 'Giriş gününe kadar ücretsiz iptal.' : `Girişten ${days} gün öncesine kadar ücretsiz iptal.`, null);
}

function capacity({ detail }: Facts): Body {
  const units = detail.units.map((u) => `${u.name} ${u.capacityAdults + (u.capacityChildren ?? 0)} kişi${u.count > 1 ? ` (${u.count} adet)` : ''}`);
  const total = detail.capacityTotal ? [`Toplam ${detail.capacityTotal} kişi`] : [];
  if (units.length === 0 && total.length === 0) return unknown;
  return record('info', `${[...total, ...units.slice(0, 6)].join('; ')}.`, null);
}

function opening({ detail }: Facts): Body {
  const open = detail.seasons.filter((s) => s.state === 'open');
  const closed = detail.seasons.filter((s) => s.state !== 'open');
  const span = (s: { from: string; to: string }): string => `${dayMonth(s.from)} – ${dayMonth(s.to)}`;
  const parts = [...(open.length > 0 ? [`Açık: ${open.map(span).join(', ')}`] : []), ...(closed.length > 0 ? [`Kapalı: ${closed.map(span).join(', ')}`] : [])];
  if (parts.length === 0) return unknown;
  return record('info', `${parts.join('. ')}. Gitmeden önce tesisle teyit et.`, detail.seasons.map((s) => s.observedAt).sort()[0] ?? null);
}

function contact({ detail }: Facts): Body {
  const c = detail.contactChannels;
  if (c.length === 0) return unknown;
  return record('info', `${c.slice(0, 3).map((x) => `${x.label}: ${x.displayValue}`).join('; ')}.`, c.map((x) => x.verifiedAt).find((v) => v !== null) ?? null);
}

function license({ detail }: Facts): Body {
  const l = detail.license ?? null;
  if (l === null) return unknown;
  return { status: 'yes', text: `${l.licenseTypeLabel} var; numarası ${l.licenseNumber}.`, source: 'license_registry', verifiedAt: l.verifiedAt };
}

const ANSWERS: Partial<Record<Topic, (f: Facts) => Body>> = { pets, waterside, activities, price, deposit, cancellation, capacity, opening, contact, license };

export function answerTopic(topic: Topic, facts: Facts): Answer {
  const rule = TOPICS[topic];
  const body = NO_FIELD.has(topic) ? unknown : rule.tag ? byTag(facts, rule.tag) : (ANSWERS[topic]?.(facts) ?? unknown);
  return { topic, label: rule.label, ...body };
}

const SUGGESTED: readonly Topic[] = ['price', 'pets', 'opening', 'parking', 'breakfast', 'capacity', 'cancellation', 'contact'];

/** Bu tesiste yanıtı olan konular (soru anlaşılamadığında). */
export function suggestTopics(facts: Facts): { topic: Topic; label: string }[] {
  return SUGGESTED.filter((t) => answerTopic(t, facts).status !== 'unknown').slice(0, 6).map((topic) => ({ topic, label: TOPICS[topic].label }));
}
