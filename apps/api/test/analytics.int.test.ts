// Rızaya bağlı analitik uçtan uca (PLT-01; 30-prd §13; 40 §16.6; 41 §12.4; DAT, LOG-02, AZ-01). Gerçek PostgreSQL +
// Valkey; dışarıya istek yok. Sayaç her başarılı olayda artar; olay satırı yalnız analitik rızası olan kullanıcıda,
// takma kimlikle yazılır. Hata ve tekrar oynatılan yanıt olay üretmez. Rıza geri alınınca ve hesap silme talebinde
// kişinin satırları silinir. North Star raporu yalnız toplu sayı verir.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import pg from 'pg';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { Analytics, analyticsRef } from '../src/platform/analytics.js';
import { buildAnalyticsReport, formatAnalyticsReport } from '../src/platform/analytics-report.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { analyticsCount, asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

type Trip = Schemas['Trip'];
interface ProblemBody {
  code: string;
}

const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';
let pepper = '';

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const email = (label: string) => `analitik.${label}.${run}@example.test`;
const key = (): string => `k-${uuidv7()}`;

async function newUser(label: string): Promise<{ client: Client; id: string }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deniz', 'admin_seed') RETURNING id",
    [email(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { client: { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) }, id: u.id };
}

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else client.jar.set(name, value);
  }
}

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const settle = () => app.get(Analytics).idle();
const consent = (c: Client, analytics: boolean) =>
  call<Schemas['Consents']>('PUT', '/v1/me/consents', c, { analytics, marketingEmail: false, privacyNoticeVersion: notice });
const rowsOf = (userId: string) =>
  asOwner<{ event_name: string; dimension: string; trip_ref: Buffer | null }>(
    'SELECT event_name, dimension, trip_ref FROM platform.analytics_event WHERE actor_ref = $1 ORDER BY occurred_at, id',
    [analyticsRef(pepper, 'actor', userId)],
  );
const createTrip = (c: Client, title: string, idemKey = key()) => call<Trip & ProblemBody>('POST', '/v1/trips', c, { title }, { 'idempotency-key': idemKey });

