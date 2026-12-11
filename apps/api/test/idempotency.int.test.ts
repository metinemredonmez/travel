// Idempotency uçtan uca veritabanında (41 §9.3): tek transaction, tekrar oynatma, parmak izi, eşzamanlılık.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createDatabase, type Db } from '../src/platform/database.js';
import { Idempotency, type IdempotencyScope } from '../src/platform/idempotency.js';
import { ProblemException } from '../src/platform/problem.js';
import { SecurityEvents } from '../src/platform/security-events.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';

let db: Db;
let idem: Idempotency;

before(async () => {
  await migrateTestDb();
  db = createDatabase(testUrls().api).db;
  idem = new Idempotency(db, new SecurityEvents(db));
});

after(async () => {
  await db.destroy();
});

const scope = (over: Partial<IdempotencyScope> = {}): IdempotencyScope => ({
  actorKind: 'user',
  actorId: randomUUID(),
  key: randomUUID(),
  method: 'POST',
  routeTemplate: '/v1/trips/{tripId}/expenses',
  pathParams: { tripId: 'trip-1' },
  body: { amountKurus: 125000, description: 'market' },
  ...over,
});

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'no-error';
  } catch (e) {
    if (e instanceof ProblemException) return `${e.init.status} ${e.init.code}`;
    throw e;
  }
};

test('ilk istek işi bir kez çalıştırır; aynı anahtar ve gövde saklı yanıtı döner, iş tekrar çalışmaz', async () => {
  const s = scope();
  let runs = 0;
  const work = () => {
    runs += 1;
    return Promise.resolve({ status: 201, body: { id: 'e1', run: runs }, location: '/v1/trips/trip-1/expenses/e1' });
  };
  const first = await idem.run(s, work);
  const second = await idem.run({ ...s, body: { description: 'market', amountKurus: 125000 } }, work);
  assert.equal(runs, 1);
  assert.deepEqual(first, { replayed: false, status: 201, body: { id: 'e1', run: 1 }, location: '/v1/trips/trip-1/expenses/e1' });
  assert.deepEqual(second, { replayed: true, status: 201, body: { id: 'e1', run: 1 }, location: '/v1/trips/trip-1/expenses/e1' });
});

test('aynı anahtar, farklı gövde: 422 idempotency-key-reused ve güvenlik olayı', async () => {
  const s = scope();
  await idem.run(s, () => Promise.resolve({ status: 201, body: {} }));
  assert.equal(await code(idem.run({ ...s, body: { amountKurus: 1 } }, () => Promise.resolve({ status: 201, body: {} }))), '422 idempotency-key-reused');
  await new Promise((r) => setTimeout(r, 100));
  const rows = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.security_event WHERE event_type = 'idempotency.fingerprint_mismatch' AND actor_id = $1",
    [s.actorId],
  );
  assert.equal(rows[0]?.n, '1');
});

test('iş başarısızsa hiçbir şey saklanmaz; aynı anahtar düzeltilmiş gövdeyle tekrar kullanılabilir', async () => {
  const s = scope();
  await assert.rejects(idem.run(s, () => Promise.reject(new Error('doğrulama hatası'))), /doğrulama hatası/);
  const out = await idem.run({ ...s, body: { amountKurus: 99 } }, () => Promise.resolve({ status: 201, body: { ok: true } }));
  assert.equal(out.replayed, false);
});

test('farklı aktörün aynı anahtarı çakışmaz', async () => {
  const key = randomUUID();
  const a = await idem.run(scope({ key }), () => Promise.resolve({ status: 201, body: { who: 'a' } }));
  const b = await idem.run(scope({ key }), () => Promise.resolve({ status: 201, body: { who: 'b' } }));
  assert.deepEqual([a.replayed, b.replayed, b.body], [false, false, { who: 'b' }]);
});

test('ilk istek sürerken ikinci istek 409 idempotency-in-progress; bitince tekrar oynatılır', async () => {
  const s = scope();
  const slow = idem.run(s, async () => {
    await new Promise((r) => setTimeout(r, 2_600));
    return { status: 201, body: { slow: true } };
  });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(await code(idem.run(s, () => Promise.resolve({ status: 201, body: { fast: true } }))), '409 idempotency-in-progress');
  assert.equal((await slow).replayed, false);
  const replay = await idem.run(s, () => Promise.resolve({ status: 201, body: { fast: true } }));
  assert.deepEqual([replay.replayed, replay.body], [true, { slow: true }]);
});

test('süresi dolmuş kayıt yeni istek gibi işlenir', async () => {
  const s = scope();
  await asOwner(
    `INSERT INTO platform.idempotency_key (actor_kind, actor_id, key, request_fingerprint, method, route_template,
       response_status, response_body, created_at, expires_at)
     VALUES ('user', $1, $2, sha256('eski'), 'POST', '/v1/x', 201, '{"old":true}', now() - interval '48 hours', now() - interval '24 hours')`,
    [s.actorId, s.key],
  );
  const out = await idem.run(s, () => Promise.resolve({ status: 201, body: { fresh: true } }));
  assert.deepEqual([out.replayed, out.body], [false, { fresh: true }]);
});

test('2xx dışı sonuç saklanmaz (hata ProblemException ile fırlatılmalı)', async () => {
  await assert.rejects(idem.run(scope(), () => Promise.resolve({ status: 422, body: {} })), /2xx dışı/);
});
