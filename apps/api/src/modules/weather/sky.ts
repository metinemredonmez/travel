// Güneş, ay ve gece karanlığı (WX-03). Saf hesap: sağlayıcı, ağ ve veritabanı yok. Düşük duyarlıklı bilinen formüller
// (Astronomical Almanac): güneş ~0,01°, ay ~0,3°; gün batımında hata bir dakikanın, ayın doğuşunda birkaç dakikanın altında.
// Ufuk düz sayılır: dağ ve ağaç gölgesi hesaba katılmaz.

const RAD = Math.PI / 180;
const DAY_MS = 86_400_000;
const J2000_MS = Date.UTC(2000, 0, 1, 12);
const STEP_MS = 10 * 60_000;

/** Güneş diskinin üst kenarı ufukta (kırılma dahil). */
export const SUNSET_ALTITUDE = -0.833;
/** Altın saat: güneş ufka 6° kala başlar. */
export const GOLDEN_ALTITUDE = 6;
/** Astronomik karanlık: güneş ufkun 18° altında. */
export const DARK_ALTITUDE = -18;
/** Ayın yer merkezli yüksekliği bunun üstündeyse görünür (paralaks ve kırılma dahil). */
const MOON_ALTITUDE = 0.125;

const sin = (deg: number): number => Math.sin(deg * RAD);
const cos = (deg: number): number => Math.cos(deg * RAD);

interface Ecliptic {
  lon: number;
  lat: number;
}

function sun(ms: number): Ecliptic {
  const n = (ms - J2000_MS) / DAY_MS;
  const g = 357.528 + 0.9856003 * n;
  return { lon: 280.46 + 0.9856474 * n + 1.915 * sin(g) + 0.02 * sin(2 * g), lat: 0 };
}

function moon(ms: number): Ecliptic {
  const t = (ms - J2000_MS) / DAY_MS / 36_525;
  return {
    lon:
      218.32 +
      481_267.881 * t +
      6.29 * sin(135.0 + 477_198.87 * t) -
      1.27 * sin(259.3 - 413_335.36 * t) +
      0.66 * sin(235.7 + 890_534.22 * t) +
      0.21 * sin(269.9 + 954_397.74 * t) -
      0.19 * sin(357.5 + 35_999.05 * t) -
      0.11 * sin(186.5 + 966_404.03 * t),
    lat:
      5.13 * sin(93.3 + 483_202.02 * t) +
      0.28 * sin(228.2 + 960_400.89 * t) -
      0.28 * sin(318.3 + 6_003.15 * t) -
      0.17 * sin(217.6 - 407_332.21 * t),
  };
}

/** Yer merkezli yükseklik (derece). */
function altitude(body: (ms: number) => Ecliptic, ms: number, lat: number, lon: number): number {
  const n = (ms - J2000_MS) / DAY_MS;
  const e = 23.439 - 0.0000004 * n;
  const p = body(ms);
  const x = cos(p.lat) * cos(p.lon);
  const y = cos(e) * cos(p.lat) * sin(p.lon) - sin(e) * sin(p.lat);
  const z = sin(e) * cos(p.lat) * sin(p.lon) + cos(e) * sin(p.lat);
  const ra = Math.atan2(y, x) / RAD;
  const dec = Math.asin(z);
  const hour = (18.697374558 + 24.06570982441908 * n) * 15 + lon - ra;
  return Math.asin(sin(lat) * Math.sin(dec) + cos(lat) * Math.cos(dec) * cos(hour)) / RAD;
}

export const sunAltitude = (ms: number, lat: number, lon: number): number => altitude(sun, ms, lat, lon);

/** Aydınlık yüzün payı, 0–1. */
export function moonIllumination(ms: number): number {
  const s = sun(ms);
  const m = moon(ms);
  return (1 - cos(m.lat) * cos(m.lon - s.lon)) / 2;
}

/** `[from, to)` içinde güneşin `level`i ilk geçtiği an (yükselirken ya da alçalırken); yoksa null. */
function crossing(from: number, to: number, level: number, rising: boolean, lat: number, lon: number): number | null {
  const above = (ms: number): boolean => sunAltitude(ms, lat, lon) > level;
  for (let t = from; t < to; t += STEP_MS) {
    const next = Math.min(t + STEP_MS, to);
    if (above(t) === above(next) || above(next) !== rising) continue;
    let [a, b] = [t, next];
    while (b - a > 1_000) {
      const mid = (a + b) / 2;
      if (above(mid) === rising) b = mid;
      else a = mid;
    }
    return Math.round(b / 60_000) * 60_000;
  }
  return null;
}

