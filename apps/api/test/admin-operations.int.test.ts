// Sistem durumu, gönderimler ve raporlar uçtan uca (ADM-10; A-14, A-19, A-20; 0063, 0069–0071; 43-openapi-admin.yaml).
// Yalnız admin rolü okur (AZ-05); komut yeniden doğrulama, CSRF ve gerekçe ister, denetim kaydına yazılır (SES-02,
// LOG-01) ve worker tarafından veritabanından alınıp uygulanır; alıcı adresi ve numarası yanıtta yok (LOG-02); eski
// bilgiyle "çalışıyor" denmez (EXC-01). Gerçek PostgreSQL + Valkey; dışarıya istek yok.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ANALYTICS_EVENTS } from '../src/platform/analytics-events.js';
import { ApiHeartbeat } from '../src/platform/api-heartbeat.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { QUEUES, SCHEDULES } from '../src/platform/queues.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { JobQueues } from '../src/platform/worker/bull.js';
import { JobHistory } from '../src/platform/worker/job-history.js';
import { JobMonitor } from '../src/platform/worker/job-monitor.js';
import type { JobRunner } from '../src/platform/worker/jobs.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, nextCode, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const REASON = 'Aktarıcı düzeldi, bekleyenler gitsin.';
const MAIL = `deniz.gizli.${run}@example.com`;
const PHONE = '+905551239876';
let app: NestExpressApplication | undefined;
let worker: INestApplicationContext | undefined;
let base = '';
let boss: { account: Account; client: Client; id: string };
let helper: { account: Account; client: Client; id: string };
const { call, signIn, csrf } = adminHttp(() => base);

interface Page<T> {
  items: T[];
  page: { nextCursor: string | null; limit: number };
}
interface Queue {
  queue: string;
  health: string;
  schedule: { pattern: string; timezone: string } | null;
  waiting: number;
  failed: number;
  paused: boolean;
  nextRunAt: string | null;
  capturedAt: string | null;
  lastOkAt: string | null;
  lastFailure: { outcome: string; errorCode: string | null } | null;
  last24h: { ok: number; retry: number; dead: number };
  openCommand: string | null;
}
interface Status {
  services: { service: string; state: string; instances: number }[];
  queues: Queue[];
}
interface Run {
  id: string;
  queue: string;
  jobId: string;
  trigger: string;
  attempt: number;
  outcome: string;
  errorCode: string | null;
  retryable: boolean;
}
interface Command {
  id: string;
  queue: string;
  kind: string;
  jobRunId: string | null;
  status: string;
  resultCode: string | null;
  affected: number | null;
  requestedBy: { id: string; displayName: string };
  finishedAt: string | null;
}
interface Delivery {
  id: string;
  toMasked: string | null;
  status: string;
  reasonCode: string | null;
}

const PATHS = [
  '/admin/v1/system/status',
  '/admin/v1/system/job-runs',
  '/admin/v1/system/job-commands',
  '/admin/v1/system/retention',
  '/admin/v1/deliveries/summary',
  '/admin/v1/deliveries/emails',
  '/admin/v1/deliveries/sms',
  '/admin/v1/deliveries/iys',
  '/admin/v1/deliveries/push',
  '/admin/v1/analytics/summary',
  '/admin/v1/analytics/demand',
  '/admin/v1/analytics/place-questions',
];

async function adminWith(label: string, role: string): Promise<{ account: Account; client: Client; id: string }> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { account, client, id: me.id };
}

