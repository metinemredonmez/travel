// Analitik sözlüğü, boyut biçimi, takma kimlik ve rapor biçimi (PLT-01; 30-prd §13; LOG-02, DAT).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SURFACES } from '../../src/modules/outbound/redirect-token.js';
import { ANALYTICS_EVENTS, analyticsRef, DIMENSION, validMark } from '../../src/platform/analytics.js';
import { type AnalyticsReport, formatAnalyticsReport } from '../../src/platform/analytics-report.js';
import { REPORT_REASONS } from '../../src/platform/events.js';

const MIGRATION = fileURLToPath(new URL('../../../../../packages/db/migrations/0045_analytics.sql', import.meta.url));

test('sözlük: koddaki olay adları veritabanı kısıtıyla birebir aynı (PRD §13)', () => {
  const sql = readFileSync(MIGRATION, 'utf8');
  const fn = sql.slice(sql.indexOf('CREATE FUNCTION platform.analytics_name_ok'), sql.indexOf('CREATE FUNCTION platform.analytics_dimension_ok'));
  const names = [...fn.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(names, [...ANALYTICS_EVENTS]);
  assert.equal(new Set(ANALYTICS_EVENTS).size, 24);
});

test('boyut: koddaki her değer biçime uyar; ad, e-posta, kimlik ve serbest metin uymaz', () => {
  const used = [
    ...['going', 'maybe', 'not_going'].map((v) => `rsvp=${v}`),
    ...['date', 'plan'].map((v) => `poll=${v}`),
    ...['live', 'decision'].map((v) => `basis=${v}`),
    ...['accommodation', 'food', 'groceries', 'fuel', 'activity', 'transport', 'other'].map((v) => `category=${v}`),
    ...['linked', 'merged'].map((v) => `outcome=${v}`),
    ...['guest', 'user'].map((v) => `as=${v}`),
    ...REPORT_REASONS.map((v) => `reason=${v}`),
    ...SURFACES.map((v) => `surface=${v}`),
  ];
  for (const d of used) assert.ok(DIMENSION.test(d) && validMark('rsvp_set', { dimension: d }), d);
  for (const d of ['', 'Ad=Ece', 'email=ece@example.test', 'trip=0190f3a2-7b1c-7d4e-8f00-000000000000', 'rsvp=going now', 'a=b=c', `rsvp=${'g'.repeat(20)}`, 'rsvp=Going']) {
    assert.equal(DIMENSION.test(d), false, d);
  }
  assert.equal(validMark('page_viewed', {}), false);
  assert.equal(validMark('trip_created', { tripId: 'not-a-uuid' }), false);
  assert.equal(validMark('trip_created', { tripId: '0190f3a2-7b1c-7d4e-8f00-000000000000' }), true);
});

test('takma kimlik: 32 bayt, kararlı, büyük/küçük harften bağımsız; tür ve pepper ayrı alan', () => {
  const pepper = 'p'.repeat(32);
  const id = '0190f3a2-7b1c-7d4e-8f00-00000000abcd';
  const a = analyticsRef(pepper, 'actor', id);
  assert.equal(a.length, 32);
  assert.ok(a.equals(analyticsRef(pepper, 'actor', id.toUpperCase())));
  assert.ok(!a.equals(analyticsRef(pepper, 'trip', id)));
  assert.ok(!a.equals(analyticsRef('q'.repeat(32), 'actor', id)));
  assert.ok(!a.toString('hex').includes(id.replaceAll('-', '')));
});

test('rapor biçimi: toplu sayılar; boş olay da listelenir', () => {
  const report: AnalyticsReport = {
    generatedAt: '2026-12-17T10:00:00.000Z',
    weeks: 2,
    days: 28,
    northStar: [
      { weekStart: '2026-12-07', decidedTrips: 3 },
      { weekStart: '2026-12-14', decidedTrips: 5 },
    ],
    events: ANALYTICS_EVENTS.map((name) => ({
      name,
      total: name === 'rsvp_set' ? 7 : 0,
      byDimension: name === 'rsvp_set' ? [{ dimension: 'rsvp=going', count: 7 }] : [],
      consentedEvents: name === 'rsvp_set' ? 2 : 0,
      consentedActors: name === 'rsvp_set' ? 1 : 0,
    })),
  };
  const text = formatAnalyticsReport(report);
  assert.match(text, /2026-12-14\s+5/);
  assert.match(text, /rsvp_set\s+7\s+rızalı\s+2 \/\s+1/);
  assert.match(text, /rsvp=going\s+7/);
  assert.match(text, /ai_parse_corrected\s+0/);
});
