// Google ve Apple dönüşü: yalnız beklenen değerler geçer, adres ve sekme kaydı bozuksa giriş tamamlanmaz (TOK-03).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeReturn, encodeReturn, PENDING_KEY, readPending, readReturn, RETURN_COOKIE, returnCookie } from './oidc-return.ts';

const state = 's'.repeat(43);
const params = (o: Record<string, string>) => new URLSearchParams(o);

test('kod ve durum çereze yazılır ve aynen okunur', () => {
  const found = readReturn('google', params({ code: '4/0Ab_ü+/=', state, scope: 'openid', authuser: '0' }));
  assert.deepEqual(found, { provider: 'google', code: '4/0Ab_ü+/=', state });
  const cookie = `a=1; ${RETURN_COOKIE}=${encodeReturn(found)}; b=2`;
  assert.match(cookie, /^[\x21-\x7e ]+$/, 'çerezde yalnız güvenli karakter');
  assert.deepEqual(decodeReturn(returnCookie(cookie)), found);
});

test('en uzun kod da çereze sığar', () => {
  const found = readReturn('apple', params({ code: 'c'.repeat(2048), state: 's'.repeat(256) }));
  assert.ok(found && encodeReturn(found).length < 4000);
  assert.deepEqual(decodeReturn(encodeReturn(found)), found);
});

test('bilinmeyen sağlayıcı yok sayılır; vazgeçme, eksik ve sınır dışı değer giriş sayılmaz', () => {
  assert.equal(readReturn('github', params({ code: 'x', state })), null);
  assert.equal(readReturn('__proto__', params({ code: 'x', state })), null);
  const cancelled = { provider: 'google', cancelled: true };
  assert.deepEqual(readReturn('google', params({ error: 'access_denied', state })), cancelled);
  assert.deepEqual(readReturn('google', params({ code: 'x', state, error: 'x' })), cancelled);
  assert.deepEqual(readReturn('google', params({ code: 'x' })), cancelled);
  assert.deepEqual(readReturn('google', params({ code: 'x', state: 'kisa' })), cancelled);
  assert.deepEqual(readReturn('google', params({ code: 'c'.repeat(2049), state })), cancelled);
});

test('bozuk çerez ve sekme kaydı okunmaz', () => {
  for (const raw of [undefined, '', 'x', '%%%', btoa('null').replace(/=+$/, ''), btoa('{"provider":"github"}').replace(/=+$/, ''), 'a'.repeat(4001)]) assert.equal(decodeReturn(raw), null, String(raw).slice(0, 20));
  assert.equal(returnCookie('a=1'), undefined);
  assert.equal(PENDING_KEY.startsWith('travel-web.'), true);
  const attemptId = '018f0000-0000-7000-8000-000000000001';
  assert.deepEqual(readPending(JSON.stringify({ attemptId, provider: 'apple', next: '/planlar' })), { attemptId, provider: 'apple', next: '/planlar' });
  assert.deepEqual(readPending(JSON.stringify({ attemptId, provider: 'apple', next: 5 })), { attemptId, provider: 'apple', next: null });
  for (const raw of [null, '', '{', 'null', '{}', JSON.stringify({ attemptId: '../x', provider: 'google' }), JSON.stringify({ attemptId, provider: 'x' })]) assert.equal(readPending(raw), null, String(raw));
});
