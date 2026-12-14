// Plan paylaşımı (PLC-06 AC1): paylaşılan kopyanın kuralı ve paylaşım token'ı. Saf fonksiyonlar; veritabanı yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Schemas } from '@travel/contract';
import { agePlanPrices } from '../../src/modules/radar/compose.js';
import { SHARE_SCHEMA_VERSION, shareBody, sharedPlanCacheControl } from '../../src/modules/radar/plan-shares.js';
import { hashShareToken, issueShareToken, SHARE_TOKEN_PATTERN, shareUrl } from '../../src/modules/radar/share-token.js';

type Plan = Schemas['PlanSuggestion'];

const PLACE = '01938a10-0000-7000-8000-000000000001';
const warning = (code: Schemas['Warning']['code']): Schemas['Warning'] => ({ code, severity: 'info', message: code });

function plan(): Plan {
  return {
    id: '01938a20-0000-7000-8000-000000000001',
    rank: 2,
    score: 71.5,
    scoreBreakdown: { total: 71.5 } as unknown as Schemas['ScoreBreakdown'],
    reasons: [{ component: 'drive', text: 'Yol: 1 sa 35 dk' }],
    region: { id: '01938a00-0000-7000-8000-000000000001', name: 'Sapanca–Kartepe' },
    accommodation: null,
    activities: [],
    food: [],
    travel: { driveMinutes: 95, approximate: true, note: 'Trafiksiz tahmini süre' },
    timeline: [
      { day: '2027-05-15', time: '10:45', kind: 'arrival', title: 'Varış: Göl', placeId: PLACE, experienceId: null, note: null },
      { day: '2027-05-15', time: '13:00', kind: 'activity', title: 'Yürüyüş', placeId: PLACE, experienceId: null, note: null },
      { day: '2027-05-15', time: '19:30', kind: 'meal', title: 'Akşam: Balıkçı', placeId: PLACE, experienceId: null, note: null },
      { day: '2027-05-16', time: '16:15', kind: 'departure', title: 'Dönüş', placeId: null, experienceId: null, note: null },
    ],
    weather: { status: 'unavailable', lowConfidence: false, days: [], forecastIssuedAt: null, note: null } as unknown as Schemas['WeatherSummary'],
    cost: { headcount: 2, perPerson: null, total: null, components: [], excludes: ['road_costs'], notice: 'Tahmini tutardır.' },
    warnings: [
      warning('heavy_rain'),
      warning('drive_time_approximate'),
      warning('over_budget'),
      warning('out_of_range_for_members'),
      warning('pet_policy_unverified'),
      warning('place_no_longer_listed'),
    ],
    outboundLinks: [],
    memberFit: { fitsAll: false, outOfRangeCount: 1, longestDriveMinutes: 140, averageDriveMinutes: 100 },
    disclaimer: 'beyan',
  };
}

test('paylaşım kopyası: sıra, puan, nedenler, yol, grup uyumu, bağlantı ve beyan yok', () => {
  const body = shareBody(plan());
  assert.deepEqual(Object.keys(body).sort(), ['accommodation', 'activities', 'cost', 'food', 'region', 'schemaVersion', 'timeline', 'warnings', 'weather']);
  assert.equal(body.schemaVersion, SHARE_SCHEMA_VERSION);
  const text = JSON.stringify(body);
  assert.equal(text.includes('Yol: 1 sa 35 dk'), false);
  assert.equal(text.includes('"driveMinutes"'), false);
  assert.equal(text.includes('longestDriveMinutes'), false);
});

test('paylaşım kopyası: varış ve dönüş saatsiz; diğer öğeler aynen; kaynak plan değişmez', () => {
  const source = plan();
  const before = JSON.stringify(source);
  const body = shareBody(source);
  assert.deepEqual(
    body.timeline.map((e) => [e.kind, e.time ?? null, e.day]),
    [
      ['arrival', null, '2027-05-15'],
      ['activity', '13:00', '2027-05-15'],
      ['meal', '19:30', '2027-05-15'],
      ['departure', null, '2027-05-16'],
    ],
  );
  assert.equal('time' in (body.timeline[0] as object), false);
  assert.equal(body.timeline[0]?.placeId, PLACE, 'günübirlikte fiyat çapası varış tesisinden okunur');
  assert.equal(JSON.stringify(source), before);
});

test('paylaşım kopyası: arayana bağlı uyarılar düşer, sıra korunur; kopya yaşlandırılabilir', () => {
  const body = shareBody(plan());
  assert.deepEqual(
    body.warnings.map((w) => w.code),
    ['heavy_rain', 'pet_policy_unverified'],
  );
  // Gözlemi olmayan kopya aynen döner (yaşlandırma yapısal alt türle çalışır).
  assert.equal(agePlanPrices(body, Date.now()), body);
});

test("paylaşım token'ı: 256 bit, base64url 43 karakter, her seferinde farklı; hash metnin kendisinden", () => {
  const a = issueShareToken();
  const b = issueShareToken();
  assert.match(a.token, SHARE_TOKEN_PATTERN);
  assert.equal(Buffer.from(a.token, 'base64url').length, 32);
  assert.notEqual(a.token, b.token);
  assert.deepEqual(a.hash, hashShareToken(a.token));
  assert.equal(a.hash.length, 32);
  assert.notDeepEqual(hashShareToken(`${a.token.slice(0, 42)}x`), a.hash);
  assert.equal(SHARE_TOKEN_PATTERN.test(`${a.token}A`), false);
  assert.equal(SHARE_TOKEN_PATTERN.test(a.token.replace(/./, '+')), false);
  assert.equal(shareUrl('https://staging.example.internal', a.token), `https://staging.example.internal/p/${a.token}`);
});

test('önbellek başlığı (denetim D-06): en çok 60 sn, kalan ömrü aşmaz, son dakikada yeniden doğrulama', () => {
  assert.equal(sharedPlanCacheControl(30 * 86_400), 'public, max-age=60');
  assert.equal(sharedPlanCacheControl(60), 'public, max-age=60');
  assert.equal(sharedPlanCacheControl(59.9), 'public, max-age=59, must-revalidate');
  assert.equal(sharedPlanCacheControl(1), 'public, max-age=1, must-revalidate');
  assert.equal(sharedPlanCacheControl(0), 'public, max-age=0, must-revalidate');
  assert.equal(sharedPlanCacheControl(-5), 'public, max-age=0, must-revalidate');
});
