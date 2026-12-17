// PERF düzeneğinin kısa koşusu (smoke): api ayrı süreçte, altı senaryo (Radar sıcak/soğuk, tesis sayfası, grup planı
// sayfası, davet önizleme, oy yazma) hatasız tamamlanır ve NFR-01 bütçesinin içinde kalır. Bütçe kanıtı tam koşudan
// (`pnpm --filter @travel/api perf`; 40 §13.5); burada CI makinesinin gürültüsüne karşı p95 için 2 kat pay var.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatTable } from './perf/stats.js';
import { runPerf } from './perf/harness.js';

test('PERF smoke: altı senaryo hatasız, bütçe içinde (2 kat pay), analitik sayaç kayıpsız', { timeout: 180_000 }, async () => {
  const report = await runPerf('smoke');
  console.log(formatTable(report.results));
  assert.deepEqual(
    report.results.map((r) => r.name),
    ['radar-warm', 'radar-cold', 'place-page', 'trip-page', 'invite-preview', 'vote-write'],
  );
  for (const r of report.results) {
    assert.ok(r.summary.count > 0, `${r.name}: örnek yok`);
    assert.equal(r.summary.errors, 0, `${r.name}: hata ${JSON.stringify(r.failures)}`);
    assert.ok(r.summary.p95 <= r.budget.p95 * 2, `${r.name}: p95 ${r.summary.p95} ms > ${r.budget.p95 * 2} ms`);
  }
  // Yanıt sonrası analitik yazımı yük altında kaybolmaz ve tekrar sayılmaz (PLT-01).
  assert.equal(report.analytics.counted, report.analytics.expected);
});
