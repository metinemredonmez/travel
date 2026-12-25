import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemText } from './problems.ts';

test('alan açıklaması önce gelir; hız sınırında bekleme süresi yazar; bilinmeyen kod genel metindir', () => {
  assert.equal(problemText({ code: 'validation-failed', errors: [{ pointer: '/a', detail: 'En az 4 saatlik bir aralık seç.' }] }), 'En az 4 saatlik bir aralık seç.');
  assert.match(problemText({ code: 'rate-limited' }, 20), /20 saniye/);
  assert.match(problemText({ code: 'rate-limited' }, 600), /10 dakika/);
  assert.match(problemText({ code: 'rate-limited' }), /Biraz sonra/);
  assert.match(problemText({ code: 'yeni-kod' }), /Bir sorun oluştu/);
  assert.match(problemText({}), /Bir sorun oluştu/);
});
