// Radar sorgusunun saf kuralları (RAD-A; PRD §4.1, Ek A.4; RAD-01 AC2–AC3, RAD-03 AC2, RAD-04 AC1):
// hazır hafta sonu seçimleri (Europe/Istanbul), açık zaman aralığı sınırları, kişi ve evcil hayvan kuralları,
// konaklama tutarlılığı, yinelenen etiket, varsayılanlar, anonim sonuç sınırı.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Schemas } from '@travel/contract';
import { normalizeQuery, resultCap } from '../../src/modules/radar/query.js';
import { localParts, nightsIn, resolveTimeWindow, zonedToUtc } from '../../src/modules/radar/time-window.js';

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

function windowOf(input: Parameters<typeof resolveTimeWindow>[0], now: number) {
  const r = resolveTimeWindow(input, now);
  if (!r.ok) throw new Error(`beklenmeyen hata: ${JSON.stringify(r.errors)}`);
  return { start: iso(r.window.start), end: iso(r.window.end), nights: r.window.nights };
}

function errorsOf(input: Parameters<typeof resolveTimeWindow>[0], now: number): [string, string][] {
  const r = resolveTimeWindow(input, now);
  if (r.ok) throw new Error('hata bekleniyordu');
  return r.errors.map((e) => [e.pointer, e.code]);
}

test('İstanbul saati: yerel gün ve haftanın günü; duvar saati → mutlak an; takvim gecesi', () => {
  assert.deepEqual(localParts(at('2026-12-18T21:30:00Z')), { date: '2026-12-19', weekday: 6, hour: 0, minute: 30, offsetMinutes: 180 });
  assert.equal(iso(zonedToUtc('2026-12-19', 9)), '2026-12-19T06:00:00.000Z');
  // Bitiş tam gece yarısıysa o gece sayılmaz; Cuma akşamı → Pazartesi akşamı 3 gece.
  assert.equal(nightsIn(at('2026-12-19T06:00:00Z'), at('2026-12-19T21:00:00Z')), 0);
  assert.equal(nightsIn(at('2026-12-19T06:00:00Z'), at('2026-12-20T16:00:00Z')), 1);
  assert.equal(nightsIn(at('2026-12-18T15:00:00Z'), at('2026-12-21T16:00:00Z')), 3);
});

test('hazır seçim: hafta içinde gelen hafta sonu; gelecek hafta sonu +7 gün; Cumartesi 09:00 – Pazar 19:00', () => {
  const wednesday = at('2026-12-16T07:00:00Z');
  assert.deepEqual(windowOf({ preset: 'this_weekend' }, wednesday), {
    start: '2026-12-19T06:00:00.000Z',
    end: '2026-12-20T16:00:00.000Z',
    nights: 1,
  });
  assert.deepEqual(windowOf({ preset: 'next_weekend' }, wednesday), {
    start: '2026-12-26T06:00:00.000Z',
    end: '2026-12-27T16:00:00.000Z',
    nights: 1,
  });
  // Cuma gece yarısından hemen önce (yerel 23:59) hâlâ yarınki Cumartesi.
  assert.equal(windowOf({ preset: 'this_weekend' }, at('2026-12-18T20:59:00Z')).start, '2026-12-19T06:00:00.000Z');
});

test('hazır seçim: başlamış hafta sonunda başlangıç sonraki tam saate çekilir; 4 saatten az kaldıysa 422', () => {
  // Cumartesi 10:30 → 11:00.
  assert.deepEqual(windowOf({ preset: 'this_weekend' }, at('2026-12-19T07:30:00Z')), {
    start: '2026-12-19T08:00:00.000Z',
    end: '2026-12-20T16:00:00.000Z',
    nights: 1,
  });
  // Pazar 08:00: dünkü Cumartesi'nin hafta sonu, gece kalmadı.
  assert.deepEqual(windowOf({ preset: 'this_weekend' }, at('2026-12-20T05:00:00Z')), {
    start: '2026-12-20T05:00:00.000Z',
    end: '2026-12-20T16:00:00.000Z',
    nights: 0,
  });
  // Pazar 15:00 tam 4 saat; 15:30'da başlangıç 16:00 olur, 3 saat kalır.
  assert.equal(windowOf({ preset: 'this_weekend' }, at('2026-12-20T12:00:00Z')).start, '2026-12-20T12:00:00.000Z');
  assert.deepEqual(errorsOf({ preset: 'this_weekend' }, at('2026-12-20T12:30:00Z')), [['/timeWindow/preset', 'window_passed']]);
  // Pazar günü "gelecek hafta sonu" 6 gün sonraki Cumartesi.
  assert.equal(windowOf({ preset: 'next_weekend' }, at('2026-12-20T12:30:00Z')).start, '2026-12-26T06:00:00.000Z');
});

