// Gözlemlenebilirlik uçtan uca (P-08; 40 §16, 43-api §12, NFR-14; LOG-01, LOG-02, OPS-01). Gerçek PostgreSQL + Valkey.
// - İnternetten gelen `traceparent` ve `X-Request-Id` kabul edilmez; her istek yeni iz başlatır.
// - Olay outbox'a iz ve istek kimliğiyle yazılır; röle izi işe taşır (aynı iz), iş gövdesinde ayrı alanla.
// - Metrikler yalnız iç sağlık portunda: rota şablonu etiketlenir, ham yol ve kimlik etikete girmez.
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { loadWorkerConfig, type WorkerConfig } from '../src/platform/config.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { startHealthServer } from '../src/platform/health-server.js';
import { metrics } from '../src/platform/metrics.js';
import type { JobData, QueueName } from '../src/platform/queues.js';
import { DATABASE } from '../src/platform/tokens.js';
import { parseTraceparent } from '../src/platform/trace-context.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { JobQueues, type JobPublisher, type PublishOptions, TRACE_FIELD } from '../src/platform/worker/bull.js';
import { OutboxRelay } from '../src/platform/worker/outbox-relay.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';

const ORIGIN = 'http://127.0.0.1:3000';
const INBOUND = '00-11111111111111111111111111111111-2222222222222222-01';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let healthBase = '';
let health: Server;
let config: WorkerConfig;
let worker: ReturnType<typeof createDatabase>;

class Recorder implements JobPublisher {
  readonly calls: { queue: QueueName; name: string; opts: PublishOptions }[] = [];
  add<Q extends QueueName>(queue: Q, name: string, _data: JobData[Q], opts: PublishOptions): Promise<void> {
    this.calls.push({ queue, name, opts });
    return Promise.resolve();
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function client(): Promise<{ cookie: string; csrf: string }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Ece', 'admin_seed') RETURNING id",
    [`gozlem.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({});
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const port = await freePort();
  health = startHealthServer('127.0.0.1', port, () => Promise.resolve(true), () => metrics.render());
  healthBase = `http://127.0.0.1:${port}`;
  config = loadWorkerConfig();
  worker = createDatabase(config.databaseUrl, 'worker');
});

after(async () => {
  health.close();
  await app.close();
  await worker.db.destroy();
});

test('gelen traceparent ve X-Request-Id yok sayılır; olay outbox\'a istek kimliği ve yeni izle yazılır; röle izi işe taşır', async () => {
  const c = await client();
  const headers = { origin: ORIGIN, 'content-type': 'application/json', cookie: c.cookie, [CSRF_HEADER]: c.csrf };
  const trip = await fetch(`${base}/v1/trips`, {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': `k-${uuidv7()}` },
    body: JSON.stringify({ title: 'Göl kampı' }),
  });
  assert.equal(trip.status, 201);
  const tripId = ((await trip.json()) as Schemas['Trip']).id;
  const day = (d: number) => new Date(Date.now() + 3 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);
  const poll = await fetch(`${base}/v1/trips/${tripId}/polls`, {
    method: 'POST',
    headers: { ...headers, traceparent: INBOUND, 'x-request-id': 'sahte-istek' },
    body: JSON.stringify({ type: 'date', options: [{ startDate: day(5), endDate: day(6) }] }),
  });
  assert.equal(poll.status, 201);
  const requestId = poll.headers.get('x-request-id');
  assert.ok(requestId && requestId !== 'sahte-istek');
  assert.equal(poll.headers.get('traceparent'), null, 'iz yanıtta dönmez');
  const pollId = ((await poll.json()) as Schemas['Poll']).id;

  const [row] = await asOwner<{ id: string; metadata: { requestId?: string; traceparent?: string } }>(
    "SELECT id, metadata FROM platform.outbox WHERE event_type = 'poll.opened' AND aggregate_id = $1",
    [pollId],
  );
  assert.ok(row);
  assert.equal(row.metadata.requestId, requestId);
  const trace = parseTraceparent(row.metadata.traceparent);
  assert.ok(trace, 'outbox satırında geçerli traceparent');
  assert.notEqual(trace.traceId, '11111111111111111111111111111111', 'gelen iz kabul edilmedi');

  // Röle izi işe taşır (aynı değer; iş tarafında yeni span açılır).
  const recorder = new Recorder();
  const relay = new OutboxRelay(worker.db, worker.pool, config, recorder);
  for (let i = 0; i < 20 && !recorder.calls.some((x) => x.opts.traceparent === row.metadata.traceparent); i++) await relay.runOnce();
  const call = recorder.calls.find((x) => x.name === 'poll.opened' && x.opts.traceparent === row.metadata.traceparent);
  assert.ok(call, 'poll.opened işi izle eklendi');

  // Gerçek kuyrukta iz, işin gövdesinde ayrı alanda durur (işleyiciye verilmeden ayrılır; birim testi).
  const queues = new JobQueues(config);
  try {
    const jobId = `gozlem-${run}`;
    await queues.add('email-send', 'email.queued', { emailOutboxId: jobId }, { jobId, traceparent: row.metadata.traceparent! });
    const job = await (await queues.queue('email-send')).getJob(jobId);
    assert.equal((job?.data as Record<string, unknown>)[TRACE_FIELD], row.metadata.traceparent);
    await job?.remove();
  } finally {
    await queues.onApplicationShutdown();
  }
});

test('metrikler yalnız iç portta: rota şablonu ve durum kodu etiketlenir; ham yol, kimlik ve e-posta etikete girmez', async () => {
  const tripId = uuidv7();
  await fetch(`${base}/v1/regions`, { headers: { origin: ORIGIN } });
  await fetch(`${base}/v1/trips/${tripId}`, { headers: { origin: ORIGIN } });
  await fetch(`${base}/yok/olan/yol?email=ece@example.test`, { headers: { origin: ORIGIN } });

  const pub = await fetch(`${base}/metrics`);
  assert.equal(pub.status, 404, 'genel portta metrik yok');
  const res = await fetch(`${healthBase}/metrics`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/plain; version=0.0.4; charset=utf-8');
  const text = await res.text();
  assert.match(text, /^http_server_requests_total\{method="GET",route="\/v1\/regions",code="200"\} \d+$/m);
  assert.match(text, /^http_server_requests_total\{method="GET",route="\/v1\/trips\/\{tripId\}",code="401"\} \d+$/m);
  assert.match(text, /^http_server_requests_total\{method="GET",route="unmatched",code="404"\} \d+$/m);
  assert.match(text, /^http_server_requests_total\{method="POST",route="\/v1\/trips\/\{tripId\}\/polls",code="201"\} \d+$/m);
  assert.match(text, /^http_server_request_duration_seconds_bucket\{method="GET",route="\/v1\/regions",status_class="2xx",le="\+Inf"\} \d+$/m);
  assert.match(text, /^outbox_published_total\{event_type="poll\.opened",queue="[a-z-]+"\} \d+$/m);
  assert.ok(!text.includes(tripId), 'ham kimlik etikette');
  assert.ok(!text.includes('example.test') && !text.includes('/yok/olan'), 'ham yol ya da e-posta etikette');
  assert.equal((await fetch(`${healthBase}/readyz`)).status, 200);
  assert.equal((await fetch(`${healthBase}/metrics`, { method: 'POST' })).status, 405);
});
