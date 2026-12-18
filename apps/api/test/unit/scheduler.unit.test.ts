// Zamanlanmış iş mutabakatı (40 §12.4): kapanış başlarken süren mutabakat hata verirse yeniden deneme kurulmaz;
// kurulsaydı 30 saniyelik zamanlayıcı süreci kapanmaktan alıkoyardı (worker testi ve yayında kapanış askıda kalırdı).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JobQueues } from '../../src/platform/worker/bull.js';
import { ScheduleReconciler } from '../../src/platform/worker/scheduler.js';

function failingQueues(): { queues: JobQueues; fail: () => void; calls: () => number } {
  let reject: (e: Error) => void = () => undefined;
  let calls = 0;
  const queues = {
    queue: () => {
      calls++;
      return new Promise((_, r) => {
        reject = r;
      });
    },
  } as unknown as JobQueues;
  return { queues, fail: () => reject(new Error('bağlantı kapandı')), calls: () => calls };
}

const pending = (r: ScheduleReconciler) => (r as unknown as { retry: NodeJS.Timeout | undefined }).retry;
const tick = () => new Promise((r) => setImmediate(r));

test('mutabakat kapanış sırasında hata verirse yeniden deneme kurulmaz', async () => {
  const f = failingQueues();
  const r = new ScheduleReconciler(f.queues);
  r.onApplicationBootstrap();
  r.beforeApplicationShutdown();
  f.fail();
  await tick();
  assert.equal(pending(r), undefined);
  assert.equal(f.calls(), 1);
});

test('kapanış yokken hata 30 saniyelik yeniden deneme kurar; kapanış onu siler', async () => {
  const f = failingQueues();
  const r = new ScheduleReconciler(f.queues);
  r.onApplicationBootstrap();
  f.fail();
  await tick();
  assert.notEqual(pending(r), undefined);
  r.beforeApplicationShutdown();
  assert.equal(pending(r), undefined);
});
