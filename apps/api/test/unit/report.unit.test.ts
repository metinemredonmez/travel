// "Bu bilgi yanlış" bildirimi: açıklama normalleştirme ve öncelik (PLC-04; INP-01, PRS).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeDescription, reportPriority } from '../../src/modules/catalog/place-reports.js';

test('açıklama: CRLF → LF, NFC, kenar boşluğu kırpılır; boş metin açıklama yok sayılır', () => {
  assert.deepEqual(normalizeDescription(undefined), { ok: true, value: null });
  assert.deepEqual(normalizeDescription('   \r\n '), { ok: true, value: null });
  assert.deepEqual(normalizeDescription('  a\r\nb\rc\td  '), { ok: true, value: 'a\nb\nc\td' });
  // "ş" ayrışık (s + birleşen çengel) biçimde gelirse tek kod noktasına çevrilir.
  const r = normalizeDescription('s\u0327');
  assert.deepEqual(r, { ok: true, value: 'ş' });
});

test('açıklama: denetim, C1 ve yön değiştirme karakterleri reddedilir', () => {
  for (const bad of ['a\u0000', 'a\u0007', 'a\u001b[31m', 'a\u0085', 'a\u202Eb', 'a\u2066b', 'a\u007f']) {
    const r = normalizeDescription(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    if (!r.ok) assert.deepEqual([r.error.pointer, r.error.code], ['/description', 'format']);
  }
});

test('açıklama: sınır kod noktasıyla sayılır (1.000); NFC sonrası uzunluk denetlenir', () => {
  assert.equal(normalizeDescription('🙂'.repeat(1000)).ok, true);
  const long = normalizeDescription('x'.repeat(1001));
  assert.equal(long.ok, false);
  if (!long.ok) assert.equal(long.error.code, 'max_length');
});

test('öncelik: belge nedeni p1, diğerleri p2 (PLC-04 AC2)', () => {
  assert.equal(reportPriority('license'), 'p1');
  for (const reason of ['price', 'closed', 'contact', 'photo', 'other'] as const) assert.equal(reportPriority(reason), 'p2');
});
