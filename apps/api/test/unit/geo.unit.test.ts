// Çıkış noktası yuvarlama, ilçe arama parametreleri ve kayıtlı çıkış noktası etiketi (GEO-01; RAD-02, İL-10).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellFromPoint, cellFromStored } from '../../src/modules/geo/cells.js';
import { parseDistrictSearch } from '../../src/modules/geo/district-query.js';
import { escapeLike } from '../../src/platform/search-text.js';
import { normalizeLabel } from '../../src/modules/identity/saved-origins.js';

/** Haversine; metre. */
function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

test('nokta H3 r8 hücresine yuvarlanır: biçim veritabanı CHECK\'iyle aynı; merkez girdiden farklı ve yakın', () => {
  const input = { lat: 40.9903, lon: 29.0287 };
  const cell = cellFromPoint(input.lat, input.lon);
  assert.ok(cell);
  assert.match(cell.id, /^[0-9a-f]{15}$/);
  const stored = BigInt(cell.stored);
  assert.equal((stored >> 59n) & 15n, 1n, 'mod = hücre');
  assert.equal((stored >> 52n) & 15n, 8n, 'çözünürlük = 8');
  assert.equal(stored.toString(16), cell.id);
  assert.notDeepEqual({ lat: cell.lat, lon: cell.lon }, input);
  // r8 hücresinde merkeze en uzak nokta yaklaşık bir kenar (~0,53 km; 41 §6).
  assert.ok(distanceM(input, cell) < 700, `${distanceM(input, cell)} m`);
  // Aynı hücredeki iki nokta aynı çıkış noktasını verir.
  const near = cellFromPoint(cell.lat + 0.0005, cell.lon);
  assert.equal(near?.id, cell.id);
});

test('Türkiye kutusu dışı ya da sayı olmayan girdi hücreye çevrilmez', () => {
  for (const [lat, lon] of [[35.4, 30], [42.6, 30], [40, 25.4], [40, 45.1], [Number.NaN, 30], [40, Number.POSITIVE_INFINITY]] as const) {
    assert.equal(cellFromPoint(lat, lon), null, `${lat},${lon}`);
  }
});

test('saklanan hücre geri çözülür; bozuk değer sessizce nokta üretmez', () => {
  const cell = cellFromPoint(40.765, 29.94);
  assert.ok(cell);
  assert.deepEqual(cellFromStored(cell.stored), cell);
  assert.throws(() => cellFromStored('0'));
  assert.throws(() => cellFromStored('12345'));
  const r9 = BigInt(cell.stored) & ~(15n << 52n) | (9n << 52n);
  assert.throws(() => cellFromStored(r9));
});

test('ilçe araması: q zorunlu, 2–60 karakter, NFC ve tek boşluk; denetim karakteri reddedilir', () => {
  assert.deepEqual(parseDistrictSearch({}).errors.map((e) => [e.pointer, e.code]), [['#/query/q', 'required']]);
  assert.deepEqual(parseDistrictSearch({ q: '  a ' }).errors.map((e) => e.code), ['min_length']);
  assert.deepEqual(parseDistrictSearch({ q: 'x'.repeat(61) }).errors.map((e) => e.code), ['max_length']);
  assert.deepEqual(parseDistrictSearch({ q: 'kad\u0007' }).errors.map((e) => e.code), ['format']);
  assert.deepEqual(parseDistrictSearch({ q: 'kad\u202E' }).errors.map((e) => e.code), ['format']);
  const ok = parseDistrictSearch({ q: '  Kadıko\u0308y   İstanbul ' });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.search, { q: 'Kadıköy İstanbul', limit: 20 });
  assert.equal(parseDistrictSearch({ q: 'ka', limit: '5' }).search.limit, 5);
  assert.deepEqual(parseDistrictSearch({ q: 'ka', limit: '0' }).errors.map((e) => e.code), ['min']);
  assert.deepEqual(parseDistrictSearch({ q: 'ka', limit: '101' }).errors.map((e) => e.code), ['max']);
  assert.deepEqual(parseDistrictSearch({ q: 'ka', limit: '5x' }).errors.map((e) => e.code), ['type']);
  assert.deepEqual(parseDistrictSearch({ q: ['ka', 'kb'] }).errors.map((e) => e.code), ['required']);
});

test('LIKE joker karakterleri kaçırılır', () => {
  assert.equal(escapeLike('a%b_c\\d'), 'a\\%b\\_c\\\\d');
});

test('kayıtlı çıkış noktası adı: NFC, kırpma, tek boşluk; boş, 30+ ve denetim karakteri reddedilir', () => {
  assert.deepEqual(normalizeLabel('  Ev   annem  '), { ok: true, value: 'Ev annem' });
  assert.deepEqual(normalizeLabel('Ko\u0308y'), { ok: true, value: 'Köy' });
  const cases: [string, string][] = [
    ['   ', 'min_length'],
    ['x'.repeat(31), 'max_length'],
    ['Ev\u0007', 'format'],
    ['Ev\nİş', 'format'],
    ['Ev\u2066', 'format'],
  ];
  for (const [raw, code] of cases) {
    const r = normalizeLabel(raw);
    assert.equal(r.ok, false, raw);
    if (!r.ok) {
      assert.equal(r.error.code, code);
      assert.equal(r.error.pointer, '/label');
    }
  }
  assert.equal(normalizeLabel('ğ'.repeat(30)).ok, true, 'sınır kod noktasıyla sayılır');
});
