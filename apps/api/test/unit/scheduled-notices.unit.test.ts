// Zamanlanmış bildirimler (NOT-J): hava uyarısı eşikleri ve küme imzası, bildirim metinleri (Türkiye saati, gün
// sınırı), hava uyarısı olay şeması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEXTS } from '../../src/modules/notifications/notice-text.js';
import { weatherAlerts } from '../../src/modules/trips/weather-alert.js';
import { validateEventPayload } from '../../src/platform/events.js';
import { WEATHER_ALERT_PRECIP_PCT, WEATHER_ALERT_WIND_KMH } from '../../src/platform/trip-weather.js';

const TRIP = '0190a000-0000-7000-8000-000000000005';
const TRIP2 = '0190a000-0000-7000-8000-000000000015';
const DEC = '0190a000-0000-7000-8000-000000000007';
const DEC2 = '0190a000-0000-7000-8000-000000000017';

test('hava uyarısı: eşik PRD başlangıç değerleri; plan başına sıralı günler; yalnız aşan ölçü; imza türlerden', () => {
  assert.equal(WEATHER_ALERT_WIND_KMH, 50);
  assert.equal(WEATHER_ALERT_PRECIP_PCT, 70);
  const rows = [
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-16', wind_kmh: 12, precip_pct: 80.4 },
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-15', wind_kmh: 55.6, precip_pct: 20 },
    { trip_id: TRIP2, decision_id: DEC2, day: '2027-05-15', wind_kmh: 49.9, precip_pct: 69.9 },
    { trip_id: TRIP2, decision_id: DEC2, day: '2027-05-16', wind_kmh: 50, precip_pct: null },
  ];
  const out = weatherAlerts(rows);
  assert.deepEqual(
    out.map((a) => ({ tripId: a.tripId, decisionId: a.decisionId, days: a.days })),
    [
      { tripId: TRIP, decisionId: DEC, days: [{ date: '2027-05-15', windKmh: 56 }, { date: '2027-05-16', precipPct: 80 }] },
      { tripId: TRIP2, decisionId: DEC2, days: [{ date: '2027-05-16', windKmh: 50 }] },
    ],
  );
  for (const a of out) assert.match(a.signature, /^[0-9a-f]{32}$/);
  // Değerler değişse de aynı gün ve tür kümesi aynı imza; tür eklenince farklı.
  const again = weatherAlerts([
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-15', wind_kmh: 70, precip_pct: 10 },
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-16', wind_kmh: 0, precip_pct: 95 },
  ]);
  assert.equal(again[0]?.signature, out[0]?.signature);
  const changed = weatherAlerts([
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-15', wind_kmh: 70, precip_pct: 75 },
    { trip_id: TRIP, decision_id: DEC, day: '2027-05-16', wind_kmh: 0, precip_pct: 95 },
  ]);
  assert.notEqual(changed[0]?.signature, out[0]?.signature);
  assert.deepEqual(weatherAlerts([{ trip_id: TRIP, decision_id: DEC, day: '2027-05-15', wind_kmh: null, precip_pct: null }]), []);
  // Olay şeması: en az bir gün, günde en az bir ölçü, tam sayı ve aralık.
  const ok = { tripId: TRIP, decisionId: DEC, days: out[0]?.days ?? [] };
  assert.deepEqual(validateEventPayload('trip.weather_alert', ok), []);
  for (const bad of [
    { ...ok, days: [] },
    { ...ok, days: [{ date: '2027-05-15' }] },
    { ...ok, days: [{ date: '2027-05-15', windKmh: 55.5 }] },
    { ...ok, days: [{ date: '2027-05-15', precipPct: 101 }] },
    { ...ok, days: [{ date: '15.05.2027', windKmh: 55 }] },
    { ...ok, days: [{ date: '2027-05-15', windKmh: 55, note: 'x' }] },
  ]) {
    assert.notDeepEqual(validateEventPayload('trip.weather_alert', bad), [], JSON.stringify(bad));
  }
});

test('metinler: kapanış Türkiye saatiyle; hava uyarısı en çok 4 gün; hatırlatmalar; tek satır ve 300 karakter', () => {
  // 15 Mayıs 2027 15:00 UTC = 18:00 Europe/Istanbul; 21:30 UTC ertesi gün 00:30.
  assert.equal(TEXTS.pollClosingSoon('date', new Date('2027-05-15T15:00:00Z')), 'Tarih oylaması kapanmak üzere (son: 15 Mayıs 18:00). Oyunu ver.');
  assert.equal(TEXTS.pollClosingSoon('plan', new Date('2027-05-15T21:30:00Z')), 'Plan oylaması kapanmak üzere (son: 16 Mayıs 00:30). Oyunu ver.');
  assert.equal(TEXTS.tripCompleted(), 'Plan tamamlandı. Harcamaları ekle ve hesaplaşmayı kontrol et.');
  assert.equal(
    TEXTS.datesPassed('2027-05-16'),
    'Son tarih adayı (16 Mayıs) geçti ve karar verilmedi. Yeni tarih oylaması açabilir ya da planı iptal edebilirsin.',
  );
  assert.equal(
    TEXTS.weatherAlert([{ date: '2027-05-15', windKmh: 55 }, { date: '2027-05-16', windKmh: 60, precipPct: 80 }]),
    'Hava uyarısı — 15 Mayıs: rüzgâr 55 km/sa; 16 Mayıs: rüzgâr 60 km/sa, yağış olasılığı %80. Hazırlığını buna göre yap.',
  );
  const many = Array.from({ length: 16 }, (_, i) => ({ date: `2027-05-${String(10 + i).padStart(2, '0')}`, windKmh: 120, precipPct: 100 }));
  const long = TEXTS.weatherAlert(many);
  assert.ok(long.includes('ve 12 gün daha') && [...long].length <= 300 && !/[\r\n]/.test(long), long);
});
