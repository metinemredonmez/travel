// Yük testi ölçümü (PERF; NFR-01, NFR-02): yüzdelikler, bütçe değerlendirmesi, açık ve kapalı döngü çalıştırıcılar.
// Saf fonksiyonlar birim testli (test/unit/perf-stats.unit.test.ts); ağ yok.

export interface Sample {
  ms: number;
  ok: boolean;
  status: number;
}

export interface Summary {
  count: number;
  errors: number;
  errorRate: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  /** Ölçüm süresince saniyedeki tamamlanan istek. */
  rps: number;
}

export interface Budget {
  /** p95 üst sınırı (ms). */
  p95: number;
  /** Kabul edilen en yüksek hata oranı (0–1). */
  maxErrorRate: number;
}

export interface Verdict {
  pass: boolean;
  reasons: string[];
}

/** Yakın sıra yöntemi (nearest-rank): p ∈ (0, 100]. Boş dizide 0. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (!(p > 0 && p <= 100)) throw new Error('p (0, 100] olmalı');
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, rank) - 1] ?? 0;
}

export function summarize(samples: readonly Sample[], elapsedMs: number): Summary {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const errors = samples.filter((s) => !s.ok).length;
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    count: samples.length,
    errors,
    errorRate: samples.length === 0 ? 0 : errors / samples.length,
    p50: round(percentile(ms, 50)),
    p95: round(percentile(ms, 95)),
    p99: round(percentile(ms, 99)),
    max: round(ms.at(-1) ?? 0),
    rps: elapsedMs <= 0 ? 0 : round((samples.length * 1000) / elapsedMs),
  };
}

export function evaluate(s: Summary, b: Budget, minCount = 1): Verdict {
  const reasons: string[] = [];
  if (s.count < minCount) reasons.push(`örnek az (${s.count} < ${minCount})`);
  if (s.p95 > b.p95) reasons.push(`p95 ${s.p95} ms > ${b.p95} ms`);
  if (s.errorRate > b.maxErrorRate) reasons.push(`hata oranı ${(s.errorRate * 100).toFixed(1)}% > ${(b.maxErrorRate * 100).toFixed(1)}%`);
  return { pass: reasons.length === 0, reasons };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Açık döngü: istekler hedef hızla (saniyede `rate`) başlar, öncekinin bitmesini beklemez (gerçek varış modeli;
 * koordineli ihmal yok: gecikme, planlanan başlangıçtan ölçülür). `durationMs` sonunda yeni istek başlamaz.
 */
export async function openLoop(rate: number, durationMs: number, fire: (i: number) => Promise<Sample>): Promise<{ samples: Sample[]; elapsedMs: number }> {
  if (!(rate > 0) || !(durationMs > 0)) throw new Error('rate ve durationMs pozitif olmalı');
  const interval = 1000 / rate;
  const total = Math.floor((durationMs / 1000) * rate);
  const start = performance.now();
  const pending: Promise<Sample>[] = [];
  for (let i = 0; i < total; i++) {
    const planned = start + i * interval;
    const wait = planned - performance.now();
    if (wait > 0) await sleep(wait);
    pending.push(
      fire(i).then((s) => ({ ...s, ms: performance.now() - planned })),
    );
  }
  const samples = await Promise.all(pending);
  return { samples, elapsedMs: performance.now() - start };
}

/** Kapalı döngü: `concurrency` sanal kullanıcı, her biri bitirince yenisini başlatır; toplam `total` iş. */
export async function closedLoop(concurrency: number, total: number, fire: (i: number) => Promise<Sample>): Promise<{ samples: Sample[]; elapsedMs: number }> {
  if (!(concurrency >= 1) || !(total >= 1)) throw new Error('concurrency ve total en az 1');
  const samples: Sample[] = [];
  let next = 0;
  const start = performance.now();
  const worker = async () => {
    while (next < total) {
      const i = next++;
      samples.push(await fire(i));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  return { samples, elapsedMs: performance.now() - start };
}

/** Tek isteği zamanlar; ağ hatası `status: 0` ve başarısız sayılır. */
export async function timed(run: () => Promise<number>, okStatuses: readonly number[] = [200]): Promise<Sample> {
  const t0 = performance.now();
  try {
    const status = await run();
    return { ms: performance.now() - t0, ok: okStatuses.includes(status), status };
  } catch {
    return { ms: performance.now() - t0, ok: false, status: 0 };
  }
}

export function formatTable(rows: { name: string; budget: Budget; summary: Summary; verdict: Verdict }[]): string {
  const head = '| Senaryo | n | hata | p50 | p95 | p99 | max | rps | bütçe p95 | sonuç |';
  const sep = '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |';
  const lines = rows.map(
    (r) =>
      `| ${r.name} | ${r.summary.count} | ${r.summary.errors} | ${r.summary.p50} | ${r.summary.p95} | ${r.summary.p99} | ${r.summary.max} | ${r.summary.rps} | ${r.budget.p95} | ${r.verdict.pass ? 'geçti' : `kaldı: ${r.verdict.reasons.join('; ')}`} |`,
  );
  return [head, sep, ...lines].join('\n');
}