async function reauth(a: { account: Account; client: Client }): Promise<void> {
  const r = await call<Problem>('POST', '/admin/v1/auth/password/reauth', a.client, { password: PASSWORD, code: await nextCode(a.account) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

/** 200 yanıtı alır ve sözleşme şemasıyla doğrular. */
async function get<T>(path: string, schema: string): Promise<T> {
  const r = await call<T & Problem>('GET', path, boss.client);
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate(schema, { ...r.body }), [], path);
  return r.body;
}
async function list<T>(path: string, item: string): Promise<Page<T>> {
  const r = await call<Page<T> & Problem>('GET', path, boss.client);
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
  for (const x of r.body.items) assert.deepEqual(validate(`#/components/schemas/${item}`, { ...x }), [], path);
  assert.deepEqual(validate('#/components/schemas/PageInfo', { ...r.body.page }), []);
  return r.body;
}
const status = () => get<Status>('/admin/v1/system/status', '#/components/schemas/SystemStatus');
const queueOf = async (name: string): Promise<Queue> => (await status()).queues.find((q) => q.queue === name) as Queue;
const command = (queue: string, body: unknown, who: Client | null = boss.client) => call<Command & Problem>('POST', `/admin/v1/system/queues/${queue}/commands`, who, body);
const expired = () =>
  asOwner(`UPDATE platform.job_command SET status = 'expired', finished_at = now(), result_code = 'test_reset' WHERE status = 'pending'`);

function problem(res: { status: number; body: Problem }, code: number, name: string): void {
  assert.equal(res.status, code, JSON.stringify(res.body));
  assert.equal(res.body.code, name, JSON.stringify(res.body));
}

async function until<T>(fn: () => Promise<T | undefined>, what: string, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v !== undefined) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Zaman aşımı: ${what}`);
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ MAIL_FILE_DIR: await mkdtemp(join(tmpdir(), 'travel-ops-mail-')), JOB_SNAPSHOT_MS: '250', JOB_COMMAND_POLL_MS: '50' });
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-ops-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(
      Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]])),
    ),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  await expired();
  await asOwner('DELETE FROM platform.queue_state');
  await asOwner('DELETE FROM platform.service_heartbeat');
  await asOwner('DELETE FROM assistant.service_state');
  await asOwner('DELETE FROM platform.job_run');
  // Uygulama ileti kimliğini her zaman uuidv7 üretir (sayfa sırası buna dayanır); veritabanı testlerinin rastgele kimlikli
  // artıkları aynı deneme veritabanında kalır ve listenin başına düşer.
  for (const table of ['email_outbox', 'sms_outbox']) await asOwner(`DELETE FROM notifications.${table} WHERE uuid_extract_version(id) IS DISTINCT FROM 7`);
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  boss = await adminWith('ops-admin', 'admin');
  helper = await adminWith('ops-destek', 'support');
});

after(async () => {
  try {
    await worker?.close();
    await app?.close();
  } finally {
    await asOwner(`DELETE FROM notifications.email_outbox WHERE to_address = $1`, [MAIL]);
    await asOwner(`DELETE FROM notifications.sms_outbox WHERE to_number = $1`, [PHONE]);
    await asOwner('DELETE FROM platform.job_run');
  }
});

test('yetki: oturumsuz 401, başka rol 403; bilinmeyen parametre ve geçersiz süzgeç 422', async () => {
  for (const path of PATHS) {
    problem(await call<Problem>('GET', path, null), 401, 'unauthenticated');
    problem(await call<Problem>('GET', path, helper.client), 403, 'forbidden');
    const ok = await call<Problem>('GET', path, boss.client);
    assert.equal(ok.status, 200, `${path}: ${JSON.stringify(ok.body)}`);
    assert.equal((await call<Problem>('GET', `${path}?bilinmeyen=1`, boss.client)).status, 422, path);
  }
  const bad: [string, string][] = [
    ['/admin/v1/system/job-runs?outcome=basarili', '#/query/outcome'],
    ['/admin/v1/system/job-runs?queue=A%20B', '#/query/queue'],
    ['/admin/v1/system/job-runs?from=2026-12-23', '#/query/from'],
    ['/admin/v1/system/job-runs?from=2026-12-23T10:00:00Z&to=2026-12-23T09:00:00Z', '#/query/to'],
    ['/admin/v1/system/job-runs?limit=101', '#/query/limit'],
    ['/admin/v1/system/job-commands?status=acik', '#/query/status'],
    ['/admin/v1/deliveries/emails?status=queued', '#/query/status'],
    ['/admin/v1/deliveries/emails?category=reklam', '#/query/category'],
    ['/admin/v1/deliveries/emails?template=Trip%27', '#/query/template'],
    ['/admin/v1/deliveries/sms?status=pending', '#/query/status'],
    ['/admin/v1/deliveries/iys?cursor=bozuk', '#/query/cursor'],
    ['/admin/v1/deliveries/push?status=pending', '#/query/status'],
    ['/admin/v1/deliveries/push?cursor=bozuk', '#/query/cursor'],
    ['/admin/v1/analytics/summary?weeks=105', '#/query/weeks'],
    ['/admin/v1/analytics/summary?days=0', '#/query/days'],
    ['/admin/v1/analytics/demand?days=31', '#/query/days'],
    ['/admin/v1/analytics/demand?days=7&days=8', '#/query/days'],
    ['/admin/v1/analytics/place-questions?days=91', '#/query/days'],
  ];
  for (const [path, pointer] of bad) {
    const r = await call<Problem>('GET', path, boss.client);
    assert.equal(r.status, 422, `${path}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.errors?.[0]?.pointer, pointer, path);
  }
});

