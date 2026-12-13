// Hava tahmininin iç biçimi (WX-01; 41 §3.4, 40 §11). Sağlayıcıdan bağımsız: saatlik noktalar, mutlak zaman.
// Hücre 0,1° ızgara; hücre hesabı veritabanında (catalog.v_published_place_cell). Sağlayıcıya yalnız hücre merkezi
// gider (tesisin kesin konumu ya da kullanıcı konumu değil).

export interface WeatherCell {
  /** round(enlem × 10) */
  latE1: number;
  /** round(boylam × 10) */
  lonE1: number;
}

export interface ForecastHour {
  /** Saatin başlangıcı, epoch ms (UTC). */
  t: number;
  tempC: number;
  /** Önceki saatin toplamı. */
  precipMm: number | null;
  precipProb: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  /** WMO hava kodu (0–99). */
  code: number | null;
}

export interface Forecast {
  cell: WeatherCell;
  provider: 'open_meteo';
  model: string;
  /** Tahminin alındığı an; sağlayıcı üretim zamanı vermediği için "tahmin zamanı" olarak bu kullanılır. */
  fetchedAt: Date;
  hours: ForecastHour[];
}

/** Önbellekten okunan tahmin: taze (≤ 3 saat) ya da bozulmada eski (≤ 12 saat). */
export interface CellForecast {
  forecast: Forecast;
  freshness: 'fresh' | 'stale';
}

/** Tazelik (PRD §4.6): 3 saat. */
export const FRESH_MS = 3 * 60 * 60 * 1000;
/** Bozulmada kullanılabilecek en eski tahmin (RAD-06 AC3 `stale`). */
export const STALE_MS = 12 * 60 * 60 * 1000;
/** Kalıcı önbellekte tutulma süresi; daha eski hücre satırı ön ısıtmada silinir (40 §11.1). */
export const KEEP_MS = 48 * 60 * 60 * 1000;
/** PRD §4.6: MGM'nin açık API'si yok; uyarılar resmî değildir. */
export const WEATHER_NOTE = 'Resmî meteorolojik uyarı değildir; MGM uyarılarını kontrol edin.';
/** CC BY 4.0 atfı (10-api-feasibility B1.1); verinin gösterildiği yerde bağlantıyla. */
export const OPEN_METEO_ATTRIBUTION = 'Weather data by Open-Meteo.com';

/** Tek saat dilimi: Türkiye (UTC+3, yaz saati yok). Gün sınırları ve "bugün" bu dilime göre. */
export const WEATHER_TZ = 'Europe/Istanbul';

export function isCell(c: WeatherCell): boolean {
  return Number.isInteger(c.latE1) && Number.isInteger(c.lonE1) && Math.abs(c.latE1) <= 900 && Math.abs(c.lonE1) <= 1800;
}

export function cellCenter(c: WeatherCell): { lat: number; lon: number } {
  return { lat: c.latE1 / 10, lon: c.lonE1 / 10 };
}

/** Valkey anahtarı: `wx:v1:{lat}:{lon}:{modelSet}` (40 §11.1). Model kümesi: best match (`bm`). */
export function cacheKey(c: WeatherCell): string {
  return `wx:v1:${c.latE1}:${c.lonE1}:bm`;
}

const LIMITS = {
  tempC: [-90, 60],
  precipMm: [0, 500],
  precipProb: [0, 100],
  windKmh: [0, 500],
  gustKmh: [0, 500],
  code: [0, 99],
} as const;

function inRange(v: unknown, [lo, hi]: readonly [number, number], integer = false): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi && (!integer || Number.isInteger(v));
}

function optional(v: unknown, range: readonly [number, number], integer = false): number | null | undefined {
  if (v === null) return null;
  return inRange(v, range, integer) ? v : undefined;
}

/**
 * Saatlik noktaları doğrular: artan, saat başı, sınırlar içinde. Geçersiz değer bütün tahmini reddeder (yarım
 * doğrulanmış veri önbelleğe girmez). Sıcaklığı olmayan saat atlanır (kartta saatlik satır sıcaklık ister).
 */
