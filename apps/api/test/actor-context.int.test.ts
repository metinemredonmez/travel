// AZ-02: havuzdaki tek bağlantıda art arda farklı aktörler. Üretimdeki havuz (`createDatabase`, api profili) ve bağlam
// yardımcısı (`withActor`) kullanılır; istekler sırayla koştuğu için havuz tek bağlantı açar ve hepsi aynı sunucu
// sürecinde (pg_backend_pid) çalışır. Bağlam transaction'a yereldir: COMMIT'te ve ROLLBACK'te (uygulama hatası ya da
// SQL hatası) düşer. Sonraki aktör ya da bağlamsız sorgu öncekinin kapsamını görmez (RLS: kayıtlı nokta ve plan).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { latLngToCell } from 'h3-js';
import { sql, type Transaction } from 'kysely';
import type pg from 'pg';
import { withActor } from '../src/platform/actor-context.js';
import { createDatabase, type Database, type Db } from '../src/platform/database.js';
import type { Principal } from '../src/platform/principal.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

useTestEnv();

const run = Date.now().toString(36);
let db: Db;
let pool: pg.Pool;
const id = { a: '', b: '', tripA: '', tripB: '', guest: '' };
let userA: Principal;
let userB: Principal;
let guest: Principal;

interface View {
  pid: number;
  kind: string;
  user: string;
  guestMember: string;
  origins: string[];
  trips: string[];
}

/** Bağlam değişkenleri ve RLS'li iki tablonun bu testin satırlarından görünenleri. */
async function look(q: Db | Transaction<Database>): Promise<View> {
  const ctx = await sql<{ pid: number; kind: string | null; user: string | null; guest: string | null }>`
    SELECT pg_backend_pid() AS pid, current_setting('app.actor_kind', true) AS kind,
           current_setting('app.user_id', true) AS user, current_setting('app.guest_member_id', true) AS guest`.execute(q);
  const origins = await sql<{ user_id: string }>`
    SELECT user_id FROM identity.saved_origin WHERE user_id = ANY(${[id.a, id.b]}::uuid[]) ORDER BY user_id`.execute(q);
  const trips = await sql<{ id: string }>`SELECT id FROM trips.trip WHERE id = ANY(${[id.tripA, id.tripB]}::uuid[]) ORDER BY id`.execute(q);
  const c = ctx.rows[0];
  return {
    pid: Number(c?.pid),
    kind: c?.kind ?? '',
    user: c?.user ?? '',
    guestMember: c?.guest ?? '',
    origins: origins.rows.map((r) => r.user_id),
    trips: trips.rows.map((r) => r.id),
  };
}

/** Bağlamsız görünüm: hiçbir değişken dolu değil, hiçbir satır görünmez (fail-closed). */
const EMPTY = { kind: '', user: '', guestMember: '', origins: [], trips: [] };
const strip = (v: View): Omit<View, 'pid'> => {
  const { pid, ...rest } = v;
  void pid;
  return rest;
};

before(async () => {
  await migrateTestDb();
  ({ db, pool } = createDatabase(testUrls().api, 'api'));
  const user = async (label: string, name: string): Promise<string> => {
    const [u] = await asOwner<{ id: string }>(
      "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
      [`baglam.${label}.${run}@example.test`, name],
    );
    return u?.id as string;
  };
  id.a = await user('a', 'Selin');
  id.b = await user('b', 'Deniz');
  const cell = BigInt(`0x${latLngToCell(40.99, 29.03, 8)}`).toString();
  for (const u of [id.a, id.b]) {
    await asOwner("INSERT INTO identity.saved_origin (user_id, label, origin_cell_id) VALUES ($1, 'Ev', $2)", [u, cell]);
  }
  // A'nın planı (A organizatör); B'nin planı (B organizatör, bir misafir üye).
  id.tripA = uuidv7();
  id.tripB = uuidv7();
  id.guest = uuidv7();
  await asOwner("INSERT INTO trips.trip (id, title, created_by_user_id, active_member_count) VALUES ($1, 'Göl kenarı', $2, 1)", [id.tripA, id.a]);
  await asOwner("INSERT INTO trips.trip (id, title, created_by_user_id, active_member_count) VALUES ($1, 'Orman kampı', $2, 2)", [id.tripB, id.b]);
  await asOwner("INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Selin', 'organizer')", [
    id.tripA,
    id.a,
  ]);
  await asOwner("INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES (uuidv7(), $1, $2, 'Deniz', 'organizer')", [
    id.tripB,
    id.b,
  ]);
  await asOwner("INSERT INTO trips.trip_member (id, trip_id, display_name, role) VALUES ($1, $2, 'Mert', 'guest')", [id.guest, id.tripB]);
  userA = { kind: 'user', userId: id.a, sessionId: uuidv7(), authenticatedAt: new Date() };
  userB = { kind: 'user', userId: id.b, sessionId: uuidv7(), authenticatedAt: new Date() };
  guest = { kind: 'guest', memberId: id.guest, tripId: id.tripB, sessionId: uuidv7() };
});