test('worker hiç yazmadan: bütün kuyruklar listede ve `unknown`; servisler doğru; komut verilemez (404)', async () => {
  const s = await status();
  assert.deepEqual(s.queues.map((q) => q.queue), Object.keys(QUEUES));
  assert.ok(s.queues.every((q) => q.health === 'unknown' && q.capturedAt === null));
  assert.deepEqual(s.services.map((x) => [x.service, x.state]), [['api', 'unknown'], ['worker', 'unknown'], ['ai', 'unknown'], ['admin', 'up'], ['database', 'up'], ['valkey', 'up']]);
  const o = await get<{ jobs: { deadLast24h: number; pausedQueues: number; workerUp: boolean } }>('/admin/v1/overview', '#/components/schemas/AdminOverview');
  assert.deepEqual(o.jobs, { deadLast24h: 0, pausedQueues: 0, workerUp: false });
  // Girişten sonra yeniden doğrulama yapılmadı: komut kapısı önce onu ister (SES-02).
  problem(await command('poll-close', { kind: 'pause', reason: REASON }), 401, 'reauth-required');
  await reauth(boss);
  problem(await command('poll-close', { kind: 'pause', reason: REASON }), 404, 'not-found');
});

test('nabız ve okunamayan Valkey: api nabzı görünür; worker hazır değilse `degraded`, eski kuyruk bilgisi `stale`', async () => {
  const config = loadWorkerConfig();
  const db = createDatabase(config.databaseUrl, 'worker');
  const api = createDatabase(process.env.DATABASE_URL_API ?? '', 'api');
  try {
    await new ApiHeartbeat(api.db, { status: 'ready' } as never).beat();
    await asOwner(`INSERT INTO platform.queue_state (queue, waiting, active, delayed, failed, paused, schedulers, next_run_at, has_consumer, captured_at)
                   VALUES ('poll-close', 0, 0, 0, 0, false, 1, now(), true, now() - interval '5 minutes')`);
    const broken = { ping: () => Promise.resolve(false), queue: () => Promise.reject(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })) } as unknown as JobQueues;
    const monitor = new JobMonitor(db.db, config, broken, { isConsuming: () => true } as unknown as JobRunner);
    await monitor.snapshot();
    assert.equal(await monitor.runNextCommand(), false);
    const s = await status();
    const state = (name: string) => s.services.find((x) => x.service === name)?.state;
    assert.equal(state('api'), 'up');
    assert.equal(state('worker'), 'degraded');
    assert.equal(s.queues.find((q) => q.queue === 'poll-close')?.health, 'stale');
    await asOwner(`UPDATE platform.service_heartbeat SET started_at = now() - interval '1 hour', last_seen_at = now() - interval '2 minutes'`);
    const later = await status();
    assert.deepEqual(later.services.slice(0, 2).map((x) => [x.state, x.instances]), [['down', 0], ['down', 0]]);
    // İş geçmişi yazılamasa da iş etkilenmez: geçersiz kayıt hata fırlatmaz.
    await new JobHistory(db.db).record({ queue: 'poll-close', jobId: 'boşluklu kimlik', trigger: 'event', attempt: 1, outcome: 'ok', errorCode: null, durationMs: 1 });
  } finally {
    await db.pool.end();
    await api.pool.end();
  }
});

