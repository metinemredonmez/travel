// Katalog saf kuralları: tazelik eşikleri (PLC-02), kişi başı türetme, kart fiyat aralığı, belge zorunluluğu
// (PLC-01 AC1), tazelik uyarıları (Ek A.6), sorgu ayrıştırma (INP-01) ve imzalı imleç (43-api §Sayfalama).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cursorBinding, INVALID_CURSOR, parsePlaceListQuery } from '../../src/modules/catalog/place-query.js';
import {
  cardPrice,
  type ContactRow,
  type DetailParts,
  DISCLAIMER,
  formatPhone,
  freshness,
  type PlaceRow,
  placeWarnings,
  type PriceRow,
  toCard,
  toContacts,
  toDetail,
  toPrice,
} from '../../src/modules/catalog/place-view.js';
import { CursorCodec } from '../../src/platform/cursor.js';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const NO_LINKS = { channelRedirects: new Map<string, string>(), links: [] };
const id = (n: number): string => `01900000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

function contact(over: Partial<ContactRow> = {}): ContactRow {
  return {
    id: id(0x1301),
    type: 'whatsapp',
    value: '+900000000001',
    is_primary: false,
    display_order: 0,
    verified_at: new Date('2026-12-01T12:00:00.000Z'),
    ...over,
  };
}
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function place(overrides: Partial<PlaceRow> = {}): PlaceRow {
  return {
    id: '01900000-0000-7000-8000-000000000f01',
    region_id: '01900000-0000-7000-8000-000000000e01',
    category: 'accommodation',
    subtype: 'bungalow',
    name: '[TEST] Bungalov',
    description: null,
    lat: 40.7,
    lon: 30.3,
    district_name: 'Sapanca',
    pet_allowed: true,
    pet_max_count: 1,
    pet_max_weight_kg: 15,
    pet_fee_kurus: '11100',
    pet_notes: null,
    pet_policy_observed_at: daysAgo(10),
    capacity_total: 10,
    license_type: 'tourism_operation',
    license_number: 'SYN-1',
    license_verified_at: daysAgo(10),
    ...overrides,
  };
}

function price(overrides: Partial<PriceRow> = {}): PriceRow {
  return {
    place_id: '01900000-0000-7000-8000-000000000f01',
    subject_type: 'unit',
    unit_id: '01900000-0000-7000-8000-000000001101',
    experience_id: null,
    amount_kurus: '333300',
    basis: 'per_unit_night',
    day_type: 'weekday',
    valid_from: '2026-08-01',
    valid_to: '2027-08-01',
    observed_at: daysAgo(10),
    source: 'phone',
    age_days: 10,
    display_allowed: true,
    ...overrides,
  };
}

test('tazelik: 44 gün taze, 45 gün eski, 90+ gün gizli (PLC-02 AC2)', () => {
  assert.equal(freshness({ age_days: 44, display_allowed: true }), 'fresh');
  assert.equal(freshness({ age_days: 45, display_allowed: true }), 'stale');
  assert.equal(freshness({ age_days: 89, display_allowed: true }), 'stale');
  assert.equal(freshness({ age_days: 90, display_allowed: false }), 'hidden');
});

test('fiyat: gizli gözlemde tutar ve kişi başı yok; kişi başı yetişkin kapasitesine bölünüp yukarı yuvarlanır', () => {
  const fresh = toPrice(price(), 4);
  assert.equal(fresh.amountKurus, 333_300);
  assert.equal(fresh.perPersonDerived, 83_325);
  assert.equal(toPrice(price({ amount_kurus: '100001' }), 4).perPersonDerived, 25_001);
  assert.equal(fresh.validFrom, '2026-08-01');
  assert.equal(fresh.observedAt, daysAgo(10).toISOString());
  // Görünüm tutarı NULL döndürse bile eşleme 90 gün kuralını kendi de uygular.
  const hidden = toPrice(price({ age_days: 100, display_allowed: false, amount_kurus: '333300' }), 4);
  assert.deepEqual([hidden.freshness, hidden.amountKurus, hidden.perPersonDerived], ['hidden', null, null]);
  // Kişi başı fiyat zaten kişi başıdır; türetilmez.
  assert.equal(toPrice(price({ basis: 'per_person', unit_id: null }), null).perPersonDerived, null);
  assert.throws(() => toPrice(price({ amount_kurus: '-1' }), 4), /Geçersiz kuruş/);
});

test('kart fiyat aralığı: bazlar karışmaz, gizli gözlem girmez, gözlem tarihi en eskisi', () => {
  const r = cardPrice('accommodation', [
    price({ amount_kurus: '333300', observed_at: daysAgo(10) }),
    price({ amount_kurus: '444400', observed_at: daysAgo(50), age_days: 50 }),
    price({ amount_kurus: null, observed_at: daysAgo(100), age_days: 100, display_allowed: false }),
    price({ amount_kurus: '1000', basis: 'per_group' }),
  ]);
  assert.deepEqual(r.range, { minKurus: 333_300, maxKurus: 444_400, currency: 'TRY' });
  assert.equal(r.observedAt, daysAgo(50).toISOString());
  assert.deepEqual(cardPrice('food', [price()]), { range: null, observedAt: null });
  assert.deepEqual(cardPrice('accommodation', []), { range: null, observedAt: null });
});

test('kart: konaklamada belge alanı eksikse kart üretilmez; diğer kategoride belge null (PLC-01 AC1)', () => {
  assert.equal(toCard(place({ license_number: null }), [], []), null);
  assert.equal(toCard(place({ license_verified_at: null }), [], []), null);
  const card = toCard(place(), ['lakeside'], [price()]);
  assert.equal(card?.license?.licenseTypeLabel, 'Turizm İşletmesi Belgesi');
  assert.equal(card?.license?.statement, 'KTB kayıtlarından doğrulandı');
  assert.equal(card?.petPolicy?.feeKurus, 11_100);
  const activity = toCard(place({ category: 'activity', subtype: 'atv', license_type: null, license_number: null, license_verified_at: null, pet_allowed: null }), [], []);
  assert.equal(activity?.license, null);
  assert.equal(activity?.petPolicy, null);
});

test('fotoğraf: kapak kartta, hepsi ayrıntıda; adres yalnız kimlik ve boy taşır (PLC-01 AC3, FIL-04)', () => {
  const photo = (n: number, credit: string | null) => ({ place_id: place().id, media_id: `01900000-0000-7000-8000-00000000900${n}`, width: 4000, height: 3000, alt_text: `Foto ${n}`, credit });
  const cover = toCard(place(), [], [], photo(1, 'Foto: tesis'))?.heroMedia;
  assert.deepEqual(cover, {
    id: '01900000-0000-7000-8000-000000009001', url: '/v1/photos/01900000-0000-7000-8000-000000009001/large', thumbUrl: '/v1/photos/01900000-0000-7000-8000-000000009001/small',
    width: 4000, height: 3000, alt: 'Foto 1', credit: 'Foto: tesis',
  });
  assert.equal(toCard(place(), [], [])?.heroMedia, null);
  const parts: DetailParts = { tags: [], units: [], experiences: [], prices: [], seasons: [], contacts: [], links: NO_LINKS, bookingPolicy: null, photos: [photo(1, null), photo(2, null)] };
  const detail = toDetail(place(), parts, NOW);
  assert.deepEqual([detail?.heroMedia?.alt, detail?.media.map((m) => m.alt)], ['Foto 1', ['Foto 1', 'Foto 2']]);
});

test('uyarılar: eski/gizli fiyat, bilinmeyen evcil politikası, doğrulanmamış açıklık (Ek A.6)', () => {
  const parts: DetailParts = {
    tags: [],
    units: [],
    experiences: [],
    prices: [price({ age_days: 50 }), price({ age_days: 100, display_allowed: false, amount_kurus: null })],
    seasons: [],
    contacts: [],
    links: NO_LINKS,
    bookingPolicy: null,
    photos: [],
  };
  const codes = (p: PlaceRow, ps: DetailParts = parts) => placeWarnings(p, ps, NOW).map((w) => w.code);
  assert.deepEqual(codes(place({ pet_allowed: null })), ['price_stale', 'price_hidden', 'pet_policy_unverified', 'opening_unverified']);
  const season = { subject_type: 'place', starts_on: '2026-01-01', ends_on: '2026-12-31', recurring_yearly: true, state: 'open' };
  const current = { ...parts, prices: [price()], seasons: [{ ...season, observed_at: daysAgo(89) }] };
  assert.deepEqual(codes(place(), current), []);
  assert.deepEqual(codes(place(), { ...current, seasons: [{ ...season, observed_at: daysAgo(90) }] }), ['opening_unverified']);
  assert.deepEqual(codes(place({ pet_policy_observed_at: daysAgo(180) }), current), ['pet_policy_unverified']);
  // Doğa noktasında açıklık uyarısı yok; konaklama dışında evcil uyarısı yok.
  assert.deepEqual(codes(place({ category: 'poi', pet_allowed: null }), { ...parts, prices: [] }), []);
});

test('ayrıntı: ünite fiyatları gün tipine göre sıralı; sabit beyan; bağlantı yoksa iletişim düz metin, medya boş', () => {
  const unit = { id: '01900000-0000-7000-8000-000000001101', name: 'ü', unit_type: 'bungalow', capacity_adults: 2, capacity_children: 0, count: 1 };
  const detail = toDetail(
    place(),
    {
      tags: ['lakeside'],
      units: [{ row: unit, tags: ['fireplace'] }],
      experiences: [],
      prices: [price({ day_type: 'any' }), price({ day_type: 'weekend' }), price({ day_type: 'weekday' })],
      seasons: [],
      contacts: [contact({ type: 'website', value: 'https://ornek.test/' })],
      links: NO_LINKS,
      bookingPolicy: { deposit_percent: 30, deposit_due_days: 7, free_cancellation_days: null },
      photos: [],
    },
    NOW,
  );
  assert.deepEqual(detail?.units[0]?.prices.map((p) => p.dayType), ['weekday', 'weekend', 'any']);
  assert.equal(detail?.units[0]?.prices[0]?.perPersonDerived, 166_650);
  assert.equal(detail?.disclaimer, DISCLAIMER);
  assert.deepEqual(detail?.bookingPolicy, { depositPercent: 30, depositDueDays: 7, freeCancellationDays: null });
  // İzinli bağlantısı olmayan web sitesi bağlantıya dönüşmez (EXT-01).
  assert.deepEqual(detail?.contactChannels.map((c) => [c.displayValue, c.redirectUrl]), [['ornek.test', null]]);
  assert.deepEqual([detail?.outboundLinks, detail?.media], [[], []]);
});

test('iletişim kanalları: sıra, etiket, gösterim; telefon tel:, diğerleri yalnız /r; e-posta gösterilmez (PLC-03)', () => {
  const rows: ContactRow[] = [
    contact({ id: id(5), type: 'email', value: 'tesis@ornek.test', display_order: 0 }),
    contact({ id: id(4), type: 'instagram', value: 'ornek.tesis', display_order: 3 }),
    contact({ id: id(3), type: 'website', value: 'https://ornek.test/', display_order: 2 }),
    contact({ id: id(2), type: 'phone', value: '+905321234567', display_order: 1, is_primary: true }),
    contact({ id: id(1), type: 'whatsapp', value: '+905321234567', display_order: 0, is_primary: true }),
    contact({ id: id(6), type: 'phone', value: '+4930123456', display_order: 1 }),
  ];
  const redirects = new Map([
    [id(1), '/r/wa'],
    [id(3), '/r/web'],
    [id(4), '/r/ig'],
    [id(2), '/r/kullanilmaz'],
  ]);
  const out = toContacts(rows, redirects);
  assert.deepEqual(
    out.map((c) => [c.type, c.label, c.displayValue, c.redirectUrl]),
    [
      ['whatsapp', 'WhatsApp', '+90 532 123 45 67', '/r/wa'],
      ['phone', 'Telefon', '+90 532 123 45 67', 'tel:+905321234567'],
      ['phone', 'Telefon', '+4930123456', 'tel:+4930123456'],
      ['website', 'Web sitesi', 'ornek.test', '/r/web'],
      ['instagram', 'Instagram', '@ornek.tesis', '/r/ig'],
    ],
  );
  assert.equal(out[0]?.verifiedAt, '2026-12-01T12:00:00.000Z');
  assert.equal(formatPhone('+905321234567'), '+90 532 123 45 67');
  // Bağlantısı olmayan WhatsApp düz metin kalır.
  assert.equal(toContacts([rows[4] as ContactRow], new Map())[0]?.redirectUrl, null);
});

test('liste sorgusu: kapalı liste, sınırlar, etiket tekilleştirme ve sıralama (INP-01)', () => {
  const known = new Set(['lakeside', 'quiet']);
  const ok = parsePlaceListQuery({ tag: 'quiet,lakeside,quiet', limit: '5', sort: '-verifiedAt', category: 'food' }, known);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.query, { q: null, regionId: null, category: 'food', tags: ['lakeside', 'quiet'], sort: '-verifiedAt', cursor: null, limit: 5 });
  assert.equal(parsePlaceListQuery({}, null).query.limit, 20);
  const bad = parsePlaceListQuery(
    { regionId: '01900000-0000-4000-8000-000000000e01', category: 'hotel', tag: 'Lakeside', sort: 'name,id', limit: '101', cursor: '' },
    known,
  );
  assert.deepEqual(
    bad.errors.map((e) => [e.pointer, e.code]),
    [
      ['#/query/regionId', 'format'],
      ['#/query/category', 'enum'],
      ['#/query/tag', 'pattern'],
      ['#/query/sort', 'enum'],
      ['#/query/cursor', 'min_length'],
      ['#/query/limit', 'max'],
    ],
  );
  assert.deepEqual(parsePlaceListQuery({ tag: 'a,b,c,d,e,f,g,h,i' }, known).errors.map((e) => e.code), ['pattern']);
  assert.deepEqual(parsePlaceListQuery({ tag: 'unknown' }, known).errors.map((e) => e.code), ['enum']);
  // Ad araması: boşluk sadeleşir, tek harf ve denetim karakteri reddedilir; arama imleç bağına girer.
  assert.equal(parsePlaceListQuery({ q: '  göl   evi ' }, known).query.q, 'göl evi');
  assert.deepEqual(parsePlaceListQuery({ q: 'g' }, known).errors.map((e) => [e.pointer, e.code]), [['#/query/q', 'min_length']]);
  assert.deepEqual(parsePlaceListQuery({ q: 'gö\u0000l' }, known).errors.map((e) => e.code), ['format']);
  assert.notEqual(cursorBinding(parsePlaceListQuery({ q: 'göl' }, known).query), cursorBinding(parsePlaceListQuery({}, known).query));
  assert.deepEqual(parsePlaceListQuery({ limit: '0' }, known).errors.map((e) => e.code), ['min']);
  assert.deepEqual(parsePlaceListQuery({ limit: '1.5' }, known).errors.map((e) => e.code), ['type']);
  // Etiket sırası imleç bağını değiştirmez.
  const a = parsePlaceListQuery({ tag: 'quiet,lakeside' }, known).query;
  const b = parsePlaceListQuery({ tag: 'lakeside,quiet' }, known).query;
  assert.equal(cursorBinding(a), cursorBinding(b));
});

test('imleç: imzalı, sorguya ve uca bağlı; değiştirilmiş ya da bozuk imleç reddedilir', () => {
  const codec = new CursorCodec('test-only-cursor-key-0123456789abcdef01');
  const cursor = codec.encode('listPlaces', 'q1', ['[TEST] Göl', '01900000-0000-7000-8000-000000000f01']);
  assert.ok(cursor.length <= 512);
  assert.deepEqual(codec.decode('listPlaces', 'q1', cursor), ['[TEST] Göl', '01900000-0000-7000-8000-000000000f01']);
  assert.equal(codec.decode('listPlaces', 'q2', cursor), null);
  assert.equal(codec.decode('listTrips', 'q1', cursor), null);
  assert.equal(new CursorCodec('another-key-0123456789abcdef0123456789').decode('listPlaces', 'q1', cursor), null);
  const [body, mac] = cursor.split('.') as [string, string];
  const forged = Buffer.from(JSON.stringify({ v: 1, k: ['A', '01900000-0000-7000-8000-000000000f01'] })).toString('base64url');
  assert.equal(codec.decode('listPlaces', 'q1', `${forged}.${mac}`), null);
  for (const junk of ['', '.', 'abc', `${body}.`, `${body}.${mac}.x`, `${body}.!!`, 'x'.repeat(600)]) {
    assert.equal(codec.decode('listPlaces', 'q1', junk), null, junk.slice(0, 20));
  }
  assert.equal(INVALID_CURSOR.pointer, '#/query/cursor');
});
