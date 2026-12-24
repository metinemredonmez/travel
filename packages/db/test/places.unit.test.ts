// Aday tesis kaynağının satır süzgeci (ADM-17, INP-01, DAT-01; load-places.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizePhone, normalizeWebsite, parsePlace } from '../src/load-places.ts';

const feature = (properties: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'Feature',
    id: '08f1e9a5',
    geometry: { type: 'Point', coordinates: [30.2, 40.7] },
    properties: { names: { primary: 'Göl Bungalov' }, taxonomy: { primary: 'cabin', hierarchy: ['lodging', 'cabin'] }, basic_category: 'place_to_stay', confidence: 0.8, ...properties },
    ...extra,
  });

test('geçerli yer: ad temizlenir, kodlar tekilleşir, ilk uygun telefon ve site alınır, e-posta okunmaz', () => {
  const place = parsePlace(
    feature({
      names: { primary: ' Göl\u202E\n Bungalov ' },
      phones: ['abc', '0 (264) 000 00 11'],
      websites: ['javascript:alert(1)', 'https://gol.test/tr?oda=1#a'],
      emails: ['kisi@ornek.test'],
      addresses: [{ freeform: 'Göl Yolu 1', locality: 'Sapanca' }],
      sources: [{ dataset: 'meta' }, { dataset: 'meta' }, { dataset: 'Foursquare' }],
    }),
  );
  assert.deepEqual(place, {
    externalId: '08f1e9a5',
    name: 'Göl Bungalov',
    codes: ['lodging', 'cabin', 'place_to_stay'],
    confidence: 0.8,
    lat: 40.7,
    lon: 30.2,
    phone: '+902640000011',
    website: 'https://gol.test/tr?oda=1',
    address: 'Göl Yolu 1, Sapanca',
    providers: ['meta', 'Foursquare'],
  });
});

test('uymayan yer nedeniyle atlanır, istisna atmaz', () => {
  assert.equal(parsePlace('{'), 'format');
  assert.equal(parsePlace('null'), 'format');
  assert.equal(parsePlace(feature({}, { id: "x'; DROP" })), 'format');
  assert.equal(parsePlace(feature({ operating_status: 'permanently_closed' })), 'closed');
  assert.equal(parsePlace(feature({ names: null })), 'name');
  assert.equal(parsePlace(feature({ names: { primary: 'a'.repeat(121) } })), 'name');
  assert.equal(parsePlace(feature({ taxonomy: { hierarchy: ['Büyük Harf'] }, basic_category: 5 })), 'codes');
  assert.equal(parsePlace(feature({}, { geometry: { type: 'Point', coordinates: [2.35, 48.85] } })), 'location');
  assert.equal(parsePlace(feature({}, { geometry: null })), 'location');
});

test('telefon ve site: çözülemeyen değer boş kalır', () => {
  assert.equal(normalizePhone('+90 264 000 00 11'), '+902640000011');
  assert.equal(normalizePhone('0090 264 000 00 11'), '+902640000011');
  for (const bad of ['264 000 00 11', '444 0 000', '', null, '+0123']) assert.equal(normalizePhone(bad), null, String(bad));
  assert.equal(normalizeWebsite('http://www.gol.test'), 'http://www.gol.test/');
  for (const bad of ['gol.test', 'https://a:b@gol.test/', 'https://gol.test:8443/', 'ftp://gol.test/', 5]) assert.equal(normalizeWebsite(bad), null, String(bad));
});
