// API ayakta mı (D-04): sonuç kısa süre tutulur, eşzamanlı sorular tek istek olur.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { apiHealth } from './api-health.ts';

const real = globalThis.fetch;
const apiIsUp = async (now: number): Promise<boolean> => (await apiHealth(now)).up;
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

test('arama motoru ve işletme paneli bayrağı yalnız açıkça true gelirse açıktır (EXC-01)', async () => {
  let now = 100_000;
  for (const [body, status, open] of [['{"searchIndex":true}', 200, true], ['{"searchIndex":"true"}', 200, false], ['{}', 200, false], ['bozuk', 200, false], ['{"searchIndex":true}', 429, false], ['{"searchIndex":true}', 503, false]] as const) {
    globalThis.fetch = () => Promise.resolve(new Response(body, { status }));
    now += 20_000;
    assert.equal((await apiHealth(now)).searchIndex, open, `${status} ${body}`);
    globalThis.fetch = () => Promise.resolve(new Response(body.replace('searchIndex', 'businessPanel'), { status }));
    now += 20_000;
    assert.equal((await apiHealth(now)).businessPanel, open, `${status} ${body}`);
  }
});
