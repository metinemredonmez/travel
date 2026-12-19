// Saklama işinin grup döngüsü ve iş sonucu (D6-02; DAT-05, RES-03): dolu gruptan sonra biten süre adımı yarım bırakır
// ve iş başarılı sayılmaz; grup sınırı birikimdir (uyarı); erken biten adım tamamdır.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DATA_RETENTION_MIN_BUDGET_MS, drainStep, retentionOutcome, type StepResult } from '../../src/platform/worker/data-retention.js';

/** Sahte saat: her grup `cost` ms sürer. */
function fakeRun(counts: number[], cost: number, start = 0) {
  let now = start;
  const calls: number[] = [];
  return {
    clock: () => now,
    calls,
    group: (left: number) => {
      calls.push(left);
      now += cost;
      return Promise.resolve(counts.shift() ?? 0);
    },
  };
}

test('grup döngüsü: az satırlı grup adımı bitirir; dolu gruptan sonra biten süre yarım; grup sınırı birikim', async () => {
  const done = fakeRun([10, 3], 100);
  assert.deepEqual(await drainStep(done.group, 10, 5, { deadline: 10_000 }, done.clock), { affected: 13, incomplete: false, backlog: false });
  assert.equal(done.calls.length, 2);

  // İki dolu grup, sonra süre biter: üçüncü grup açılmaz, adım yarım.
  const cut = fakeRun([10, 10, 10], 1_000);
  const budget = { deadline: 2_000 + DATA_RETENTION_MIN_BUDGET_MS - 1 };
  assert.deepEqual(await drainStep(cut.group, 10, 5, budget, cut.clock), { affected: 20, incomplete: true, backlog: false });
  assert.deepEqual(cut.calls, [2_000 + DATA_RETENTION_MIN_BUDGET_MS - 1, 1_000 + DATA_RETENTION_MIN_BUDGET_MS - 1], 'her grup kalan süreyle sınırlı');

  // Son grup az satırlıyken süre bitse de adım tamamdır (bitmiş sayılır).
  const last = fakeRun([10, 4], 1_000);
  assert.deepEqual(await drainStep(last.group, 10, 5, budget, last.clock), { affected: 14, incomplete: false, backlog: false });

  // Grup sınırı: hepsi dolu, süre var.
  const full = fakeRun([10, 10, 10], 1);
  assert.deepEqual(await drainStep(full.group, 10, 3, { deadline: 10_000 }, full.clock), { affected: 30, incomplete: false, backlog: true });

  // İptal: hiç grup açılmaz.
  const aborted = new AbortController();
  aborted.abort();
  const none = fakeRun([10], 1);
  assert.deepEqual(await drainStep(none.group, 10, 3, { deadline: 10_000, signal: aborted.signal }, none.clock), { affected: 0, incomplete: true, backlog: false });
  assert.equal(none.calls.length, 0);
});

test('iş sonucu: yarım adım "süre doldu"; başarısız adım önce; birikim hata değil', () => {
  const ok: StepResult = { step: 'a', affected: 3, ok: true };
  assert.equal(retentionOutcome([ok]).error, null);
  assert.equal(retentionOutcome([ok, { step: 'b', affected: 30, ok: true, backlog: true }]).error, null);
  assert.deepEqual(retentionOutcome([ok, { step: 'b', affected: 30, ok: true, backlog: true }]).backlog, ['b']);
  const partial = retentionOutcome([ok, { step: 'b', affected: 20, ok: true, incomplete: true }, { step: 'c', affected: 0, ok: false, skipped: true }]);
  assert.deepEqual(partial.unfinished, ['b', 'c']);
  assert.equal(partial.error, 'saklama süresi doldu: 2 adım kaldı');
  const failed = retentionOutcome([{ step: 'a', affected: 0, ok: false }, { step: 'b', affected: 20, ok: true, incomplete: true }]);
  assert.equal(failed.error, 'saklama adımı başarısız: a');
});
