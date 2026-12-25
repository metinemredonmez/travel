// WCAG 2.2 renk hesabı (1.4.3, 1.4.11). https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio
export type Rgba = readonly [r: number, g: number, b: number, a: number];

/** Üstteki yarı saydam rengi alttakinin üstüne koyar. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3] + bottom[3] * (1 - top[3]);
  if (a === 0) return [0, 0, 0, 0];
  const mix = (i: 0 | 1 | 2): number => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a;
  return [mix(0), mix(1), mix(2), a];
}

function luminance([r, g, b]: Rgba): number {
  const part = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Büyük yazı: 24 px ve üstü ya da kalınsa 18,66 px ve üstü. */
export const textLimit = (px: number, weight: number): number => (px >= 24 || (px >= 18.66 && weight >= 700) ? 3 : 4.5);
