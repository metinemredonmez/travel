// İş süre bütçesi (D5-03; RES-03, RES-04): süre dolunca işleyiciye iptal gider ve deneme, işleyici bitmeden
// sonuçlanmaz; yeniden deneme ve kapanış eski denemeyle örtüşmez. Bitmeyen işleyici bekleme süresinden sonra alarm verir.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JobTimeoutError, runWithBudget } from '../../src/platform/worker/jobs.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('süre içinde biten iş sonucunu döndürür; hatası olduğu gibi gelir; bitiş anı işe verilir', async () => {
  let seen = 0;
  const before = Date.now();
  await runWithBudget((_signal, deadline) => {
    seen = deadline;
    return Promise.resolve();
  }, 1_000);
  assert.ok(seen >= before + 1_000 && seen <= Date.now() + 1_000);
  await assert.rejects(
    runWithBudget(() => Promise.reject(new Error('işleyici hatası')), 1_000),
    /işleyici hatası/,
  );
});

test('süre dolunca sinyal iptal edilir; deneme işleyici bitene dek sonuçlanmaz', async () => {
  let finishedAt = 0;
  let aborted = false;
  const started = Date.now();
  await assert.rejects(
    runWithBudget(
      async (signal) => {
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        aborted = true;
        await sleep(80); // iptalden sonra çalışan sorgunun bitmesi
        finishedAt = Date.now();
      },
      50,
      1_000,
    ),
    (err: unknown) => err instanceof JobTimeoutError && err.code === 'job_timeout',
  );
  const rejectedAt = Date.now();
  assert.equal(aborted, true);
  assert.ok(finishedAt > 0 && finishedAt <= rejectedAt, 'zaman aşımı işleyici bittikten sonra bildirildi');
  assert.ok(rejectedAt - started < 1_000, 'bekleme süresinin tamamı beklenmedi');
});

test('iptale uymayan işleyici: bekleme süresinden sonra zaman aşımı ve alarm; geç gelen hata yutulur', async () => {
  let overrun = 0;
  let release: () => void = () => undefined;
  const hang = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = Date.now();
  await assert.rejects(
    runWithBudget(
      async () => {
        await hang;
        throw new Error('geç hata');
      },
      30,
      60,
      () => {
        overrun += 1;
      },
    ),
    JobTimeoutError,
  );
  assert.equal(overrun, 1);
  assert.ok(Date.now() - started >= 85);
  release();
  await sleep(10); // geç hata işlenmemiş ret olarak düşmez
});