export function validHours(raw: unknown[]): ForecastHour[] | null {
  if (raw.length === 0 || raw.length > 400) return null;
  const out: ForecastHour[] = [];
  let prev = -Infinity;
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null;
    const h = item as Record<string, unknown>;
    const t = h.t;
    if (typeof t !== 'number' || !Number.isInteger(t) || t % 3_600_000 !== 0 || t <= prev) return null;
    prev = t;
    const precipMm = optional(h.precipMm, LIMITS.precipMm);
    const precipProb = optional(h.precipProb, LIMITS.precipProb, true);
    const windKmh = optional(h.windKmh, LIMITS.windKmh);
    const gustKmh = optional(h.gustKmh, LIMITS.gustKmh);
    const code = optional(h.code, LIMITS.code, true);
    if ([precipMm, precipProb, windKmh, gustKmh, code].includes(undefined)) return null;
    if (h.tempC === null) continue;
    if (!inRange(h.tempC, LIMITS.tempC)) return null;
    out.push({
      t,
      tempC: h.tempC,
      precipMm: precipMm as number | null,
      precipProb: precipProb as number | null,
      windKmh: windKmh as number | null,
      gustKmh: gustKmh as number | null,
      code: code as number | null,
    });
  }
  return out.length > 0 ? out : null;
}

/** Satırda bir alan eksikse tahmin "kısmi" (41 §3.4 `status`). */
export function completeness(hours: ForecastHour[]): 'ok' | 'partial' {
  return hours.every((h) => h.precipMm !== null && h.precipProb !== null && h.windKmh !== null && h.gustKmh !== null && h.code !== null)
    ? 'ok'
    : 'partial';
}

/** jsonb satır biçimi (41 §3.4): `[{t, tempC, precipMm, precipProb, windKmh, gustKmh, code}]`, `t` ISO. */
export interface ForecastHourRow {
  t: string;
  tempC: number;
  precipMm: number | null;
  precipProb: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  code: number | null;
}

export function toRow(h: ForecastHour): ForecastHourRow {
  return { ...h, t: new Date(h.t).toISOString() };
}

export function fromRows(raw: unknown): ForecastHour[] | null {
  if (!Array.isArray(raw)) return null;
  const hours = raw.map((r: unknown) => {
    if (typeof r !== 'object' || r === null) return r;
    const row = r as Record<string, unknown>;
    return { ...row, t: typeof row.t === 'string' ? Date.parse(row.t) : row.t };
  });
  return validHours(hours);
}

/** Valkey değeri: yer kazanmak için saat başına dizi. */
interface CachedValue {
  v: 1;
  f: number;
  m: string;
  h: [number, number, number | null, number | null, number | null, number | null, number | null][];
}

export function encodeCached(f: Forecast): string {
  const value: CachedValue = {
    v: 1,
    f: f.fetchedAt.getTime(),
    m: f.model,
    h: f.hours.map((h) => [h.t, h.tempC, h.precipMm, h.precipProb, h.windKmh, h.gustKmh, h.code]),
  };
  return JSON.stringify(value);
}

export function decodeCached(cell: WeatherCell, raw: string): Forecast | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Partial<CachedValue>;
  if (c.v !== 1 || typeof c.f !== 'number' || !Number.isFinite(c.f) || typeof c.m !== 'string' || !/^[a-z0-9_]{1,40}$/.test(c.m)) {
    return null;
  }
  if (!Array.isArray(c.h)) return null;
  const hours = validHours(
    (c.h as unknown[]).map((a: unknown) => {
      if (!Array.isArray(a) || a.length !== 7) return null;
      const v = a as unknown[];
      return { t: v[0], tempC: v[1], precipMm: v[2], precipProb: v[3], windKmh: v[4], gustKmh: v[5], code: v[6] };
    }),
  );
  if (hours === null) return null;
  return { cell, provider: 'open_meteo', model: c.m, fetchedAt: new Date(c.f), hours };
}