export interface SkyNight {
  date: string;
  sunrise: number;
  goldenHourFrom: number;
  sunset: number;
  /** Karanlık yoksa null (Türkiye enlemlerinde olmaz). */
  dark: { from: number; until: number } | null;
  /** Gece ortasında aydınlık yüzün payı, 0–1. */
  moonIllumination: number;
  /** Karanlık sürenin ay ufkun üstündeyken geçen payı, 0–1. */
  moonUp: number;
}

/** `date` gününün doğumu ve batımı, o akşamdan ertesi sabaha kadar olan gece. `midnight`: günün yerel 00:00'ı. */
export function skyOf(date: string, midnight: number, lat: number, lon: number): SkyNight {
  const noon = midnight + DAY_MS / 2;
  const sunrise = crossing(midnight, noon, SUNSET_ALTITUDE, true, lat, lon);
  const goldenHourFrom = crossing(noon, noon + DAY_MS / 2, GOLDEN_ALTITUDE, false, lat, lon);
  const sunset = crossing(noon, noon + DAY_MS / 2, SUNSET_ALTITUDE, false, lat, lon);
  if (sunrise === null || goldenHourFrom === null || sunset === null) throw new Error('Bu enlemde güneş her gün doğup batmıyor');
  const from = crossing(sunset, sunset + DAY_MS / 2, DARK_ALTITUDE, false, lat, lon);
  const until = from === null ? null : crossing(from + STEP_MS, from + DAY_MS, DARK_ALTITUDE, true, lat, lon);
  const dark = from === null || until === null ? null : { from, until };
  const middle = dark === null ? sunset + DAY_MS / 4 : (dark.from + dark.until) / 2;
  let [up, total] = [0, 0];
  if (dark !== null) {
    for (let t = dark.from; t < dark.until; t += STEP_MS) {
      total += 1;
      if (altitude(moon, t, lat, lon) > MOON_ALTITUDE) up += 1;
    }
  }
  return { date, sunrise, goldenHourFrom, sunset, dark, moonIllumination: moonIllumination(middle), moonUp: total === 0 ? 0 : up / total };
}

export type Stargazing = 'good' | 'fair' | 'poor' | 'unknown';
export type StargazingReason = 'clear_dark' | 'moonlight' | 'cloudy' | 'no_forecast' | 'no_darkness';

/** WMO hava kodu → açık gökyüzü payı: 0 açık, 1 çoğunlukla açık, 2 parçalı bulutlu; gerisi kapalı ya da yağışlı. */
const CLEAR: Record<number, number> = { 0: 1, 1: 1, 2: 0.5 };
/** Karanlık saatlerin en az bu kadarında tahmin yoksa puan verilmez. */
const MIN_COVERAGE = 0.6;

/**
 * Yıldız gözlemi puanı (ekibin kuralı, Varsayım): karanlıkta açık gökyüzü payı ve ay ışığı (aydınlık pay × ufkun üstünde kaldığı
 * pay). İyi: açık ≥ %70 ve ay ışığı ≤ %25. Zayıf: açık < %40 ya da ay ışığı > %75. Arası orta.
 */
export function stargazing(night: SkyNight, hours: readonly { t: number; code: number | null }[]): { rating: Stargazing; reason: StargazingReason } {
  if (night.dark === null) return { rating: 'poor', reason: 'no_darkness' };
  const { from, until } = night.dark;
  const inDark = hours.filter((h) => h.code !== null && h.t + 1_800_000 >= from && h.t + 1_800_000 < until);
  if (inDark.length < ((until - from) / 3_600_000) * MIN_COVERAGE) return { rating: 'unknown', reason: 'no_forecast' };
  const clear = inDark.reduce((sum, h) => sum + (CLEAR[h.code ?? 99] ?? 0), 0) / inDark.length;
  const light = night.moonIllumination * night.moonUp;
  if (clear < 0.4) return { rating: 'poor', reason: 'cloudy' };
  if (light > 0.75) return { rating: 'poor', reason: 'moonlight' };
  if (clear >= 0.7 && light <= 0.25) return { rating: 'good', reason: 'clear_dark' };
  return { rating: 'fair', reason: light > 0.25 ? 'moonlight' : 'cloudy' };
}