after(async () => {
  await db?.destroy();
});

test('AZ-02 tek bağlantı: A → bağlamsız → B → misafir → bağlamsız; her aktör yalnız kendi kapsamını görür, bağlam COMMIT\'te düşer', async () => {
  const views: View[] = [];
  views.push(await withActor(db, userA, (trx) => look(trx)));
  views.push(await look(db));
  views.push(await withActor(db, userB, (trx) => look(trx)));
  views.push(await withActor(db, guest, (trx) => look(trx)));
  views.push(await look(db));
  // Ön koşul: hepsi aynı havuz bağlantısında (aynı sunucu süreci).
  assert.equal(pool.totalCount, 1, 'havuz birden çok bağlantı açtı');
  assert.equal(new Set(views.map((v) => v.pid)).size, 1, 'istekler farklı bağlantılarda koştu');
  assert.deepEqual(views.map(strip), [
    { kind: 'user', user: id.a, guestMember: '', origins: [id.a], trips: [id.tripA] },
    EMPTY,
    { kind: 'user', user: id.b, guestMember: '', origins: [id.b], trips: [id.tripB] },
    { kind: 'guest', user: '', guestMember: id.guest, origins: [], trips: [id.tripB] },
    EMPTY,
  ]);
});

test('AZ-02 geri alma: A\'nın işi uygulama hatasıyla ya da SQL hatasıyla geri alınınca bağlam düşer; aynı bağlantıdaki sonraki istek A\'yı görmez', async () => {
  const pids = new Set<number>();
  // Uygulama hatası: transaction geri alınır.
  await assert.rejects(
    withActor(db, userA, async (trx) => {
      const v = await look(trx);
      pids.add(v.pid);
      assert.deepEqual(v.origins, [id.a]);
      throw new Error('iş kuralı hatası');
    }),
    /iş kuralı hatası/,
  );
  const afterAppError = await look(db);
  pids.add(afterAppError.pid);
  assert.deepEqual(strip(afterAppError), EMPTY);
  // SQL hatası: transaction iptal durumuna düşer, geri alınır; bağlantı havuza döner.
  await assert.rejects(
    withActor(db, userA, async (trx) => {
      pids.add((await look(trx)).pid);
      await sql`SELECT 1 / 0`.execute(trx);
    }),
    /division by zero/,
  );
  const afterSqlError = await look(db);
  pids.add(afterSqlError.pid);
  assert.deepEqual(strip(afterSqlError), EMPTY);
  // Sonraki aktör yalnız kendini görür.
  const b = await withActor(db, userB, (trx) => look(trx));
  pids.add(b.pid);
  assert.deepEqual(strip(b), { kind: 'user', user: id.b, guestMember: '', origins: [id.b], trips: [id.tripB] });
  // Misafir hatası da aynı: geri alınınca misafir bağlamı kalmaz.
  await assert.rejects(
    withActor(db, guest, () => Promise.reject(new Error('misafir hatası'))),
  );
  const afterGuest = await look(db);
  pids.add(afterGuest.pid);
  assert.deepEqual(strip(afterGuest), EMPTY);
  assert.equal(pids.size, 1, 'istekler farklı bağlantılarda koştu');
  assert.equal(pool.totalCount, 1, 'havuz birden çok bağlantı açtı');
});
