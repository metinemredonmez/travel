// PERF ölçüm hesapları: yakın sıra yüzdeliği, özet, bütçe kararı, açık/kapalı döngü sayımı, tablo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closedLoop, evaluate, formatTable, openLoop, percentile, type Sample, summarize, timed } from '../perf/stats.js';

const sample = (ms: number, ok = true): Sample => ({ ms, ok, status: ok ? 200 : 500 });

test('percentile: yakın sıra yöntemi, sınırlar ve boş dizi', () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(xs, 50), 50);
  assert.equal(percentile(xs, 95), 95);
  assert.equal(percentile(xs, 99), 99);
  assert.equal(percentile(xs, 100), 100);
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([1, 2, 3], 1), 1);
  assert.equal(percentile([], 95), 0);
  assert.throws(() => percentile(xs, 0));
  assert.throws(() => percentile(xs, 101));
});

test('summarize ve evaluate: hata oranı, p95 ve en az örnek sayısı', () => {
  const samples = [...Array.from({ length: 19 }, (_, i) => sample(10 + i)), sample(900, false)];
  const s = summarize(samples, 2_000);
  assert.deepEqual([s.count, s.errors, s.errorRate, s.p50, s.p95, s.max, s.rps], [20, 1, 0.05, 19, 28, 900, 10]);
  assert.deepEqual(evaluate(s, { p95: 500, maxErrorRate: 0.1 }), { pass: true, reasons: [] });
  const fail = evaluate(s, { p95: 20, maxErrorRate: 0.01 }, 30);
  assert.equal(fail.pass, false);
  assert.equal(fail.reasons.length, 3);
  assert.match(fail.reasons.join(' | '), /örnek az \(20 < 30\).*p95 28 ms > 20 ms.*hata oranı 5\.0% > 1\.0%/);
  assert.deepEqual(summarize([], 0), { count: 0, errors: 0, errorRate: 0, p50: 0, p95: 0, p99: 0, max: 0, rps: 0 });
});

test('openLoop hedef hızda ve sürede başlatır, bitmeyeni bekler; closedLoop eşzamanlılığı aşmaz', async () => {
  const started: number[] = [];
  const open = await openLoop(50, 200, async (i) => {
    started.push(i);
    await new Promise((r) => setTimeout(r, 30));
    return sample(0);
  });
  assert.equal(open.samples.length, 10);
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  // Gecikme planlanan başlangıçtan ölçülür: en az iş süresi kadar.
  assert.ok(open.samples.every((x) => x.ms >= 25));

  let inFlight = 0;
  let peak = 0;
  const closed = await closedLoop(3, 10, async () => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return sample(1);
  });
  assert.equal(closed.samples.length, 10);
  assert.equal(peak, 3);
  await assert.rejects(openLoop(0, 100, () => Promise.resolve(sample(0))));
  await assert.rejects(closedLoop(0, 1, () => Promise.resolve(sample(0))));
});

test('timed: beklenen durum başarılı, diğerleri ve ağ hatası başarısız; tablo biçimi', async () => {
  assert.deepEqual((({ ok, status }) => ({ ok, status }))(await timed(() => Promise.resolve(201), [201])), { ok: true, status: 201 });
  assert.equal((await timed(() => Promise.resolve(429))).ok, false);
  assert.deepEqual((({ ok, status }) => ({ ok, status }))(await timed(() => Promise.reject(new Error('x')))), { ok: false, status: 0 });
  const s = summarize([sample(5), sample(7)], 1_000);
  const table = formatTable([
    { name: 'place-page', budget: { p95: 500, maxErrorRate: 0.01 }, summary: s, verdict: { pass: true, reasons: [] } },
    { name: 'vote-write', budget: { p95: 1, maxErrorRate: 0.01 }, summary: s, verdict: evaluate(s, { p95: 1, maxErrorRate: 0.01 }) },
  ]);
  const lines = table.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[2] ?? '', /^\| place-page \| 2 \| 0 \| 5 \| 7 \| 7 \| 7 \| 2 \| 500 \| geçti \|$/);
  assert.match(lines[3] ?? '', /kaldı: p95 7 ms > 1 ms/);
});
