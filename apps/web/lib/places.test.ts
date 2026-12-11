// Tesis sayfası yardımcıları: sorgu beyaz listesi, sayfalama bağlantısı ve PLC-02 biçimleri.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPlacesQuery, formatDate, formatDay, formatKurus, formatRange, isPlaceId, nextPageHref, petSummary } from './places.ts';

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
  assert.deepEqual(q.selected, { regionId: '01900000-0000-7000-8000-000000000e01', category: '', sort: '', tags: ['lakeside', 'quiet'] });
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
  assert.equal(formatKurus(100_050).replace(/\s/g, ' '), '₺1.000,5');
  assert.equal(formatRange({ minKurus: 100, maxKurus: 100, currency: 'TRY' }), formatKurus(100));
  assert.match(formatRange({ minKurus: 100, maxKurus: 200, currency: 'TRY' }), / – /);
  // 21:30 UTC İstanbul'da ertesi gün.
  assert.equal(formatDate('2026-11-30T21:30:00.000Z'), '1 Aralık 2026');
  assert.equal(formatDay('2026-08-01'), '1 Ağustos 2026');
});

test('evcil hayvan: bilinmiyorsa açıkça söylenir', () => {
  assert.equal(petSummary(null), 'Evcil hayvan politikası bilinmiyor; tesise sorun.');
  assert.equal(petSummary({ allowed: null }), 'Evcil hayvan politikası bilinmiyor; tesise sorun.');
  assert.equal(petSummary({ allowed: false }), 'Evcil hayvan kabul edilmiyor.');
  assert.match(
    petSummary({ allowed: true, maxCount: 1, maxWeightKg: 15, feeKurus: 11_100 }),
    /^Evcil hayvan kabul ediliyor, en fazla 1, en fazla 15 kg, ek ücret ₺111\.$/u,
  );
  assert.equal(petSummary({ allowed: true, feeKurus: 0 }), 'Evcil hayvan kabul ediliyor, ek ücret yok.');
});
