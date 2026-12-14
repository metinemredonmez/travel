// "Kim ne getiriyor" listesi (GRP-11 AC1): kamp şablonu ve aynı ad karşılaştırması. Saf fonksiyonlar; veritabanı yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMPING_TEMPLATE, MAX_CHECKLIST_ITEMS, sameNameKey } from '../../src/modules/trips/checklist.js';
import { normalizeText } from '../../src/modules/trips/text.js';

test('kamp şablonu: 12 öğe; her ad liste kuralına uyar ve ad anahtarları tekil; sınırın altında', () => {
  assert.equal(CAMPING_TEMPLATE.length, 12);
  for (const name of CAMPING_TEMPLATE) {
    const r = normalizeText(name, { pointer: '/name', label: 'Ad', min: 1, max: 80, multiline: false });
    assert.deepEqual(r, { ok: true, value: name }, name);
  }
  assert.equal(new Set(CAMPING_TEMPLATE.map(sameNameKey)).size, CAMPING_TEMPLATE.length);
  assert.ok(CAMPING_TEMPLATE.length < MAX_CHECKLIST_ITEMS);
});

test('aynı ad: Türkçe küçük harf (İ → i, I → ı) ve NFC; harf dışı fark ayrı öğedir', () => {
  assert.equal(sameNameKey('İLK YARDIM ÇANTASI'), sameNameKey('İlk yardım çantası'));
  assert.equal(sameNameKey('KAFA LAMBASI'), 'kafa lambası');
  assert.equal(sameNameKey('Çadır'), sameNameKey('Çadır'));
  assert.notEqual(sameNameKey('Mat'), sameNameKey('Mat (2 adet)'));
  // İngilizce küçük harfle `I` → `i` olurdu; Türkçede ayrı harftir.
  assert.notEqual(sameNameKey('KIBRIT'), 'kibrit');
});