test('açık aralık: geçmiş (5 dk pay), 60 gün sınırı, en az 4 saat, en çok 3 gece, biçim; saniyeler atılır', () => {
  const now = at('2026-12-16T07:00:00Z');
  assert.deepEqual(windowOf({ start: '2026-12-16T06:56:00Z', end: '2026-12-16T11:00:00Z' }, now), {
    start: '2026-12-16T06:56:00.000Z',
    end: '2026-12-16T11:00:00.000Z',
    nights: 0,
  });
  assert.deepEqual(errorsOf({ start: '2026-12-16T06:54:00Z', end: '2026-12-16T12:00:00Z' }, now), [['/timeWindow/start', 'min']]);
  // Yerel tarihle 60 gün: 14 Şubat 2027 izinli, 15 Şubat değil.
  assert.equal(windowOf({ start: '2027-02-14T06:00:00Z', end: '2027-02-14T16:00:00Z' }, now).nights, 0);
  assert.deepEqual(errorsOf({ start: '2027-02-15T06:00:00Z', end: '2027-02-15T16:00:00Z' }, now), [['/timeWindow/start', 'max']]);
  assert.deepEqual(errorsOf({ start: '2026-12-19T06:00:00Z', end: '2026-12-19T06:00:00Z' }, now), [['/timeWindow/end', 'invariant']]);
  assert.deepEqual(errorsOf({ start: '2026-12-19T06:00:00Z', end: '2026-12-19T09:59:00Z' }, now), [['/timeWindow/end', 'min']]);
  // Cuma 18:00 → Pazartesi 19:00 üç gece; Salı sabahı dört gece.
  assert.equal(windowOf({ start: '2026-12-18T15:00:00+00:00', end: '2026-12-21T19:00:00+03:00' }, now).nights, 3);
  assert.deepEqual(errorsOf({ start: '2026-12-18T15:00:00Z', end: '2026-12-22T07:00:00Z' }, now), [['/timeWindow/end', 'max']]);
  assert.deepEqual(errorsOf({ start: '2026-12-19', end: '2026-12-19T09:00:00' }, now), [
    ['/timeWindow/start', 'format'],
    ['/timeWindow/end', 'format'],
  ]);
  assert.equal(windowOf({ start: '2026-12-19T06:00:59.999Z', end: '2026-12-19T16:00:30Z' }, now).start, '2026-12-19T06:00:00.000Z');
});

const NOW = at('2026-12-16T07:00:00Z');
const base: Schemas['RadarQuery'] = {
  timeWindow: { preset: 'this_weekend' },
  origin: { districtId: '01938a00-0000-7000-8000-0000000000a1' },
  maxDriveMinutes: 120,
  party: { adults: 2 },
};

function normalized(input: Schemas['RadarQuery']) {
  const r = normalizeQuery(input, NOW);
  if (!r.ok) throw new Error(`beklenmeyen hata: ${JSON.stringify(r.errors)}`);
  return r.query;
}

function problems(input: Schemas['RadarQuery']): [string, string][] {
  const r = normalizeQuery(input, NOW);
  if (r.ok) throw new Error('hata bekleniyordu');
  return r.errors.map((e) => [e.pointer, e.code]);
}