test('analitik (PLT-01): sayaç herkes için, satır yalnız rızalı kullanıcıda; takma kimlik; hata ve tekrar sayılmaz; anonim ve misafir yalnız sayaç', async () => {
  const ece = await newUser('ece');
  const bora = await newUser('bora');
  assert.equal((await consent(ece.client, true)).status, 200);

  // Rızalı kullanıcı plan açar: sayaç +1, satırda yalnız takma kimlikler (kullanıcı ve plan kimliği düz yazılmaz).
  const created0 = await analyticsCount('trip_created');
  const idem = key();
  const trip = await createTrip(ece.client, 'Sapanca kampı', idem);
  assert.equal(trip.status, 201, JSON.stringify(trip.body));
  await settle();
  assert.equal(await analyticsCount('trip_created'), created0 + 1);
  const eceRows = await rowsOf(ece.id);
  assert.deepEqual(
    eceRows.map((r) => [r.event_name, r.dimension, r.trip_ref?.equals(analyticsRef(pepper, 'trip', trip.body.id))]),
    [['trip_created', '', true]],
  );
  const columns = await asOwner<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = 'platform' AND table_name = 'analytics_event' ORDER BY ordinal_position",
  );
  assert.deepEqual(columns.map((c) => c.column_name), ['id', 'occurred_at', 'event_name', 'dimension', 'actor_ref', 'trip_ref']);
  const plain = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.analytics_event WHERE position(convert_to($1, 'UTF8') IN actor_ref) > 0 OR position(convert_to($2, 'UTF8') IN coalesce(trip_ref, ''::bytea)) > 0",
    [ece.id, trip.body.id],
  );
  assert.equal(plain[0]?.n, '0');

  // Aynı anahtarla tekrar (Idempotent-Replayed) ve hata yanıtı olay üretmez.
  const replay = await createTrip(ece.client, 'Sapanca kampı', idem);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  const invalid = await call<ProblemBody>('POST', '/v1/trips', ece.client, { title: '' }, { 'idempotency-key': key() });
  assert.equal(invalid.status, 422);
  await settle();
  assert.equal(await analyticsCount('trip_created'), created0 + 1);
  assert.equal((await rowsOf(ece.id)).length, 1);

  // Rızasız kullanıcı: sayaç artar, satır yok.
  const boraTrip = await createTrip(bora.client, 'Bora planı');
  assert.equal(boraTrip.status, 201);
  await settle();
  assert.equal(await analyticsCount('trip_created'), created0 + 2);
  assert.deepEqual(await rowsOf(bora.id), []);

  // Davet: link oluşturma (rızalı), anonim önizleme ve misafir katılımı yalnız sayaç; kullanıcı katılımı boyutlu.
  const opened0 = await analyticsCount('invite_opened');
  const guest0 = await analyticsCount('trip_joined', 'as=guest');
  const user0 = await analyticsCount('trip_joined', 'as=user');
  const invite = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${trip.body.id}/invites`, ece.client, {}, { 'idempotency-key': key() });
  assert.equal(invite.status, 201, JSON.stringify(invite.body));
  assert.equal((await call('GET', `/v1/invites/${invite.body.token}`, null)).status, 200);
  const guest: Client = { jar: new Map() };
  const guestJoin = await call<Schemas['JoinResult']>(
    'POST',
    `/v1/invites/${invite.body.token}/join`,
    guest,
    { displayName: 'Mert', privacyNoticeVersion: notice },
    { 'idempotency-key': key() },
  );
  assert.equal(guestJoin.status, 201, JSON.stringify(guestJoin.body));
  const boraJoin = await call<Schemas['JoinResult']>('POST', `/v1/invites/${invite.body.token}/join`, bora.client, { privacyNoticeVersion: notice }, {
    'idempotency-key': key(),
  });
  assert.equal(boraJoin.status, 201, JSON.stringify(boraJoin.body));
  // Misafir RSVP'si: misafir aktör, yalnız sayaç.
  const going0 = await analyticsCount('rsvp_set', 'rsvp=going');
  assert.equal((await call('PUT', `/v1/trips/${trip.body.id}/members/me/rsvp`, guest, { rsvp: 'going' })).status, 200);
  assert.equal((await call('PUT', `/v1/trips/${trip.body.id}/members/me/rsvp`, ece.client, { rsvp: 'maybe' })).status, 200);
  await settle();
  assert.equal(await analyticsCount('invite_opened'), opened0 + 1);
  assert.equal(await analyticsCount('trip_joined', 'as=guest'), guest0 + 1);
  assert.equal(await analyticsCount('trip_joined', 'as=user'), user0 + 1);
  assert.equal(await analyticsCount('rsvp_set', 'rsvp=going'), going0 + 1);
  assert.deepEqual(
    (await rowsOf(ece.id)).map((r) => [r.event_name, r.dimension]),
    [['trip_created', ''], ['invite_link_created', ''], ['rsvp_set', 'rsvp=maybe']],
  );
  assert.deepEqual(await rowsOf(bora.id), []);

  // Maliyet görünümü okuması: boyut `basis`.
  const live0 = await analyticsCount('cost_estimate_viewed', 'basis=live');
  assert.equal((await call('GET', `/v1/trips/${trip.body.id}/cost-estimate`, ece.client)).status, 200);
  await settle();
  assert.equal(await analyticsCount('cost_estimate_viewed', 'basis=live'), live0 + 1);
});

test('analitik (PLT-01): rıza geri alınınca ve hesap silme talebinde kişinin satırları silinir; sayaç kalır; sonra satır yazılmaz', async () => {
  const deniz = await newUser('deniz');
  const cem = await newUser('cem');
  assert.equal((await consent(deniz.client, true)).status, 200);
  assert.equal((await consent(cem.client, true)).status, 200);
  assert.equal((await createTrip(deniz.client, 'Deniz planı')).status, 201);
  assert.equal((await createTrip(cem.client, 'Cem planı')).status, 201);
  await settle();
  assert.equal((await rowsOf(deniz.id)).length, 1);
  assert.equal((await rowsOf(cem.id)).length, 1);
  const total = await analyticsCount('trip_created');

  // Geri alma: aynı transaction'da satırlar gider; sonraki olay yalnız sayaç.
  const off = await consent(deniz.client, false);
  assert.deepEqual([off.status, off.body.analytics], [200, false]);
  assert.deepEqual(await rowsOf(deniz.id), []);
  assert.equal((await rowsOf(cem.id)).length, 1, 'başkasının satırı kalır');
  assert.equal((await createTrip(deniz.client, 'Deniz ikinci')).status, 201);
  await settle();
  assert.deepEqual(await rowsOf(deniz.id), []);
  assert.equal(await analyticsCount('trip_created'), total + 1);

  // Hesap silme talebi: satırlar gider (bekleyen hesapta yenisi yazılmaz).
  const del = await call<Schemas['DeletionScheduled']>('DELETE', '/v1/me', cem.client);
  assert.equal(del.status, 202, JSON.stringify(del.body));
  assert.deepEqual(await rowsOf(cem.id), []);
});

test('North Star raporu (PLT-01): haftalık karar verilmiş plan ve olay hunisi; yalnız toplu sayı, kimlik ya da e-posta yok', async () => {
  const client = new pg.Client({ connectionString: testUrls().migrator });
  await client.connect();
  try {
    await assert.rejects(buildAnalyticsReport(client, { weeks: 0, days: 28 }), /weeks/);
    await assert.rejects(buildAnalyticsReport(client, { weeks: 8, days: 401 }), /days/);
    const report = await buildAnalyticsReport(client, { weeks: 8, days: 28 });
    assert.equal(report.northStar.length, 8);
    assert.ok(report.northStar.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.weekStart) && new Date(`${w.weekStart}T00:00:00Z`).getUTCDay() === 1));
    assert.equal(report.events.length, 24);
    const created = report.events.find((e) => e.name === 'trip_created');
    assert.ok((created?.total ?? 0) >= 4);
    assert.ok((created?.consentedEvents ?? 0) >= 1);
    const joined = report.events.find((e) => e.name === 'trip_joined');
    assert.deepEqual(joined?.byDimension.map((d) => d.dimension).sort(), ['as=guest', 'as=user']);
    const text = formatAnalyticsReport(report);
    assert.match(text, /North Star/);
    assert.doesNotMatch(text, /[0-9a-f]{8}-[0-9a-f]{4}-/i, 'kimlik dökülmez');
    assert.doesNotMatch(text, /@/, 'e-posta dökülmez');
    // Uygulama rolü görünümü ve tabloları okuyamaz.
    const api = new pg.Client({ connectionString: testUrls().api });
    await api.connect();
    try {
      await assert.rejects(api.query('SELECT * FROM platform.v_north_star_weekly'), /permission denied/);
      await assert.rejects(api.query('SELECT * FROM platform.analytics_counter'), /permission denied/);
    } finally {
      await api.end();
    }
  } finally {
    await client.end();
  }
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
  pepper = process.env.IDENTITY_PEPPER ?? '';
});

after(async () => {
  await app.close();
  await asOwner('DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [
    `analitik.%.${run}@example.test`,
  ]);
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`analitik.%.${run}@example.test`]);
});
