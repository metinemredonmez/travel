// Gözlemlenebilirlik (P-08; 40 §16, NFR-14; LOG-01, LOG-02, RES-01): W3C iz bağlamı, Prometheus metin biçimi,
// yapılandırılmış JSON log ve kuyruk işinde izin ayrılması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JsonLogger } from '../../src/platform/json-logger.js';
import { MAX_SERIES_PER_METRIC, MetricsRegistry, statusClass } from '../../src/platform/metrics.js';
import { currentTrace, runWithTrace } from '../../src/platform/request-context.js';
import { childSpan, formatTraceparent, newTrace, parseTraceparent } from '../../src/platform/trace-context.js';
import { logFormat } from '../../src/platform/config.js';
import { TRACE_FIELD } from '../../src/platform/worker/bull.js';
import { splitTrace } from '../../src/platform/worker/jobs.js';

const PARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';

test('traceparent: W3C sürüm 00 okunur ve üretilir; bozuk, büyük harf, sıfır kimlik ve başka sürüm reddedilir', () => {
  assert.deepEqual(parseTraceparent(PARENT), { traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', sampled: true });
  assert.equal(parseTraceparent(PARENT.replace(/01$/, '00'))?.sampled, false);
  for (const bad of [
    undefined,
    null,
    42,
    '',
    PARENT.toUpperCase(),
    PARENT.replace(/^00/, 'ff'),
    PARENT.replace(/^00/, '01'),
    '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
    '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01',
    `${PARENT}-extra`,
    PARENT.slice(0, -1),
    '00-4bf92f3577b34da6a3ce929d0e0e473g-00f067aa0ba902b7-01',
  ]) {
    assert.equal(parseTraceparent(bad), null, String(bad));
  }
  const root = newTrace();
  assert.match(root.traceId, /^[0-9a-f]{32}$/);
  assert.match(root.spanId, /^[0-9a-f]{16}$/);
  const child = childSpan(root);
  assert.equal(child.traceId, root.traceId);
  assert.notEqual(child.spanId, root.spanId);
  assert.deepEqual(parseTraceparent(formatTraceparent(child)), child);
  assert.notEqual(newTrace().traceId, root.traceId);
});

test('iş izi: outbox izi aynı izde yeni span olarak sürer; izsiz iş yeni kök iz açar; iz alanı işleyiciye gitmez', async () => {
  const parent = parseTraceparent(PARENT)!;
  const seen = await runWithTrace(parent, async () => {
    await new Promise((r) => setTimeout(r, 1));
    return currentTrace();
  });
  assert.equal(seen?.traceId, parent.traceId);
  assert.notEqual(seen?.spanId, parent.spanId);
  const fresh = runWithTrace(null, () => currentTrace());
  assert.ok(fresh && fresh.traceId !== parent.traceId);
  assert.equal(currentTrace(), undefined, 'iş bittikten sonra bağlam sızmaz');

  assert.deepEqual(splitTrace({ eventId: 'e1', [TRACE_FIELD]: PARENT }), { data: { eventId: 'e1' }, traceparent: PARENT });
  assert.deepEqual(splitTrace({ eventId: 'e1', [TRACE_FIELD]: 'bozuk' }), { data: { eventId: 'e1' }, traceparent: undefined });
  assert.deepEqual(splitTrace({ eventId: 'e1' }), { data: { eventId: 'e1' }, traceparent: undefined });
});

test('Prometheus metin biçimi: sayaç, gösterge, birikimli histogram, etiket kaçışı; geçersiz ad ve etiket reddedilir', async () => {
  const r = new MetricsRegistry();
  const c = r.counter('demo_requests_total', 'İstekler\nçok satır', ['route', 'code']);
  c.inc({ route: '/v1/trips/{tripId}', code: '200' });
  c.inc({ route: '/v1/trips/{tripId}', code: '200' }, 2);
  c.inc({ route: 'a"b\\c\nd', code: '500' });
  c.inc({ route: '/x', code: '200' }, -1);
  assert.equal(c.value({ route: '/v1/trips/{tripId}', code: '200' }), 3);
  r.gauge('demo_age_seconds', 'Yaş').set({}, 12.5);
  const h = r.histogram('demo_seconds', 'Süre', ['route'], [0.1, 1]);
  h.observe({ route: '/a' }, 0.05);
  h.observe({ route: '/a' }, 0.5);
  h.observe({ route: '/a' }, 5);
  h.observe({ route: '/a' }, Number.NaN);
  const text = await r.render();
  for (const line of [
    '# HELP demo_requests_total İstekler\\nçok satır',
    '# TYPE demo_requests_total counter',
    'demo_requests_total{route="/v1/trips/{tripId}",code="200"} 3',
    'demo_requests_total{route="a\\"b\\\\c\\nd",code="500"} 1',
    '# TYPE demo_age_seconds gauge',
    'demo_age_seconds 12.5',
    '# TYPE demo_seconds histogram',
    'demo_seconds_bucket{route="/a",le="0.1"} 1',
    'demo_seconds_bucket{route="/a",le="1"} 2',
    'demo_seconds_bucket{route="/a",le="+Inf"} 3',
    'demo_seconds_sum{route="/a"} 5.55',
    'demo_seconds_count{route="/a"} 3',
  ]) {
    assert.ok(text.split('\n').includes(line), line);
  }
  assert.ok(!text.includes('{route="/x"'), 'negatif artış yazılmaz');
  assert.match(text, /^process_resident_memory_bytes \d+$/m);
  assert.throws(() => r.counter('Bad-Name', 'x'));
  assert.throws(() => r.counter('ok_total', 'x', ['le']));
  assert.throws(() => c.inc({ route: '/a' }), /etiketler/);
  assert.equal(r.counter('demo_requests_total', 'başka'), c, 'aynı ad aynı metrik');
  assert.deepEqual([statusClass(204), statusClass(429), statusClass(503), statusClass(42)], ['2xx', '4xx', '5xx', 'other']);
});

test('seri sınırı: aşan seri yazılmaz, metrics_series_dropped_total artar (bellek; RES-01)', async () => {
  const r = new MetricsRegistry();
  const c = r.counter('demo_flood_total', 'x', ['id']);
  for (let i = 0; i < MAX_SERIES_PER_METRIC + 25; i++) c.inc({ id: String(i) });
  const text = await r.render();
  assert.equal(text.split('\n').filter((l) => l.startsWith('demo_flood_total{')).length, MAX_SERIES_PER_METRIC);
  assert.ok(text.includes('metrics_series_dropped_total{metric="demo_flood_total"} 25'));
});

test('JSON log: tek satır, servis ve iz alanları, ikinci hat maskeleme; ayrılmış alanlar ezilemez', () => {
  const lines: string[] = [];
  const logger = new JsonLogger({ service: 'worker', env: 'ci', write: (l) => lines.push(l) });
  const parent = parseTraceparent(PARENT)!;
  runWithTrace(parent, () => {
    logger.warn(
      { event: 'demo.event', email: 'ece@example.test', token: 'oturum-degeri-0123456789', count: 3, traceId: 'sahte', level: 'fatal' },
      'Demo',
    );
  });
  logger.log('düz mesaj ece@example.test');
  logger.error(new Error('bağlantı hatası ece@example.test'), 'Db');
  logger.debug({ event: 'gizli' });
  assert.equal(lines.length, 3, 'debug düzeyi kapalı');
  const [first, second, third] = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.equal(first!.level, 'warn');
  assert.equal(first!.service, 'worker');
  assert.equal(first!.env, 'ci');
  assert.equal(first!.context, 'Demo');
  assert.equal(first!.event, 'demo.event');
  assert.equal(first!.count, 3);
  assert.equal(first!.traceId, parent.traceId, 'çağıran izi ezemez');
  assert.match(String(first!.spanId), /^[0-9a-f]{16}$/);
  assert.ok(!lines.join('\n').includes('ece@example.test'), 'e-posta logda');
  assert.ok(!lines.join('\n').includes('oturum-degeri'), 'token logda');
  assert.equal(second!.traceId, undefined, 'bağlam dışında iz yok');
  assert.equal(third!.level, 'error');
  assert.equal(third!.errorName, 'Error');
  assert.ok(typeof third!.stack === 'string' && third!.stack.length <= 4096);
  assert.match(String(first!.ts), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
});

test('LOG_FORMAT: staging/prod varsayılanı json, pretty reddedilir; yerelde pretty; bilinmeyen değer başlatmaz', () => {
  assert.equal(logFormat({ APP_PROFILE: 'prod' }), 'json');
  assert.equal(logFormat({ APP_PROFILE: 'staging', LOG_FORMAT: 'json' }), 'json');
  assert.throws(() => logFormat({ APP_PROFILE: 'prod', LOG_FORMAT: 'pretty' }), /yalnız local\/ci/);
  assert.equal(logFormat({ APP_PROFILE: 'local' }), 'pretty');
  assert.equal(logFormat({ APP_PROFILE: 'ci', LOG_FORMAT: 'json' }), 'json');
  assert.throws(() => logFormat({ APP_PROFILE: 'local', LOG_FORMAT: 'xml' }), /Geçersiz LOG_FORMAT/);
});
