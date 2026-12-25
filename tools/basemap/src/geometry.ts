// Harita altlığının geometrisi: çizgi birleştirme, kutuya kırpma, sadeleştirme ve denizin alana çevrilmesi.
import { MAP_SIZE } from '../../../apps/web/lib/map.ts';

export type Pt = [x: number, y: number];
export type Line = Pt[];
const W = MAP_SIZE.w, H = MAP_SIZE.h;

/** Uçları aynı düğümde buluşan ve yönü tutan parçaları birleştirir. Yönü ters olan çevrilir (`directed` değilse). */
export function chain(ways: readonly number[][]): number[][] {
  const starts = new Map<number, number[]>(), used = new Set<number>(), out: number[][] = [];
  ways.forEach((w, i) => { const s = w[0]!; starts.set(s, [...(starts.get(s) ?? []), i]); });
  const ends = new Set(ways.map((w) => w.at(-1)!));
  const walk = (i: number): void => {
    if (used.has(i)) return;
    used.add(i);
    const line = [...ways[i]!];
    for (;;) {
      const next = line.at(-1) === line[0] ? undefined : starts.get(line.at(-1)!)?.find((k) => !used.has(k));
      if (next === undefined) break;
      used.add(next);
      line.push(...ways[next]!.slice(1));
    }
    out.push(line);
  };
  // Önce başı boşta olan parçalar: zincir ortasından başlanmasın.
  ways.forEach((w, i) => { if (!ends.has(w[0]!)) walk(i); });
  ways.forEach((_, i) => walk(i));
  return joinReversed(out);
}

/** Göl ve il sınırında komşu parçalar ters yönde çizilmiş olabilir; açık uçlar iki yönde de eşlenir. */
function joinReversed(lines: number[][]): number[][] {
  const open = lines.filter((l) => l[0] !== l.at(-1)), closed = lines.filter((l) => l[0] === l.at(-1));
  while (open.length > 0) {
    let line = open.pop()!;
    for (;;) {
      const tail = line.at(-1)!, head = line[0]!;
      if (tail === head) break;
      let i = open.findIndex((l) => l[0] === tail || l.at(-1) === tail);
      if (i >= 0) { const l = open.splice(i, 1)[0]!; line = [...line, ...(l[0] === tail ? l : l.reverse()).slice(1)]; continue; }
      i = open.findIndex((l) => l[0] === head || l.at(-1) === head);
      if (i < 0) break;
      const l = open.splice(i, 1)[0]!;
      line = [...(l.at(-1) === head ? l : l.reverse()).slice(0, -1), ...line];
    }
    closed.push(line);
  }
  return closed;
}

export function area(l: Line): number {
  let s = 0;
  for (let i = 0; i < l.length - 1; i++) s += l[i]![0] * l[i + 1]![1] - l[i + 1]![0] * l[i]![1];
  return s / 2;
}

/** Liang–Barsky: parçanın kutu içindeki bölümü. */
function clip(a: Pt, b: Pt): [Pt, Pt] | null {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0]], [dx, W - a[0]], [-dy, a[1]], [dy, H - a[1]]] as const) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
}

export function clipLines(lines: readonly Line[]): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    let part: Line | null = null;
    const first = out.length;
    for (let i = 0; i < l.length - 1; i++) {
      const s = clip(l[i]!, l[i + 1]!);
      if (!s) { part = null; continue; }
      const last: Pt | undefined = part?.at(-1);
      if (!part || !last || last[0] !== s[0][0] || last[1] !== s[0][1]) out.push((part = [s[0]]));
      part.push(s[1]);
    }
    // Kapalı çizgi kutuyu kesiyorsa ilk ve son parça aslında tek parçadır.
    if (out.length - first > 1 && l[0]![0] === l.at(-1)![0] && l[0]![1] === l.at(-1)![1]) {
      const a = out[first]!, z = out.at(-1)!;
      if (a[0]![0] === z.at(-1)![0] && a[0]![1] === z.at(-1)![1]) { out[first] = [...z, ...a.slice(1)]; out.pop(); }
    }
  }
  return out;
}

