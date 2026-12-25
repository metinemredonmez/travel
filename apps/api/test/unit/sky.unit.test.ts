// Güneş, ay ve yıldız gözlemi (WX-03). Bilinen gök olaylarıyla karşılaştırılır: 12.08.2026 tam güneş tutulması (yeni ay) ve
// 28.08.2026 ay tutulması (dolunay); gündönümünde İstanbul'un gün uzunluğu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moonIllumination, type SkyNight, skyOf, stargazing, sunAltitude } from '../../src/modules/weather/sky.js';

const IST = { lat: 41.0, lon: 29.0 };
const midnight = (d: string): number => Date.parse(`${d}T00:00:00+03:00`);
const minutes = (ms: number): number => {
  const d = new Date(ms + 3 * 3_600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const near = (actual: number, expected: number, within: number, what: string): void =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual} ≠ ${expected} (±${within})`);

test('gün batımı ve doğumu gündönümünde beklenen saatte; gece sırası doğru', () => {
  const s = skyOf('2026-06-21', midnight('2026-06-21'), IST.lat, IST.lon);
  near(minutes(s.sunrise), 5 * 60 + 32, 3, 'yaz gündoğumu');
  near(minutes(s.sunset), 20 * 60 + 39, 3, 'yaz gün batımı');
  const w = skyOf('2026-12-21', midnight('2026-12-21'), IST.lat, IST.lon);
  near(minutes(w.sunrise), 8 * 60 + 25, 3, 'kış gündoğumu');
  near(minutes(w.sunset), 17 * 60 + 38, 3, 'kış gün batımı');
  for (const x of [s, w]) {
    assert.ok(x.dark);
    assert.ok(x.sunrise < x.goldenHourFrom && x.goldenHourFrom < x.sunset && x.sunset < x.dark.from && x.dark.from < x.dark.until);
    near(sunAltitude(x.sunset, IST.lat, IST.lon), -0.833, 0.1, 'batımda yükseklik');
    near(sunAltitude(x.dark.from, IST.lat, IST.lon), -18, 0.1, 'karanlıkta yükseklik');
  }
  assert.ok(w.dark && s.dark && w.dark.until - w.dark.from > 2 * (s.dark.until - s.dark.from), 'kış gecesi daha uzun');
});

test('ay: tutulma anında yeni ay ve dolunay; ilk dördünde yarım', () => {
  near(moonIllumination(Date.UTC(2026, 7, 12, 17, 46)), 0, 0.005, 'yeni ay');
  near(moonIllumination(Date.UTC(2026, 7, 28, 4, 13)), 1, 0.005, 'dolunay');
  near(moonIllumination(Date.UTC(2026, 7, 20, 2, 46)), 0.5, 0.03, 'ilk dördün');
  // Dolunay bütün gece, yeni ay hiç ufkun üstünde değildir.
  assert.ok(skyOf('2026-08-27', midnight('2026-08-27'), IST.lat, IST.lon).moonUp > 0.95);
  assert.ok(skyOf('2026-08-12', midnight('2026-08-12'), IST.lat, IST.lon).moonUp < 0.05);
});

test('yıldız gözlemi puanı: bulut, ay ışığı, tahmin yokluğu ve karanlık', () => {
  const from = Date.UTC(2027, 4, 15, 19);
  const until = from + 6 * 3_600_000;
  const night = (over: Partial<SkyNight> = {}): SkyNight => ({
    date: '2027-05-15', sunrise: 0, goldenHourFrom: 0, sunset: 0, dark: { from, until }, moonIllumination: 0.1, moonUp: 0.5, ...over,
  });
  const hours = (codes: (number | null)[]) => codes.map((code, i) => ({ t: from + i * 3_600_000, code }));
  const of = (n: SkyNight, codes: (number | null)[]) => Object.values(stargazing(n, hours(codes))).join(':');
  assert.equal(of(night(), [0, 0, 1, 1, 0, 0]), 'good:clear_dark');
  assert.equal(of(night({ moonIllumination: 0.8, moonUp: 0.5 }), [0, 0, 1, 1, 0, 0]), 'fair:moonlight');
  assert.equal(of(night({ moonIllumination: 1, moonUp: 1 }), [0, 0, 1, 1, 0, 0]), 'poor:moonlight');
  assert.equal(of(night(), [0, 2, 2, 3, 0, 3]), 'fair:cloudy');
  assert.equal(of(night(), [3, 3, 61, 3, 0, 45]), 'poor:cloudy');
  assert.equal(of(night(), [0, null, null, null, 0, 0]), 'unknown:no_forecast');
  assert.equal(of(night({ dark: null }), [0]), 'poor:no_darkness');
  assert.equal(of(night(), []), 'unknown:no_forecast');
});
