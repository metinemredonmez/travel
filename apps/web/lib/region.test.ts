// Bölge sayfasının bilgileri (U-41): sayılar ve fiyat yalnız eldeki tesislerden çıkar.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlaceCard } from './places.ts';
import { regionFacts, regionTags } from './region.ts';

const place = (over: Partial<PlaceCard>): PlaceCard => ({ id: '1', name: 'Yer', category: 'accommodation', subtype: 'bungalow', regionId: 'r', district: 'İlçe', location: { lat: 40, lon: 30 }, tags: [], license: null, ...over });
const price = (minKurus: number): PlaceCard['priceRange'] => ({ minKurus, maxKurus: minKurus * 2, currency: 'TRY' });

test('konaklama sayısı, türleri, en düşük fiyat tarihiyle, evcil hayvan ve öbür yerler', () => {
  const { lines, summary } = regionFacts('Örnek', [
    place({ priceRange: price(500_000), priceObservedAt: '2026-12-01T09:00:00Z', tags: ['pet_friendly'] }),
    place({ subtype: 'campsite', priceRange: price(200_000), priceObservedAt: '2026-11-05T09:00:00Z' }),
    place({ subtype: 'campsite', priceRange: null }),
    place({ category: 'activity', priceRange: price(100) }), place({ category: 'food' }),
  ]);
  assert.deepEqual(lines.map((l) => [l.term, l.text]), [
    ['Konaklama', '3 belgeli tesis: bungalov, kamp alanı'], ['En düşük gecelik fiyat', '₺2.000 (5 Kasım 2026 tarihinde alındı)'], ['Evcil hayvan', '1 konaklama tesisi kabul ediyor'],
    ['Yapılacaklar', '1 aktivite'], ['Yeme içme', '1 yer'],
  ]);
  assert.equal(summary, 'Örnek hafta sonu planı: 3 belgeli konaklama, 1 aktivite, 1 yeme içme yeri. Fiyatların tarihi ve kaynağı yanında yazar.');
});

test('tesis yoksa bilgi uydurulmaz; özellikler çoktan aza', () => {
  assert.deepEqual(regionFacts('Örnek', []), { lines: [], summary: 'Örnek için hafta sonu planı. Tesisler doğrulandıkça eklenir.' });
  assert.deepEqual(regionTags([place({ tags: ['quiet', 'forest'] }), place({ tags: ['forest'] })], 1), [{ code: 'forest', n: 2 }]);
});