/** Douglas–Peucker; özyinelemesiz. */
export function simplify(l: Line, tolerance: number): Line {
  if (l.length < 3) return l;
  const keep = new Uint8Array(l.length), stack: [number, number][] = [[0, l.length - 1]];
  keep[0] = keep[l.length - 1] = 1;
  while (stack.length > 0) {
    const [i, j] = stack.pop()!, [ax, ay] = l[i]!, dx = l[j]![0] - ax, dy = l[j]![1] - ay, len = Math.hypot(dx, dy);
    let far = 0, at = -1;
    for (let k = i + 1; k < j; k++) {
      const px = l[k]![0] - ax, py = l[k]![1] - ay, d = len === 0 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
      if (d > far) { far = d; at = k; }
    }
    if (far > tolerance) { keep[at] = 1; stack.push([i, at], [at, j]); }
  }
  return l.filter((_, i) => keep[i]);
}

/** Tam sayıya yuvarlanmış göreli SVG yolu. */
export function pathOf(lines: readonly Line[], close = false): string {
  let s = '';
  for (const l of lines) {
    let [px, py] = [Math.round(l[0]![0]), Math.round(l[0]![1])], part = '';
    const head = `M${px} ${py}`;
    for (const [x, y] of l.slice(1)) {
      const dx = Math.round(x) - px, dy = Math.round(y) - py;
      if (dx === 0 && dy === 0) continue;
      part += `${part && dx >= 0 ? ' ' : ''}${dx}${dy >= 0 ? ' ' : ''}${dy}`; px += dx; py += dy;
    }
    if (part) s += `${head}l${part}${close ? 'z' : ''}`;
  }
  return s;
}

/** Kutu kenarında saat yönünde yol: sol üst köşeden başlar. */
const along = ([x, y]: Pt): number => (y <= 0.01 ? x : x >= W - 0.01 ? W + y : y >= H - 0.01 ? W + H + (W - x) : 2 * W + H + (H - y));
const CORNERS: [number, Pt][] = [[0, [0, 0]], [W, [W, 0]], [W + H, [W, H]], [2 * W + H, [0, H]]];
const onEdge = ([x, y]: Pt): boolean => x <= 0.01 || y <= 0.01 || x >= W - 0.01 || y >= H - 0.01;

/**
 * Kıyı çizgisini deniz alanına çevirir. OSM'de kıyının sağı denizdir: çizgi kutudan çıkınca kenar boyunca saat yönünde
 * bir sonraki girişe kadar yürünür. Kapalı çizgiler (ada, iç deniz) aynı yola eklenir; dolgu kuralı `evenodd` olmalıdır.
 */
export function seaPath(coast: readonly Line[], tolerance: number): string {
  const round = 2 * (W + H), done: Line[] = [], open: Line[] = [];
  for (const l of coast) {
    const closed = l[0]![0] === l.at(-1)![0] && l[0]![1] === l.at(-1)![1];
    if (closed) { if (Math.abs(area(l)) > 60) done.push(simplify(l, tolerance)); continue; }
    if (!onEdge(l[0]!) || !onEdge(l.at(-1)!)) throw new Error(`Kıyı çizgisi kutunun içinde kopuyor: ${String(l[0])} → ${String(l.at(-1))}`);
    open.push(simplify(l, tolerance));
  }
  while (open.length > 0) {
    const ring = open.pop()!, home = along(ring[0]!);
    for (;;) {
      const from = along(ring.at(-1)!), ahead = (t: number): number => (t - from + round) % round || round;
      let best = -1, reach = ahead(home);
      open.forEach((l, i) => { const d = ahead(along(l[0]!)); if (d < reach) { reach = d; best = i; } });
      for (const [, c] of CORNERS.map(([t, c]) => [ahead(t), c] as const).filter(([d]) => d < reach).sort((a, b) => a[0] - b[0])) ring.push(c);
      if (best < 0) break;
      ring.push(...open.splice(best, 1)[0]!);
    }
    done.push(ring);
  }
  return pathOf(done, true);
}
