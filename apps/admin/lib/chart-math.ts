// Grafik ölçeği (A-20). Saf fonksiyonlar; test: lib/ops.test.ts.

/** Eksenin üst sınırı: 2, 4, 6, 8, 10, 20, 40… Yarısı hep tam sayıdır (ara çizgide kesirli sayı çıkmaz). */
export function niceMax(n: number): number {
  if (!Number.isFinite(n) || n <= 2) return 2;
  let base = 1;
  while (base * 10 < n) base *= 10;
  for (const k of [2, 4, 6, 8, 10]) if (k * base >= n) return k * base;
  return 10 * base;
}

/** Pay yüzdesi, tam sayı; payda sıfırsa 0. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/** `width × height` kutusunda günlük seri için çizgi yolu; bütün değerler sıfırsa tabanda düz çizgi. */
export function sparkPath(values: readonly number[], width: number, height: number): string {
  if (values.length === 0) return '';
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : 0;
  return values
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${(height - 1.5 - (v / max) * (height - 3)).toFixed(1)}`)
    .join(' ');
}
