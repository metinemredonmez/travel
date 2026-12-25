// API ayakta mı (D-04): sonuç kısa süre tutulur, eşzamanlı sorular tek istek olur.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { apiIsUp } from './api-health.ts';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('kapalı → 2 sn, açık → 10 sn tutulur; 429 açık sayılır', async () => {
  let asked = 0;
  const answer = (f: () => Promise<Response>) => { globalThis.fetch = (() => { asked++; return f(); }); };
  answer(() => Promise.reject(new TypeError('bağlantı yok')));
  assert.deepEqual(await Promise.all([apiIsUp(0), apiIsUp(0)]), [false, false]);
  assert.equal(asked, 1);
  assert.equal(await apiIsUp(1_999), false);
  assert.equal(asked, 1);
  answer(() => Promise.resolve(new Response('{}', { status: 429 })));
  assert.equal(await apiIsUp(2_000), true);
  answer(() => Promise.resolve(new Response('', { status: 503 })));
  assert.equal(await apiIsUp(11_999), true);
  assert.equal(await apiIsUp(12_000), false);
  assert.equal(asked, 3);
});
