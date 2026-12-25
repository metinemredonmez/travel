// Tarayıcı istemcisi: gövdesiz ve gövdeli 202, hata gövdesi, CSRF başlığı, çevrimdışı (WEB-03, D-05).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { api } from './api.ts';

const realFetch = globalThis.fetch;
const page = globalThis as { document?: { cookie: string } };
let sent: { path: string; init: RequestInit } | null = null;
function answer(res: Response | null, cookie = '') {
  page.document = { cookie };
  globalThis.fetch = ((path: string, init: RequestInit) => {
    sent = { path, init };
    return res === null ? Promise.reject(new TypeError('ağ yok')) : Promise.resolve(res);
  }) as typeof fetch;
}
const headers = (): Record<string, string> => sent?.init.headers as Record<string, string>;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete page.document;
  sent = null;
});

test('202 gövdesiyle okunur, gövdesiz 202 ve 204 başarıdır', async () => {
  answer(Response.json({ challengeId: 'c1' }, { status: 202 }));
  const r = await api.requestOtp({ email: 'a@example.com', purpose: 'login' });
  assert.ok(r.ok);
  assert.equal(r.data.challengeId, 'c1');
  for (const status of [202, 204]) {
    answer(new Response(null, { status }));
    assert.deepEqual(await api.logout(), { ok: true, status, data: undefined });
  }
});

test('hata: kod ve bekleme süresi okunur; JSON olmayan hata gövdesi düşürmez', async () => {
  answer(Response.json({ code: 'rate-limited' }, { status: 429, headers: { 'retry-after': '12' } }));
  assert.deepEqual(await api.me(), { ok: false, status: 429, problem: { code: 'rate-limited' }, retryAfter: 12 });
  answer(new Response('<html>', { status: 502 }));
  assert.deepEqual(await api.me(), { ok: false, status: 502, problem: {}, retryAfter: null });
});

test('başarılı ama bozuk gövde başarı sayılmaz; ağ hatası çevrimdışıdır', async () => {
  answer(new Response('{', { status: 200 }));
  assert.equal((await api.me()).ok, false);
  answer(null);
  const r = await api.me();
  assert.equal(r.ok ? '' : r.problem.code, 'offline');
});

test('CSRF değeri yalnız durum değiştiren isteğe eklenir; yol parçası kaçırılır', async () => {
  answer(new Response(null, { status: 204 }), '__Host-csrf=deger1');
  await api.deleteSavedSearch('../x?y');
  assert.equal(sent?.path, '/v1/me/saved-searches/..%2Fx%3Fy');
  assert.equal(headers()['x-csrf-token'], 'deger1');
  answer(Response.json({}), '__Host-csrf=deger1');
  await api.me();
  assert.equal('x-csrf-token' in headers(), false);
});

test('akış isteği yanıtı olduğu gibi verir; tekrar anahtarı ve kabul türü gider', async () => {
  answer(new Response('event: done\n\n', { headers: { 'content-type': 'text/event-stream' } }), '__Host-csrf=deger1');
  const res = await api.narrate({ searchId: 's', planId: 'p' }, 'anahtar-1', new AbortController().signal);
  assert.equal(await res?.text(), 'event: done\n\n');
  assert.deepEqual([sent?.path, headers().accept, headers()['idempotency-key'], headers()['x-csrf-token']], ['/v1/assistant/narrate', 'text/event-stream', 'anahtar-1', 'deger1']);
});