test('komut kapıları: yeniden doğrulama, CSRF, rol, gerekçe, biçim ve durum; başarısız deneme satır bırakmaz', async () => {
  const body = { kind: 'pause', reason: REASON };
  const count = async () => Number((await asOwner<{ n: string }>(`SELECT count(*) AS n FROM platform.job_command WHERE requested_by_admin_id = ANY($1)`, [[boss.id, helper.id]]))[0]?.n);
  await reauth(helper);
  problem(await command('poll-close', body, null), 401, 'unauthenticated');
  problem(await command('poll-close', body, helper.client), 403, 'forbidden');
  assert.equal((await call<Problem>('POST', '/admin/v1/system/queues/poll-close/commands', boss.client, body, { 'x-csrf-token': null })).status, 403);
  assert.equal((await call<Problem>('POST', '/admin/v1/system/queues/poll-close/commands', boss.client, body, { origin: 'https://evil.example' })).status, 403);
  for (const wrong of [
    { kind: 'pause' },
    { kind: 'pause', reason: 'kısa' },
    { kind: 'pause', reason: ' '.repeat(40) },
    { kind: 'pause', reason: '\u200b'.repeat(40) },
    { kind: 'sil', reason: REASON },
    { kind: 'pause', reason: REASON, fazla: 1 },
    { kind: 'retry_job', reason: REASON },
    { kind: 'pause', reason: REASON, jobRunId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10' },
  ]) {
    assert.equal((await command('poll-close', wrong)).status, 422, JSON.stringify(wrong));
  }
  problem(await command('Poll%20Close', body), 404, 'not-found');
  problem(await command('olmayan-kuyruk', body), 404, 'not-found');
  problem(await command('email-send', { kind: 'run_now', reason: REASON }), 409, 'invalid-state');
  problem(await command('poll-close', { kind: 'retry_job', reason: REASON, jobRunId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10' }), 404, 'not-found');
  // SMS ölünce mesaj satırı kapanır (yinelenen kod gitmesin): yeniden deneme hiçbir şey göndermez, bu yüzden verilemez.
  const smsRun = uuidv7();
  await asOwner(`INSERT INTO platform.job_run (id, queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms) VALUES ($1, 'sms-send', 'sms-' || $1::uuid::text, 'event', 5, 'dead', 'sms_failed', now(), now(), 0)`, [smsRun]);
  assert.equal((await list<Run>('/admin/v1/system/job-runs?queue=sms-send', 'JobRun')).items.find((x) => x.id === smsRun)?.retryable, false);
  problem(await command('sms-send', { kind: 'retry_job', reason: REASON, jobRunId: smsRun }), 409, 'invalid-state');
  problem(await command('sms-send', { kind: 'retry_failed', reason: REASON }), 409, 'invalid-state');
  assert.equal(await count(), 0);

  // Meşru komut: 202, listede bekliyor, durumda görünür, denetim kaydı var; aynısı ikinci kez 409.
  const ok = await command('poll-close', body);
  assert.equal(ok.status, 202, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/JobCommand', { ...ok.body }), []);
  assert.equal(ok.body.status, 'pending');
  assert.equal(ok.body.requestedBy.id, boss.id);
  assert.equal((await queueOf('poll-close')).openCommand, 'pause');
  problem(await command('poll-close', body), 409, 'invalid-state');
  const [audit] = await asOwner<{ action: string; reason: string; after: { queue: string } }>(
    `SELECT action, reason, after FROM platform.audit_log WHERE object_type = 'job_command' AND object_id = $1`,
    [ok.body.id],
  );
  assert.deepEqual([audit?.action, audit?.reason, audit?.after.queue], ['admin.job.pause', REASON, 'poll-close']);

  // 10 dakikada alınmayan komut listede süresi geçmiş görünür, durumda açık sayılmaz, yenisi verilebilir.
  await asOwner(`ALTER TABLE platform.job_command DISABLE TRIGGER job_command_guard`);
  try {
    await asOwner(`UPDATE platform.job_command SET created_at = now() - interval '11 minutes' WHERE id = $1`, [ok.body.id]);
  } finally {
    await asOwner(`ALTER TABLE platform.job_command ENABLE TRIGGER job_command_guard`);
  }
  const old = (await list<Command>('/admin/v1/system/job-commands?queue=poll-close&status=expired', 'JobCommand')).items.find((c) => c.id === ok.body.id);
  assert.deepEqual([old?.status, old?.resultCode, old?.finishedAt !== null], ['expired', 'not_claimed', true]);
  assert.equal((await queueOf('poll-close')).openCommand, null);
  const again = await command('poll-close', body);
  assert.equal(again.status, 202, JSON.stringify(again.body));
  await expired();
});

test('iş geçmişi: süzgeç, imleç, `retryable`; saklama adımları son çalışmayı ve hatayı gösterir', async () => {
  const insert = (job: string, outcome: string, ago: string, queue = 'license-expiry') =>
    asOwner(
      `INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
       VALUES ($1, $2, 'schedule', 1, $3, CASE WHEN $3 = 'ok' THEN NULL ELSE 'db_timeout' END, now() - $4::interval, now() - $4::interval, 40)`,
      [queue, job, outcome, ago],
    );
  await insert('eski-olu', 'dead', '8 days');
  await insert('olu', 'dead', '3 hours');
  await insert('duzelen', 'dead', '2 hours');
  await insert('duzelen', 'ok', '1 hour');
  await insert('deneniyor', 'retry', '30 minutes');
  const all = await list<Run>('/admin/v1/system/job-runs?queue=license-expiry', 'JobRun');
  assert.deepEqual(all.items.map((r) => [r.jobId, r.outcome, r.retryable]), [
    ['deneniyor', 'retry', false],
    ['duzelen', 'ok', false],
    ['duzelen', 'dead', false],
    ['olu', 'dead', true],
    ['eski-olu', 'dead', false],
  ]);
  const first = await list<Run>('/admin/v1/system/job-runs?queue=license-expiry&limit=2', 'JobRun');
  assert.ok(first.page.nextCursor);
  const second = await list<Run>(`/admin/v1/system/job-runs?queue=license-expiry&limit=2&cursor=${encodeURIComponent(first.page.nextCursor)}`, 'JobRun');
  assert.deepEqual([...first.items, ...second.items].map((r) => r.id), all.items.slice(0, 4).map((r) => r.id));
  // İmleç başka süzgeçte ve başka uçta geçmez.
  for (const path of ['/admin/v1/system/job-runs?queue=poll-close', '/admin/v1/system/job-commands?queue=license-expiry']) {
    problem(await call<Problem>('GET', `${path}&cursor=${encodeURIComponent(first.page.nextCursor)}`, boss.client), 422, 'validation-failed');
  }
  const dead = await list<Run>(`/admin/v1/system/job-runs?queue=license-expiry&outcome=dead&trigger=schedule&from=${new Date(Date.now() - 86_400_000).toISOString()}`, 'JobRun');
  assert.deepEqual(dead.items.map((r) => r.jobId), ['duzelen', 'olu']);
  const q = await queueOf('license-expiry');
  assert.deepEqual([q.last24h.ok, q.last24h.retry, q.last24h.dead, q.lastFailure?.outcome, q.lastFailure?.errorCode], [1, 1, 2, 'retry', 'db_timeout']);

  await asOwner(`DELETE FROM platform.retention_run WHERE step = 'ops_test'`);
  await asOwner(`INSERT INTO platform.retention_run (step, started_at, finished_at, affected, result) VALUES
                   ('ops_test', now() - interval '2 hours', now() - interval '2 hours', 7, 'ok'), ('ops_test', now() - interval '1 hour', now() - interval '1 hour', 0, 'error')`);
  try {
    const r = await call<{ items: { step: string; lastResult: string; lastAffected: number; affected7d: number; errors7d: number; lastOkAt: string | null }[] }>('GET', '/admin/v1/system/retention', boss.client);
    for (const x of r.body.items) assert.deepEqual(validate('#/components/schemas/RetentionStep', { ...x }), []);
    const step = r.body.items.find((x) => x.step === 'ops_test');
    assert.deepEqual([step?.lastResult, step?.lastAffected, step?.affected7d, step?.errors7d, step?.lastOkAt !== null], ['error', 0, 7, 1, true]);
  } finally {
    await asOwner(`DELETE FROM platform.retention_run WHERE step = 'ops_test'`);
  }
});

test('gönderimler: liste, süzgeç, imleç ve özet; alıcı yalnız maskeli, adres ve numara yanıtta yok', async () => {
  for (const [state, error] of [['sent', null], ['suppressed', 'consent_withdrawn'], ['failed', 'smtp_timeout']] as const) {
    await asOwner(
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload, status, sent_at, attempts, last_error_code)
       VALUES (uuidv7(), 'transactional', $1, decode(repeat('6f', 32), 'hex'), 'login_code', '1', '{"gizli":"icerik"}', $2, CASE WHEN $2 = 'sent' THEN now() END, 5, $3)`,
      [MAIL, state, error],
    );
  }
  await asOwner(
    `INSERT INTO notifications.sms_outbox (id, to_number, template_code, not_after, status, attempts, last_error_code, finished_at)
     VALUES (uuidv7(), $1, 'admin_login_code', now() + interval '5 minutes', 'failed', 1, 'provider_missing', now())`,
    [PHONE],
  );
  const [mail] = await asOwner<{ id: string }>(`SELECT id FROM notifications.email_outbox WHERE to_address = $1 AND status = 'failed'`, [MAIL]);
  await asOwner(
    `INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, duration_ms) VALUES ('email-send', $1, 'event', 5, 'dead', 'smtp_timeout', now(), 0)`,
    [mail?.id],
  );
  const page = await list<Delivery & { retryJobRunId: string | null }>('/admin/v1/deliveries/emails?limit=3', 'EmailDelivery');
  assert.deepEqual(page.items.map((x) => [x.status, x.reasonCode, x.toMasked]), [
    ['failed', 'smtp_timeout', 'd***@e***.com'],
    ['suppressed', 'consent_withdrawn', 'd***@e***.com'],
    ['sent', null, 'd***@e***.com'],
  ]);
  const retry = page.items[0]?.retryJobRunId;
  assert.ok(retry, 'ölü ileti yeniden denenebilir');
  const one = await list<Delivery>('/admin/v1/deliveries/emails?limit=1', 'EmailDelivery');
  const next = await list<Delivery>(`/admin/v1/deliveries/emails?limit=1&cursor=${encodeURIComponent(one.page.nextCursor ?? '')}`, 'EmailDelivery');
  assert.deepEqual([one.items[0]?.id, next.items[0]?.id], [page.items[0]?.id, page.items[1]?.id]);
  const failed = await list<Delivery>('/admin/v1/deliveries/emails?status=failed&category=transactional&template=login_code&limit=1', 'EmailDelivery');
  assert.equal(failed.items[0]?.id, mail?.id);
  const sms = await list<Delivery>('/admin/v1/deliveries/sms?status=failed&limit=1', 'SmsDelivery');
  assert.deepEqual([sms.items[0]?.toMasked, sms.items[0]?.reasonCode], ['+90 *** ** 76', 'provider_missing']);
  await list<Delivery>('/admin/v1/deliveries/iys?limit=100', 'IysDelivery');
  const sum = await get<{ email: { failed: number; sent24h: number }; sms: { failed24h: number }; digestLastOkAt: string | null }>('/admin/v1/deliveries/summary', '#/components/schemas/DeliverySummary');
  assert.ok(sum.email.failed >= 1 && sum.email.sent24h >= 1 && sum.sms.failed24h >= 1);
  assert.equal(sum.digestLastOkAt, null);
  for (const path of PATHS.filter((p) => p.includes('/deliveries/'))) {
    const text = JSON.stringify((await call('GET', path, boss.client)).body);
    for (const secret of [MAIL, 'gizli', 'icerik', PHONE, PHONE.slice(4)]) assert.ok(!text.includes(secret), `${path}: ${secret}`);
  }
});

test('raporlar: sözlükteki her olay döner, günlük seri toplamla aynı; talep haritası sözleşmeye uyar', async () => {
  const day = (n: number) => `(now() AT TIME ZONE 'Europe/Istanbul')::date - ${n}`;
  const put = (n: number, count: number) =>
    asOwner(`INSERT INTO platform.analytics_counter AS c (day, event_name, dimension, count) VALUES (${day(n)}, 'plan_viewed', 'surface=ops', ${count})
             ON CONFLICT (day, event_name, dimension) DO UPDATE SET count = ${count}`);
  await put(0, 4);
  await put(2, 3);
  await put(3, 100);
  try {
    const s = await get<{ days: number; northStar: unknown[]; events: { name: string; total: number; daily: number[]; byDimension: { dimension: string; count: number }[] }[] }>(
      '/admin/v1/analytics/summary?weeks=3&days=3',
      '#/components/schemas/AnalyticsSummary',
    );
    assert.equal(s.northStar.length, 3);
    assert.deepEqual(s.events.map((e) => e.name), [...ANALYTICS_EVENTS]);
    for (const e of s.events) {
      assert.equal(e.daily.length, 3);
      assert.equal(e.daily.reduce((a, b) => a + b, 0), e.total);
    }
    assert.equal(s.events.find((e) => e.name === 'plan_viewed')?.byDimension.find((d) => d.dimension === 'surface=ops')?.count, 7);
  } finally {
    await asOwner(`DELETE FROM platform.analytics_counter WHERE dimension = 'surface=ops'`);
  }
  const d = await get<{ days: number; daily: unknown[]; minGroupSize: number }>('/admin/v1/analytics/demand?days=7', '#/components/schemas/SearchDemand');
  assert.deepEqual([d.days, d.daily.length, d.minGroupSize], [7, 7, 3]);

  // Tesis soruları (AI-06): konu toplamı bütün tesislerden; tesis satırı yalnız yanıtsız kalan konu için.
  await asOwner('DELETE FROM catalog.place_question_count');
  await asOwner(`INSERT INTO catalog.place_question_count (day, place_id, topic, asked, unanswered)
                 VALUES (${day(0)}, $1, 'wifi', 5, 5), (${day(1)}, $1, 'wifi', 2, 2), (${day(0)}, $1, 'pets', 9, 0), (${day(40)}, $1, 'price', 9, 9)`, [S.placeBungalow]);
  type Report = { days: number; totals: Record<string, number>; topics: { topic: string; asked: number; unanswered: number }[]; places: { placeId: string; topic: string; unanswered: number }[] };
  const report = await get<Report>('/admin/v1/analytics/place-questions', '#/components/schemas/PlaceQuestionReport');
  assert.deepEqual([report.days, report.totals], [30, { asked: 16, answered: 9, unanswered: 7 }]);
  assert.deepEqual(report.topics.map((t) => [t.topic, t.asked, t.unanswered]), [['pets', 9, 0], ['wifi', 7, 7]]);
  assert.deepEqual(report.places.map((p) => [p.placeId, p.topic, p.unanswered]), [[S.placeBungalow, 'wifi', 7]]);
  await asOwner('DELETE FROM catalog.place_question_count');
});

test('uçtan uca: worker durumu yazar; duraklat, şimdi çalıştır, sürdür; ölen iş geçmişte ve yeniden denenir', async () => {
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  // Koddaki her kuyruğun tüketicisi var; zamanlanmış her kuyruğun sıradaki çalışması belli.
  const missing = (x: Status) => x.queues.filter((q) => ['no_consumer', 'unknown', 'late', 'stale'].includes(q.health));
  const s = await until(async () => {
    const x = await status();
    return missing(x).length === 0 && x.services[1]?.state === 'up' ? x : undefined;
  }, 'worker durumu');
  assert.deepEqual(s.queues.filter((q) => q.nextRunAt !== null).map((q) => q.queue).sort(), SCHEDULES.map((x) => x.queue as string).sort());

  await reauth(boss);
  const settle = async (queue: string, body: unknown): Promise<Command> => {
    const r = await command(queue, body);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return until(async () => {
      const c = (await list<Command>(`/admin/v1/system/job-commands?queue=${queue}`, 'JobCommand')).items.find((x) => x.id === r.body.id);
      return c && c.status !== 'pending' && c.status !== 'running' ? c : undefined;
    }, `${queue} komutu`);
  };
  const manualRuns = async () => (await list<Run>('/admin/v1/system/job-runs?queue=ai-ledger-sweep&trigger=manual', 'JobRun')).items;

  // Duraklatılmış kuyrukta elle açılan iş bekler; sürdürünce çalışır ve geçmişe `manual` yazılır.
  const paused = await settle('ai-ledger-sweep', { kind: 'pause', reason: REASON });
  assert.deepEqual([paused.status, paused.resultCode], ['done', 'paused']);
  try {
    await until(async () => ((await queueOf('ai-ledger-sweep')).health === 'paused' ? true : undefined), 'duraklatılmış görünüm');
    const queued = await settle('ai-ledger-sweep', { kind: 'run_now', reason: REASON });
    assert.deepEqual([queued.status, queued.resultCode, queued.affected], ['done', 'queued', 1]);
    await until(async () => ((await queueOf('ai-ledger-sweep')).waiting >= 1 ? true : undefined), 'bekleyen iş');
    assert.equal((await manualRuns()).length, 0);
    const o = await get<{ jobs: { pausedQueues: number; workerUp: boolean } }>('/admin/v1/overview', '#/components/schemas/AdminOverview');
    assert.ok(o.jobs.pausedQueues >= 1 && o.jobs.workerUp);
  } finally {
    const resumed = await settle('ai-ledger-sweep', { kind: 'resume', reason: REASON });
    assert.deepEqual([resumed.status, resumed.resultCode], ['done', 'resumed']);
  }
  const manual = await until(async () => (await manualRuns())[0], 'elle çalıştırılan iş');
  assert.deepEqual([manual.outcome, manual.attempt], ['ok', 1]);

  // Kalıcı hata: yeniden denenmez, ilk denemede ölür; geçmişte işleyicinin sabit kodu var.
  await worker.get(JobQueues).add('travel-time-invalidate', 'place.location_changed', { placeId: 'kimlik-degil' }, { jobId: `kalici-${run}` });
  const permanent = await until(async () => (await list<Run>('/admin/v1/system/job-runs?queue=travel-time-invalidate', 'JobRun')).items.find((r) => r.jobId === `kalici-${run}`), 'kalıcı hata');
  assert.deepEqual([permanent.outcome, permanent.attempt, permanent.errorCode], ['dead', 1, 'invalid_job_data']);
  await (await worker.get(JobQueues).queue('travel-time-invalidate')).remove(`kalici-${run}`);

  // Ölen iş: bütün denemeler geçmişte (son deneme `dead`), hata kodu var, iş verisi yok.
  const jobId = `ops-${run}`;
  await worker.get(JobQueues).add('email-send', 'email.queued', { emailOutboxId: 'kimlik-degil' }, { jobId });
  const runsOf = async () => (await list<Run>('/admin/v1/system/job-runs?queue=email-send&limit=100', 'JobRun')).items.filter((r) => r.jobId === jobId);
  const dead = await until(async () => (await runsOf()).find((r) => r.outcome === 'dead'), 'ölü iş', 30_000);
  const attempts = await runsOf();
  assert.deepEqual(attempts.map((r) => [r.attempt, r.outcome]), [[5, 'dead'], [4, 'retry'], [3, 'retry'], [2, 'retry'], [1, 'retry']]);
  assert.ok(attempts.every((r) => r.trigger === 'event' && r.errorCode !== null));
  assert.deepEqual(attempts.filter((r) => r.retryable).map((r) => r.id), [dead.id]);
  await until(async () => {
    const q = await queueOf('email-send');
    return q.health === 'failing' && q.failed >= 1 ? true : undefined;
  }, 'hatalı kuyruk görünümü');
  const live = attempts.find((r) => r.outcome === 'retry');
  problem(await command('email-send', { kind: 'retry_job', jobRunId: live?.id, reason: REASON }), 409, 'invalid-state');

  // Tek iş yeniden denenir: iş baştan çalışır (yine ölür, girdi bozuk) ve yeni denemeler geçmişe düşer.
  const retried = await settle('email-send', { kind: 'retry_job', jobRunId: dead.id, reason: REASON });
  assert.deepEqual([retried.status, retried.resultCode, retried.affected, retried.jobRunId], ['done', 'requeued', 1, dead.id]);
  await until(async () => ((await runsOf()).filter((r) => r.outcome === 'dead').length === 2 ? true : undefined), 'ikinci ölüm', 30_000);
  const [first] = (await runsOf()).filter((r) => r.outcome === 'dead').slice(-1);
  assert.equal(first?.retryable, false, 'yeni denemesi olan eski kayıt önerilmez');
  const all = await settle('email-send', { kind: 'retry_failed', reason: REASON });
  assert.equal(all.resultCode, 'requeued');
  assert.ok((all.affected ?? 0) >= 1);
  await until(async () => ((await runsOf()).filter((r) => r.outcome === 'dead').length === 3 ? true : undefined), 'üçüncü ölüm', 30_000);
  // Kuyruktan silinmiş iş: komut sonucu nedenini söyler.
  await (await worker.get(JobQueues).queue('email-send')).remove(jobId);
  const last = (await runsOf()).find((r) => r.outcome === 'dead');
  const gone = await settle('email-send', { kind: 'retry_job', jobRunId: last?.id, reason: REASON });
  assert.deepEqual([gone.status, gone.resultCode], ['failed', 'job_not_found']);
  // Komut listesi sayfalanır; oturumsuz istemci hiçbirini göremez.
  const p1 = await list<Command>('/admin/v1/system/job-commands?limit=2', 'JobCommand');
  const p2 = await list<Command>(`/admin/v1/system/job-commands?limit=2&cursor=${encodeURIComponent(p1.page.nextCursor ?? '')}`, 'JobCommand');
  assert.equal(new Set([...p1.items, ...p2.items].map((c) => c.id)).size, 4);
  problem(await call<Problem>('GET', '/admin/v1/system/job-commands', browser()), 401, 'unauthenticated');
});
