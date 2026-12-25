// "Bu bilgi yanlış" bildirimi uçtan uca (PLC-04; RES-01, INP-01, WEB-03, AZ-04). Gerçek PostgreSQL + Valkey.
// Oturum giriş akışı yerine doğrudan servisle açılır (giriş akışı identity.int.test.ts'de sınanıyor).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

interface Actor {
  userId: string;
  cookie: string;
  csrf: string;
}

async function newActor(label: string): Promise<Actor> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [`rapor.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

interface Res {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

async function report(
  actor: Actor | null,
  placeId: string,
  body: unknown,
  opts: { headers?: Record<string, string>; query?: string; csrf?: string | null } = {},
): Promise<Res> {
  const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json', ...opts.headers };
  if (actor) {
    headers.cookie = actor.cookie;
    if (opts.csrf !== null) headers[CSRF_HEADER] = opts.csrf ?? actor.csrf;
  }
  const res = await fetch(`${base}/v1/places/${placeId}/reports${opts.query ?? ''}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {}, headers: res.headers };
}

interface Row {
  place_id: string;
  source: string;
  reason: string;
  description: string | null;
  reporter_user_id: string | null;
  key_len: number;
  priority: string;
  status: string;
}

async function rows(userId: string): Promise<Row[]> {
  return asOwner<Row>(
    `SELECT place_id, source, reason, description, reporter_user_id, octet_length(reporter_rate_key) AS key_len, priority, status
       FROM catalog.report WHERE reporter_user_id = $1 ORDER BY received_at, id`,
    [userId],
  );
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv();
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

test('bildirim: 201 ve spec yanıtı; belge nedeni p1, diğerleri p2; açıklama düz metne çevrilir; olay yazılır', async () => {
  const a = await newActor('ilk');
  const r = await report(a, S.placeBungalow, { reason: 'license', description: '  Girişteki belge\r\nnumarası farklı.  ' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/ReportReceipt', r.body), []);
  assert.equal(r.body.status, 'open');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.headers.get('ratelimit-limit'), '3');
  assert.equal(r.headers.get('ratelimit-remaining'), '2');
  const created = Date.parse(r.body.createdAt as string);
  assert.ok(Math.abs(created - Date.now()) < 60_000);

  const second = await report(a, S.placeBungalow, { reason: 'price' });
  assert.equal(second.status, 201);
  const stored = await rows(a.userId);
  assert.deepEqual(
    stored.map((x) => [x.place_id, x.source, x.reason, x.description, x.reporter_user_id, x.key_len, x.priority, x.status]),
    [
      [S.placeBungalow, 'user', 'license', 'Girişteki belge\nnumarası farklı.', a.userId, 32, 'p1', 'open'],
      [S.placeBungalow, 'user', 'price', null, a.userId, 32, 'p2', 'open'],
    ],
  );
  // Olay yalnız kimlik ve sabit kümeler taşır; açıklama metni yok.
  const events = await asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM platform.outbox WHERE event_type = 'report.created' AND aggregate_id = $1",
    [r.body.id],
  );
  assert.deepEqual(events.map((e) => e.payload), [{ reportId: r.body.id, placeId: S.placeBungalow, reason: 'license', priority: 'p1' }]);
});

test('günlük sınır: aynı aktör + tesis 3; dördüncü 429; başka tesis ve başka aktör etkilenmez', async () => {
  await roomInWindow();
  const a = await newActor('sinir');
  const b = await newActor('diger');
  for (let i = 0; i < 3; i++) assert.equal((await report(a, S.placeCamp, { reason: 'closed' })).status, 201);
  const fourth = await report(a, S.placeCamp, { reason: 'closed' });
  assert.equal(fourth.status, 429);
  assert.equal(fourth.body.code, 'rate-limited');
  assert.ok(Number(fourth.headers.get('retry-after')) > 0);
  assert.equal((await report(a, S.placeAtv, { reason: 'closed' })).status, 201);
  assert.equal((await report(b, S.placeCamp, { reason: 'closed' })).status, 201);
  assert.equal((await rows(a.userId)).filter((x) => x.place_id === S.placeCamp).length, 3);
});

test('günlük sınırın kalıcı katmanı: sayaç deposu sıfırlansa da veritabanı dördüncü bildirimi reddeder', async () => {
  await roomInWindow();
  const a = await newActor('kalici');
  for (let i = 0; i < 3; i++) assert.equal((await report(a, S.placeGlamping, { reason: 'contact' })).status, 201);
  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  await r.flushdb();
  r.disconnect();
  const fourth = await report(a, S.placeGlamping, { reason: 'contact' });
  assert.equal(fourth.status, 429);
  assert.equal(fourth.body.code, 'rate-limited');
  assert.equal((await rows(a.userId)).length, 3);
  // Eşzamanlı eklemelerde danışma kilidi: packages/db/test/migrations.int.test.ts.
});

test('yayında olmayan, olmayan ve biçimsiz tesis aynı 404; satır yazılmaz', async () => {
  const a = await newActor('yok');
  for (const id of [S.placeDraft, '0190a000-0000-7000-8000-00000000dead', 'not-a-uuid']) {
    const r = await report(a, id, { reason: 'other' });
    assert.equal(r.status, 404, id);
    assert.equal(r.body.code, 'not-found');
  }
  assert.deepEqual(await rows(a.userId), []);
});

test('oturumsuz 401; CSRF başlığı yok ya da yanlışsa 403; yabancı Origin 403; sorgu parametresi 422', async () => {
  const a = await newActor('erisim');
  assert.equal((await report(null, S.placeBungalow, { reason: 'other' })).status, 401);
  assert.equal((await report(a, S.placeBungalow, { reason: 'other' }, { csrf: null })).status, 403);
  assert.equal((await report(a, S.placeBungalow, { reason: 'other' }, { csrf: 'x'.repeat(43) })).status, 403);
  assert.equal((await report(a, S.placeBungalow, { reason: 'other' }, { headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await report(a, S.placeBungalow, { reason: 'other' }, { query: '?admin=1' })).status, 422);
  assert.deepEqual(await rows(a.userId), []);
});

test('gövde: bilinmeyen neden, fazla alan, 1.000 karakter üstü, denetim ve yön karakteri 422', async () => {
  const a = await newActor('govde');
  const cases: [unknown, string][] = [
    [{ reason: 'official' }, '/reason'],
    [{ reason: 'other', status: 'resolved' }, '/status'],
    [{ reason: 'other', description: 'x'.repeat(1001) }, '/description'],
    [{ reason: 'other', description: 'merhaba\u0007' }, '/description'],
    [{ reason: 'other', description: 'fiyat \u202Eyanlış' }, '/description'],
    [{}, '/reason'],
  ];
  for (const [body, pointer] of cases) {
    const r = await report(a, S.placeBungalow, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.body.code, 'validation-failed');
    assert.deepEqual(validate('#/components/schemas/ValidationProblem', r.body), [], JSON.stringify(r.body));
    const errors = r.body.errors as { pointer: string }[];
    assert.ok(errors.some((e) => e.pointer === pointer), `${JSON.stringify(body)} → ${JSON.stringify(errors)}`);
  }
  // Sınırda: tam 1.000 karakter ve emoji (kod noktası sayılır) kabul.
  assert.equal((await report(a, S.placeBungalow, { reason: 'photo', description: `${'ç'.repeat(998)}🙂🙂` })).status, 201);
  assert.equal((await rows(a.userId)).length, 1);
});

test('Idempotency-Key: aynı anahtar ve gövde aynı yanıtı döner, ikinci satır yazılmaz', async () => {
  await roomInWindow();
  const a = await newActor('idem');
  const key = crypto.randomUUID();
  const first = await report(a, S.placeAtv, { reason: 'price' }, { headers: { 'idempotency-key': key } });
  const second = await report(a, S.placeAtv, { reason: 'price' }, { headers: { 'idempotency-key': key } });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.deepEqual(second.body, first.body);
  assert.equal(first.headers.get('idempotent-replayed'), null);
  assert.equal(second.headers.get('idempotent-replayed'), 'true');
  assert.equal(second.headers.get('cache-control'), 'private, no-store');
  // Tekrar oynatma günlük sınırı tüketmez: iki yeni bildirim daha yazılabilir.
  assert.equal((await report(a, S.placeAtv, { reason: 'price' })).status, 201);
  assert.equal((await report(a, S.placeAtv, { reason: 'price' })).status, 201);
  assert.equal((await report(a, S.placeAtv, { reason: 'price' })).status, 429);
  // Aynı anahtar başka gövdeyle: 422 idempotency-key-reused.
  const reused = await report(a, S.placeAtv, { reason: 'closed' }, { headers: { 'idempotency-key': key } });
  assert.equal(reused.status, 422);
  assert.equal(reused.body.code, 'idempotency-key-reused');
  assert.equal((await rows(a.userId)).length, 3);
});
