// Gökyüzü, hava, deniz ve kural metinleri: bilinmeyen değer uydurulmaz (WX-02, WX-03, PLC-03).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { airText, conditionNotes, type Conditions, darkText, hoursByDay, httpUrl, policyLines, pollenText, starsText, waterText, waveText } from './conditions.ts';

const sky: Conditions['sky'][number] = {
  date: '2026-12-26', sunrise: '2026-12-26T05:27:00Z', goldenHourFrom: '2026-12-26T14:00:00Z', sunset: '2026-12-26T14:38:00Z',
  darkFrom: '2026-12-26T16:14:00Z', darkUntil: '2026-12-27T03:51:00Z', moonIlluminationPct: 92, moonUpPct: 80, stargazing: 'poor', stargazingReason: 'moonlight',
};

test('gece saatleri İstanbul saatiyle; tam karanlık yoksa çizgi', () => {
  assert.equal(darkText(sky), '19:14–06:51');
  assert.equal(darkText({ ...sky, darkFrom: null, darkUntil: null }), '—');
  assert.equal(starsText(sky), 'Uygun değil (ay ışığı var)');
});

test('ölçüm yoksa sayı yerine çizgi; polen türleri Türkçe', () => {
  const air: Conditions['air']['days'][number] = { date: '2026-12-26', europeanAqi: 35, category: 'fair', pollen: [{ type: 'olive', maxGrainsPerM3: 12 }, { type: 'grass', maxGrainsPerM3: 3 }] };
  assert.deepEqual([airText(air), pollenText(air), airText(undefined), pollenText({ ...air, pollen: [] })], ['Makul', 'zeytin, çimen', '—', '—']);
  assert.deepEqual([waveText({ date: 'x', waveHeightMaxM: 0.64, waterTempC: null }), waterText({ date: 'x', waveHeightMaxM: null, waterTempC: 0 }), waveText(undefined)], ['0,6 m', '0°', '—']);
});

test('yalnız söylenecek durum yazılır: denizi olmayan tesiste deniz satırı yok', () => {
  const c = { air: { status: 'unavailable' }, sea: { status: 'not_applicable' } } as Conditions;
  assert.deepEqual(conditionNotes(c), ['Hava kalitesi şu an alınamıyor.']);
  assert.deepEqual(conditionNotes({ air: { status: 'available' }, sea: { status: 'stale' } } as Conditions), ['Deniz bilgisi eski; yenisi alınamadı.']);
});

test('saatlik tahmin üç saatte bir ve İstanbul gününe göre bölünür', () => {
  const hourly = Array.from({ length: 24 }, (_, i) => ({ time: new Date(Date.UTC(2026, 11, 25, 21 + i)).toISOString(), tempC: i }));
  const days = hoursByDay(hourly);
  assert.deepEqual(days.map((d) => [d.day, d.hours.length]), [['2026-12-26', 8]]);
  assert.equal(days[0]?.hours[1]?.tempC, 3);
});

test('kaynak adresi yalnız http(s) ise bağlantı olur', () => {
  assert.equal(httpUrl('https://www.ogm.gov.tr/x'), 'https://www.ogm.gov.tr/x');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//baska.example', '', null, undefined]) assert.equal(httpUrl(bad), null);
});

test('kapora ve iptal: bilinmeyen alan yazılmaz, sıfır ayrı okunur', () => {
  assert.deepEqual(policyLines(null), []);
  assert.deepEqual(policyLines({ depositPercent: 30, depositDueDays: 7, freeCancellationDays: null }), ['Kapora: %30, girişten en geç 7 gün önce gönderilir.']);
  assert.deepEqual(policyLines({ depositPercent: 0, depositDueDays: null, freeCancellationDays: 0 }), ['Kapora istenmiyor.', 'Giriş gününe kadar ücretsiz iptal.']);
  assert.deepEqual(policyLines({ depositPercent: 20, depositDueDays: null, freeCancellationDays: 3 }), ['Kapora: %20.', 'Girişten 3 gün öncesine kadar ücretsiz iptal.']);
});
