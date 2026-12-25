// İşletmenin tesis bilgisi: öneri formu ve gösterim (G-107; docs/58 §5).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Change, changedFields, changeState, changeTitle, fieldLines, type Info, parseLocation, placeTodos, seasonText, waitingFile } from './business-info.ts';

const info: Info = {
  name: 'Göl Evi', description: null, addressText: null, location: { lat: 40.69, lon: 30.27 }, tags: ['forest', 'quiet'], capacityTotal: 16,
  petPolicy: { allowed: true, maxCount: 1, maxWeightKg: null, feeKurus: null, feeBasis: null, notes: null },
  seasons: [{ from: '2026-05-01', to: '2026-10-31', recurring: true, state: 'open' }], contacts: [{ type: 'phone', value: '+902640000001' }],
};

test('yalnız değişen alan önerilir; alan ve liste sırası değişiklik sayılmaz', () => {
  assert.deepEqual(changedFields(info, { ...info, tags: ['quiet', 'forest'], petPolicy: { notes: null, allowed: true, feeBasis: null, feeKurus: null, maxWeightKg: null, maxCount: 1 } }), {});
  assert.deepEqual(changedFields(info, { ...info, capacityTotal: 18, description: 'Göl kıyısında.' }), { capacityTotal: 18, description: 'Göl kıyısında.' });
  assert.deepEqual(changedFields(info, { ...info, petPolicy: null, contacts: [] }), { petPolicy: null, contacts: [] });
});

test('konum haritadan kopyalandığı gibi okunur; Türkiye dışı ve bozuk metin kabul edilmez', () => {
  for (const text of ['40.6905, 30.2700', '40.6905,30.27', '40,6905 30,27', ' 40.6905;30.27 ']) assert.deepEqual(parseLocation(text), { lat: 40.6905, lon: 30.27 }, text);
  for (const text of ['', 'Sapanca', '40.69', '10.5, 30.2', '40.6, 60.1', '40.69, 30.27, 5', '-40.6, 30.2']) assert.equal(parseLocation(text), null, text);
});

test('değerler okunur yazılır: boş alan, dönem, evcil hayvan ve etiket', () => {
  assert.deepEqual(fieldLines('description', null, {}), ['Yazılmamış']);
  assert.deepEqual(fieldLines('tags', ['forest', 'bilinmeyen'], { forest: 'Orman' }), ['Orman, bilinmeyen']);
  assert.deepEqual(fieldLines('contacts', info.contacts, {}), ['Telefon: +902640000001']);
  assert.deepEqual(fieldLines('petPolicy', { allowed: false, notes: 'Bahçe açık.' }, {}), ['Evcil hayvan kabul edilmiyor.', 'Bahçe açık.']);
  assert.equal(seasonText({ from: '2026-01-01', to: '2026-12-31', recurring: true, state: 'open' }), 'Bütün yıl açık');
  assert.equal(seasonText({ from: '2026-12-01', to: '2027-03-01', recurring: true, state: 'closed' }), 'Her yıl 1 Aralık – 1 Mart: kapalı');
  assert.equal(seasonText({ from: '2026-05-01', to: '2026-10-31', recurring: false, state: 'open' }), '1 Mayıs 2026 – 31 Ekim 2026: açık');
});

test('önerinin adı ve durumu: tarama, karar ve yayın ayrı görünür', () => {
  const c = { kind: 'info', status: 'pending', fields: { tags: [], name: 'Yeni' }, alt: null, docType: null, live: false, file: null, rejectCode: null } as unknown as Change;
  assert.equal(changeTitle(c), 'Ad, Özellikler');
  assert.equal(changeTitle({ ...c, kind: 'document', docType: 'tax_plate' }), 'Vergi levhası');
  const file = (state: NonNullable<Change['file']>['state']): Change['file'] => ({ state, sizeBytes: 1, rejectReason: state === 'rejected' ? 'decode_failed' : null });
  assert.deepEqual([changeState(c).label, changeState({ ...c, file: file('pending') }).label], ['İnceleniyor', 'Kontrol ediliyor']);
  assert.deepEqual(changeState({ ...c, file: file('rejected') }), { label: 'Dosya kullanılamadı', note: 'Görsel açılamadı.', bad: true });
  assert.deepEqual([changeState({ ...c, status: 'accepted' }).label, changeState({ ...c, status: 'accepted', live: true }).label], ['Kabul edildi', 'Yayında']);
  assert.match(changeState({ ...c, status: 'rejected', rejectCode: 'people_visible' }).note ?? '', /tanınabilir/);
  assert.deepEqual([waitingFile({ status: 'pending', file: file('pending') }), waitingFile({ status: 'pending', file: file('clean') }), waitingFile({ status: 'withdrawn', file: file('pending') })], [true, false, false]);
});

test('eksikler: belge, bilgi, fotoğraf sırasıyla; bekleyen önerisi olan tekrar istenmez', () => {
  const now = Date.parse('2026-12-26T00:00:00Z');
  const base = { info, photos: [], license: null, pending: { info: 0, photo: 0, document: 0 }, openInfo: null, status: 'published' } as unknown as Parameters<typeof placeTodos>[0];
  assert.deepEqual(placeTodos(base, now).map((t) => t.href), ['/belgeler', '/bilgiler', '/fotograflar']);
  assert.match(placeTodos(base, now)[1]?.text ?? '', /açıklama/);
  assert.deepEqual(placeTodos({ ...base, pending: { info: 1, photo: 5, document: 1 }, openInfo: {} as Change }, now), []);
  const license = { type: 'x', number: '1', state: 'verified', verifiedAt: null, expiresAt: '2027-01-10T00:00:00Z' } as const;
  assert.match(placeTodos({ ...base, license }, now)[0]?.text ?? '', /bir ay içinde/);
  assert.notEqual(placeTodos({ ...base, license: { ...license, expiresAt: null } }, now)[0]?.href, '/belgeler');
});
