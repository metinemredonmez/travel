// Gövde ve sorgu kapısı: veritabanının saklayamadığı metin (NUL, eşsiz vekil karakter) hiçbir uçta sorguya ulaşmaz
// (INP-01, INP-04; G-110). Alan kuralı ne olursa olsun bütün gövde gezilir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskIp, reasonText } from '../../src/modules/backoffice/admin-paging.js';
import { unstorableText } from '../../src/platform/body.js';
import { ProblemException } from '../../src/platform/problem.js';

const pointers = (body: unknown): string[] => unstorableText(body).map((e) => e.pointer);

test('gövde: NUL ve yarım karakter her derinlikte bulunur, düzgün metin geçer; işaretçi RFC 6901 kaçışlı', () => {
  assert.deepEqual(pointers({ a: 'düz', b: ['😀', { c: 'satır\nsonu' }], n: 1, x: null }), []);
  assert.deepEqual(pointers(undefined), []);
  assert.deepEqual(pointers({ deviceName: 'Pixel\u0000 8' }), [], 'cihaz adını giriş temizler');
  assert.deepEqual(pointers({ x: { deviceName: '\u0000' } }), ['/x/deviceName'], 'istisna yalnız kökteki alan');
  assert.deepEqual(pointers({ a: 'x\u0000y' }), ['/a']);
  assert.deepEqual(pointers({ a: { 'b/c~d': ['iyi', 'k\ud800'] } }), ['/a/b~1c~0d/1']);
  assert.deepEqual(pointers({ a: { 'k\u0000': 1 } }), ['/a'], 'alan adı');
  assert.equal(unstorableText(Array.from({ length: 500 }, () => '\0')).length, 50, 'yanıt sınırlı');
});

test('IP maskesi: IPv4 son sekizli, IPv6 ilk üç grup; kısa yazılmış adresin son grubu görünmez (LOG-02)', () => {
  assert.equal(maskIp('198.51.100.23'), '198.51.100.x');
  assert.equal(maskIp('2001:db8:1:2:3:4:5:6'), '2001:db8:1::x');
  assert.equal(maskIp('2001:db8::5'), '2001:db8:0::x');
  assert.equal(maskIp('::1'), '0:0:0::x');
  assert.equal(maskIp('fe80::'), 'fe80:0:0::x');
  for (const none of [null, '', 'metin']) assert.equal(maskIp(none), null);
});

test('gerekçe: görünmeyen karakter ve boşlukla doldurulamaz; metin sadeleştirilir', () => {
  const opts = { pointer: '/reason', label: 'Gerekçe', min: 10 };
  assert.equal(reasonText('  Bakım için duraklatıldı.  ', opts), 'Bakım için duraklatıldı.');
  assert.equal(reasonText('Aile gezisi 👨‍👩‍👧 iptal', opts), 'Aile gezisi 👨‍👩‍👧 iptal', 'birleşik emoji bozulmaz');
  for (const empty of [' '.repeat(40), '\u200b'.repeat(40), 'kısa      ', '\u00a0'.repeat(20), `a${'\u200d'.repeat(30)}`, '\u3164'.repeat(20)]) {
    assert.throws(() => reasonText(empty, opts), (e: unknown) => e instanceof ProblemException && e.init.status === 422 && e.init.errors?.[0]?.pointer === '/reason', JSON.stringify(empty));
  }
});