test('sorgu: varsayılanlar; serbest metin normalize sorguya girmez', () => {
  const q = normalized({ ...base, vibe: { tags: [{ tag: 'lakeside', required: false }], freeText: 'sağlık durumum: …' } });
  assert.deepEqual(q, {
    window: { start: at('2026-12-19T06:00:00Z'), end: at('2026-12-20T16:00:00Z'), nights: 1 },
    maxDriveMinutes: 120,
    party: { adults: 2, children: 0, pets: { count: 0, size: null } },
    budget: null,
    stay: null,
    vibe: [{ tag: 'lakeside', required: false }],
    regionIds: [],
    limit: 8,
  });
  assert.ok(!JSON.stringify(q).includes('sağlık'));
});

test('sorgu: kişi toplamı, evcil hayvan boyutu, konaklama tutarlılığı, yinelenen etiket; hatalar birlikte döner', () => {
  assert.deepEqual(problems({ ...base, party: { adults: 15, children: 6 } }), [['/party', 'invariant']]);
  assert.deepEqual(problems({ ...base, party: { adults: 2, pets: { count: 1 } } }), [['/party/pets/size', 'required']]);
  assert.deepEqual(problems({ ...base, party: { adults: 2, pets: { count: 0, size: 'small' } } }), [['/party/pets/size', 'invariant']]);
  assert.deepEqual(problems({ ...base, stay: { type: 'overnight' } }), [['/stay/nights', 'required']]);
  // Cumartesi–Pazar tek gece; iki gece sığmaz.
  assert.deepEqual(problems({ ...base, stay: { type: 'overnight', nights: 2 } }), [['/stay/nights', 'invariant']]);
  assert.deepEqual(problems({ ...base, stay: { type: 'day_trip', nights: 1, accommodationTypes: ['bungalow'] } }), [
    ['/stay/nights', 'invariant'],
    ['/stay/accommodationTypes', 'invariant'],
  ]);
  assert.deepEqual(
    problems({
      ...base,
      vibe: {
        tags: [
          { tag: 'pet_friendly', required: true },
          { tag: 'pet_friendly', required: false },
        ],
      },
    }),
    [['/vibe/tags/1/tag', 'invariant']],
  );
  assert.deepEqual(
    problems({
      ...base,
      timeWindow: { start: '2026-12-16T00:00:00Z', end: '2026-12-16T10:00:00Z' },
      party: { adults: 20, children: 1, pets: { count: 2 } },
    }),
    [
      ['/timeWindow/start', 'min'],
      ['/party', 'invariant'],
      ['/party/pets/size', 'required'],
    ],
  );
});

test('sorgu: konaklama, bütçe ve bölge normalize edilir; günübirlik 0 gece', () => {
  const q = normalized({
    ...base,
    party: { adults: 6, children: 1, pets: { count: 1, size: 'medium' } },
    budget: { perPersonMaxKurus: 300_000, mode: 'flexible' },
    stay: { type: 'overnight', nights: 1, accommodationTypes: ['bungalow', 'glamping'] },
    regionIds: ['01938a00-0000-7000-8000-000000000001'],
    limit: 12,
  });
  assert.deepEqual(q.party, { adults: 6, children: 1, pets: { count: 1, size: 'medium' } });
  assert.deepEqual(q.budget, { perPersonMaxKurus: 300_000, mode: 'flexible' });
  assert.deepEqual(q.stay, { type: 'overnight', nights: 1, accommodationTypes: ['bungalow', 'glamping'] });
  assert.deepEqual(q.regionIds, ['01938a00-0000-7000-8000-000000000001']);
  assert.equal(q.limit, 12);
  assert.deepEqual(normalized({ ...base, stay: { type: 'day_trip' } }).stay, { type: 'day_trip', nights: 0, accommodationTypes: [] });
});

test('sonuç sınırı: anonim en çok 5 ve yanıtta bildirilir; kayıtlı kullanıcı istediği kadar (RAD-01 AC3)', () => {
  assert.deepEqual(resultCap(8, 5), { effective: 5, applied: 5 });
  assert.deepEqual(resultCap(5, 5), { effective: 5, applied: null });
  assert.deepEqual(resultCap(3, 5), { effective: 3, applied: null });
  assert.deepEqual(resultCap(20, null), { effective: 20, applied: null });
  assert.deepEqual(resultCap(8, 7), { effective: 7, applied: 7 }, 'sınır panelden gelir');
});
