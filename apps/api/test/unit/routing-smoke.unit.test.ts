// OSM güncellemesi duman testi karşılaştırması ve rapor denetimi (GEO-03; 40 §10.3 adım 3).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSmokeReport, compareSmoke, SMOKE_ORIGINS, SMOKE_TARGETS } from '../../src/modules/geo/index.js';
import type { MatrixCell } from '../../src/modules/geo/index.js';

const VERSION = 'osm-tr-2027-01-09/valhalla-3.9.3';
const grid = (f: (i: number, j: number) => number | null): MatrixCell[][] =>
  SMOKE_ORIGINS.map((_, i) => SMOKE_TARGETS.map((_, j) => ({ durationS: f(i, j), distanceM: f(i, j) === null ? null : 1000 })));
const base = grid((i, j) => 1800 + i * 600 + j * 300);

test('aynı süreler: 20 çift, sapma 0; %15 sınırda geçer, üstü hata', () => {
  const same = compareSmoke(base, base);
  assert.equal(same.pairs.length, 20);
  assert.equal(same.failures, 0);
  assert.equal(same.maxDeviation, 0);
  const edge = compareSmoke(base, grid((i, j) => Math.round((1800 + i * 600 + j * 300) * 1.15)));
  assert.equal(edge.failures, 0);
  const over = compareSmoke(base, grid((i, j) => (i === 2 && j === 1 ? Math.round((1800 + 1200 + 300) * 1.16) : 1800 + i * 600 + j * 300)));
  assert.equal(over.failures, 1);
  assert.deepEqual(
    over.pairs.filter((p) => p.flag !== 'ok').map((p) => [p.origin, p.target, p.flag]),
    [[SMOKE_ORIGINS[2]?.code, SMOKE_TARGETS[1]?.code, 'deviation']],
  );
  // Kısalma da sapmadır (yol ağı bozulması kısa yol üretebilir).
  assert.equal(compareSmoke(base, grid((i, j) => Math.round((1800 + i * 600 + j * 300) * 0.8))).failures, 20);
});

test('kaybolan bağlantı hata; zaten bağlantısız çift hata değil; ilk kurulumda aralık denetimi', () => {
  const lost = compareSmoke(base, grid((i, j) => (j === 2 ? null : 1800 + i * 600 + j * 300)));
  assert.equal(lost.failures, 5);
  assert.ok(lost.pairs.filter((p) => p.flag === 'lost').every((p) => p.target === 'igneada'));
  const wasNull = grid((i, j) => (j === 2 ? null : 1800 + i * 600 + j * 300));
  assert.equal(compareSmoke(wasNull, wasNull).failures, 0);
  // Etkin sürümde yoktu, adayda var: aralık denetimi (5 dk – 8 sa).
  assert.equal(compareSmoke(wasNull, grid((i, j) => (j === 2 ? 60 : 1800 + i * 600 + j * 300))).failures, 5);

  const first = compareSmoke(null, base);
  assert.equal(first.failures, 0);
  assert.equal(first.maxDeviation, null);
  assert.ok(first.pairs.every((p) => p.currentS === null && p.deviation === null));
  assert.equal(compareSmoke(null, grid((i) => (i === 0 ? null : 3600))).pairs.filter((p) => p.flag === 'unreachable').length, 4);
  assert.equal(compareSmoke(null, grid(() => 9 * 3600)).failures, 20);
});

test('rapor denetimi: sürüm, motor, yaş, çift sayısı, hata sayısı ve onay gerekçesi', () => {
  const now = Date.parse('2027-01-10T10:00:00Z');
  const cmp = compareSmoke(base, base);
  const report = {
    format: 1,
    createdAt: '2027-01-10T09:00:00.000Z',
    candidateVersion: VERSION,
    candidateEngine: '3.9.3',
    currentEngine: '3.9.3',
    threshold: 0.15,
    ...cmp,
    passed: true,
    acceptedReason: null,
  };
  assert.equal(checkSmokeReport(report, VERSION, now).ok, true);
  const reason = (r: unknown, v = VERSION) => {
    const c = checkSmokeReport(r, v, now);
    return c.ok ? 'ok' : c.reason;
  };
  assert.match(reason(report, 'osm-tr-2027-01-16/valhalla-3.9.3'), /başka sürüm/);
  assert.match(reason({ ...report, candidateEngine: '3.9.4' }), /motor sürümü/);
  assert.match(reason({ ...report, createdAt: '2027-01-01T09:00:00.000Z' }), /7 günden eski/);
  assert.match(reason({ ...report, createdAt: '2027-01-11T09:00:00.000Z' }), /7 günden eski/);
  assert.match(reason({ ...report, pairs: cmp.pairs.slice(1) }), /20 değil/);
  assert.match(reason({ ...report, format: 2 }), /biçimi/);
  assert.match(reason(null), /JSON nesnesi/);
  const bad = compareSmoke(base, grid(() => 100));
  assert.match(reason({ ...report, ...bad }), /onay gerekçesi yok/);
  assert.match(reason({ ...report, ...bad, failures: 0 }), /hata sayısı/);
  assert.match(reason({ ...report, ...bad, acceptedReason: 'kısa' }), /onay gerekçesi yok/);
  assert.equal(reason({ ...report, ...bad, acceptedReason: 'Köprü bakımda, sapma beklenen' }), 'ok');
});
