// Tesis sayfası yardımcıları: sorgu beyaz listesi, sayfalama bağlantısı ve PLC-02 biçimleri.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlacesQuery, filterHref, formatDate, formatDay, formatKurus, formatRange, isPlaceId, nextPageHref, openOn, petSummary, viewHref, weekendDays } from './places.ts';

test('sorgu: bilinmeyen parametre düşer, boş değer "tümü", etiketler birleşip sıralanır', () => {
  const q = buildPlacesQuery({
    regionId: '01900000-0000-7000-8000-000000000e01',
    category: '',
    tag: ['quiet', 'lakeside,quiet', ' '],
    utm_source: 'x',
    limit: '1000',
  });
  assert.equal(q.invalid, false);
  assert.equal(q.api.toString(), 'regionId=01900000-0000-7000-8000-000000000e01&tag=lakeside%2Cquiet');
  assert.deepEqual(q.selected, { q: '', regionId: '01900000-0000-7000-8000-000000000e01', category: '', sort: '', tags: ['lakeside', 'quiet'] });
});

test('sorgu: yinelenen tekil parametre API\'ye gitmez', () => {
  assert.equal(buildPlacesQuery({ sort: ['name', '-verifiedAt'] }).invalid, true);
  assert.equal(buildPlacesQuery({ cursor: ['a', 'b'] }).invalid, true);
});

test('sonraki sayfa: filtreler korunur, eski imleç değişir', () => {
  const q = buildPlacesQuery({ category: 'food', cursor: 'eski' });
  assert.equal(nextPageHref(q, 'yeni.imlec'), '/tesisler?category=food&cursor=yeni.imlec');
});

test('kimlik: yalnız UUIDv7; yol parçası kabul edilmez', () => {
  assert.equal(isPlaceId('01900000-0000-7000-8000-000000000f01'), true);
  for (const bad of ['..', '../tags', '01900000-0000-4000-8000-000000000f01', '01900000-0000-7000-8000-000000000F01', '']) {
    assert.equal(isPlaceId(bad), false, bad);
  }
});

test('biçim: kuruş → TL, tarih İstanbul saatiyle, takvim günü kaydırmasız', () => {
  assert.equal(formatKurus(333_300).replace(/\s/g, ' '), '₺3.333');
  assert.equal(formatKurus(100_050).replace(/\s/g, ' '), '₺1.000,50');
  assert.equal(formatRange({ minKurus: 100, maxKurus: 100, currency: 'TRY' }), formatKurus(100));
  assert.match(formatRange({ minKurus: 100, maxKurus: 200, currency: 'TRY' }), / – /);
  // 21:30 UTC İstanbul'da ertesi gün.
  assert.equal(formatDate('2026-11-30T21:30:00.000Z'), '1 Aralık 2026');
  assert.equal(formatDay('2026-08-01'), '1 Ağustos 2026');
});

test('evcil hayvan: bilinmiyorsa açıkça söylenir', () => {
  assert.equal(petSummary(null), 'Evcil hayvan politikası bilinmiyor; tesise sor.');
  assert.equal(petSummary({ allowed: null }), 'Evcil hayvan politikası bilinmiyor; tesise sor.');
  assert.equal(petSummary({ allowed: false }), 'Evcil hayvan kabul edilmiyor.');
  assert.match(
    petSummary({ allowed: true, maxCount: 1, maxWeightKg: 15, feeKurus: 11_100 }),
    /^Evcil hayvan kabul ediliyor, en fazla 1, en fazla 15 kg, ek ücret ₺111\.$/u,
  );
  assert.equal(petSummary({ allowed: true, feeKurus: 0 }), 'Evcil hayvan kabul ediliyor, ek ücret yok.');
});

test('ad araması beyaz listede; süzgeç adresi boş alan taşımaz, etiketleri birleştirir ve sekizde keser (O-04)', () => {
  assert.equal(buildPlacesQuery({ q: 'göl' }).api.toString(), 'q=g%C3%B6l');
  assert.equal(filterHref([['q', ' '], ['regionId', ''], ['category', ''], ['sort', '']]), '/tesisler');
  assert.equal(filterHref([['q', ' sapanca '], ['category', 'food'], ['tag', 'forest'], ['tag', 'quiet']]), '/tesisler?q=sapanca&category=food&tag=forest%2Cquiet');
  const many = filterHref(Array.from({ length: 10 }, (_, i): [string, string] => ['tag', `t${i}`]));
  assert.equal(new URLSearchParams(many.split('?')[1]).get('tag')?.split(',').length, 8);
});

test('hafta sonu: cuma, cumartesi ve pazar aynı hafta sonunu verir; İstanbul gece yarısı', () => {
  const two = ['2026-12-26', '2026-12-27'];
  for (const at of ['2026-12-25T10:00:00Z', '2026-12-26T10:00:00Z', '2026-12-27T20:59:00Z']) assert.deepEqual(weekendDays(Date.parse(at)), two, at);
  assert.deepEqual(weekendDays(Date.parse('2026-12-27T21:00:00Z')), ['2027-01-02', '2027-01-03']);
});

test('açıklık: kayıt yoksa bilinmez; dönem dışı ve kapalı kaydı kapalıdır; yılı aşan dönem', () => {
  const season = (from: string, to: string, state: 'open' | 'closed' = 'open', recurring = true) => ({ from, to, state, recurring, observedAt: '2026-11-01T00:00:00Z' });
  const days = weekendDays(Date.parse('2026-12-25T10:00:00Z'));
  assert.equal(openOn([], days), null);
  assert.equal(openOn([season('2026-01-01', '2026-12-31')], days), true);
  assert.equal(openOn([season('2026-04-01', '2026-10-31')], days), false);
  assert.equal(openOn([season('2026-11-15', '2026-03-15')], days), true);
  assert.equal(openOn([season('2026-01-01', '2026-12-31'), season('2026-12-27', '2026-12-28', 'closed', false)], days), false);
  assert.equal(openOn([season('2026-02-01', '2026-02-28', 'closed', false)], days), null);
});

test('harita görünümü adreste durur: süzgeç ve sonraki sayfa korunur, sayfa boyu adrese yazılmaz', () => {
  const q = buildPlacesQuery({ category: 'food', tag: ['lakeside', 'quiet'], cursor: 'eski', gorunum: 'harita' });
  assert.deepEqual([q.map, q.api.get('limit'), q.api.has('gorunum')], [true, '100', false]);
  assert.equal(viewHref(q, true), '/tesisler?category=food&tag=lakeside%2Cquiet&gorunum=harita');
  assert.equal(viewHref(q, false), '/tesisler?category=food&tag=lakeside%2Cquiet');
  assert.equal(nextPageHref(q, 'yeni'), '/tesisler?category=food&tag=lakeside%2Cquiet&gorunum=harita&cursor=yeni');
  const plain = buildPlacesQuery({ gorunum: 'x', limit: '5' });
  assert.deepEqual([plain.map, plain.api.toString(), viewHref(plain, false)], [false, '', '/tesisler']);
  assert.equal(filterHref([['gorunum', 'harita'], ['q', '']]), '/tesisler?gorunum=harita');
});
