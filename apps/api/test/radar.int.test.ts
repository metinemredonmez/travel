// Weekend Radar araması uçtan uca: girdi, kayıt, okuma ve anonim sınır (RAD-A; RAD-01…04, İL-10; INP-01,
// AZ-02, AZ-04, API-02, RES-01, WEB-03). Gerçek PostgreSQL + Valkey. Plan içeriği radar-plans.int.test.ts'te (RAD-B).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { latLngToCell } from 'h3-js';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { RadarRetentionHandler } from '../src/modules/radar/retention.handler.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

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

interface Res {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
}

async function newActor(label: string): Promise<Actor> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [`radar.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call(
  method: string,
  path: string,
  actor: Actor | null,
  opts: { body?: unknown; csrf?: string | null } = {},
): Promise<Res> {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (actor) {
    headers.cookie = actor.cookie;
    if (method !== 'GET' && opts.csrf !== null) headers[CSRF_HEADER] = opts.csrf ?? actor.csrf;
  }
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {}, headers: res.headers };
}

const search = (actor: Actor | null, body: unknown, opts: { csrf?: string | null } = {}) =>
  call('POST', '/v1/radar/searches', actor, { body, ...opts });
const read = (actor: Actor | null, id: string) => call('GET', `/v1/radar/searches/${id}`, actor);
const errorsOf = (r: Res) => (r.body.errors as { pointer: string; code: string }[]).map((e) => [e.pointer, e.code]);
const cellOf = (lat: number, lon: number) => BigInt(`0x${latLngToCell(lat, lon, 8)}`).toString();
const countSearches = async () => Number((await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM radar.radar_search'))[0]?.n);

/** Şimdiden `days` gün sonra, tam saatte başlayan `hours` saatlik açık aralık. */
function windowIn(days: number, hours: number): { start: string; end: string } {
  const start = Math.ceil((Date.now() + days * 86_400_000) / 3_600_000) * 3_600_000;
  return { start: new Date(start).toISOString(), end: new Date(start + hours * 3_600_000).toISOString() };
}

const kadikoyQuery = {
  timeWindow: { preset: 'next_weekend' },
  origin: { districtId: S.districtKadikoy },
  maxDriveMinutes: 120,
  party: { adults: 2 },
};

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  // Testteki istek sayısı varsayılan kotayı aşar; iki sınıf farklı değerle ayırt edilir (RES-01).
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      radar: [{ limit: 100, windowSeconds: 60 }],
      'radar-anon': [{ limit: 200, windowSeconds: 60 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

test('anonim arama: 201, Location, private no-store, anonim kota; en çok 5 sonuç; yuvarlanmış çıkış noktası; spec', async () => {
  const r = await search(null, {
    timeWindow: { preset: 'next_weekend' },
    origin: { lat: 40.9912, lon: 29.0301 },
    maxDriveMinutes: 120,
    party: { adults: 6, children: 0, pets: { count: 1, size: 'medium' } },
    budget: { perPersonMaxKurus: 300_000, mode: 'flexible' },
    stay: { type: 'overnight', nights: 1, accommodationTypes: ['bungalow', 'glamping'] },
    vibe: {
      tags: [
        { tag: 'pet_friendly', required: true },
        { tag: 'lakeside', required: false },
      ],
      freeText: 'gizli serbest metin',
    },
    regionIds: [S.regionSapancaKartepe],
    limit: 8,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/RadarSearch', r.body), []);
  const id = r.body.id as string;
  assert.equal(r.headers.get('location'), `/v1/radar/searches/${id}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.headers.get('ratelimit-limit'), '200');
  assert.equal(r.body.resultLimitApplied, 5);
  // Orta boy köpek (≤ 25 kg) bungalovun 15 kg sınırını aşar; glamping hayvan kabul etmez: plan yok (RAD-04).
  assert.deepEqual(r.body.plans, []);
  assert.equal(r.body.rankingVersion, 1);
  assert.equal(r.body.tripId, null);
  const query = r.body.query as Record<string, unknown>;
  const origin = query.origin as { cellId: string; lat: number; lon: number; districtName: string | null };
  assert.equal(origin.cellId, latLngToCell(40.9912, 29.0301, 8));
  assert.equal(origin.districtName, 'Kadıköy');
  assert.notEqual(origin.lat, 40.9912, 'ham enlem yanıtta');
  assert.deepEqual(query.vibe, {
    tags: [
      { tag: 'pet_friendly', required: true },
      { tag: 'lakeside', required: false },
    ],
  });
  assert.equal(query.limit, 8);
  assert.deepEqual(query.regionIds, [S.regionSapancaKartepe]);
  const created = Date.parse(r.body.createdAt as string);
  assert.equal(Date.parse(r.body.expiresAt as string) - created, 30 * 86_400_000);

  // Kayıtta yalnız hücre: ham koordinat ve serbest metin hiçbir sütunda yok (İL-10, AI-01 AC3).
  const [row] = await asOwner<Record<string, unknown>>('SELECT *, origin_cell_id::text AS cell FROM radar.radar_search WHERE id = $1', [id]);
  assert.ok(row);
  assert.equal(row.cell, cellOf(40.9912, 29.0301));
  assert.equal(row.actor_kind, 'anonymous');
  assert.equal(row.user_id, null);
  assert.equal(row.source, 'form');
  assert.equal(row.request_id, r.headers.get('x-request-id'));
  assert.equal(row.stay_type, 'overnight');
  assert.equal(row.stay_nights, 1);
  assert.equal(row.pets_size, 'medium');
  const dump = JSON.stringify(row);
  for (const raw of ['40.9912', '29.0301', 'gizli serbest metin']) assert.ok(!dump.includes(raw), `kayıtta "${raw}" var`);
});

test('kullanıcı araması: kayıtlı çıkış noktası yalnız sahibine; okuma sahibine tam, başkasına ve anonime 404; CSRF', async () => {
  const a = await newActor('a');
  const b = await newActor('b');
  const saved = await call('POST', '/v1/me/saved-origins', a, { body: { label: 'Ev', origin: { districtId: S.districtKadikoy } } });
  assert.equal(saved.status, 201);
  const savedOriginId = saved.body.id as string;
  const body = {
    timeWindow: windowIn(3, 10),
    origin: { savedOriginId },
    maxDriveMinutes: 90,
    party: { adults: 3, children: 2 },
    stay: { type: 'day_trip' },
    vibe: { tags: [{ tag: 'forest', required: false }] },
    limit: 12,
  };

  // CSRF token'ı olmayan çerezli istek reddedilir (WEB-03); kayıt yazılmaz.
  const before = await countSearches();
  assert.equal((await search(a, body, { csrf: null })).status, 403);
  assert.equal(await countSearches(), before);

  const mine = await search(a, body);
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
  assert.deepEqual(validate('#/components/schemas/RadarSearch', mine.body), []);
  assert.equal(mine.headers.get('ratelimit-limit'), '100');
  assert.equal(mine.body.resultLimitApplied, null);
  const q = mine.body.query as Record<string, unknown>;
  assert.equal((q.origin as { districtName: string }).districtName, 'Kadıköy');
  assert.deepEqual(q.stay, { type: 'day_trip', accommodationTypes: [] });
  assert.deepEqual(q.budget, null);
  assert.deepEqual(q.timeWindow, body.timeWindow);
  const id = mine.body.id as string;
  const [row] = await asOwner<{ user_id: string; actor_kind: string }>('SELECT user_id, actor_kind FROM radar.radar_search WHERE id = $1', [id]);
  assert.deepEqual(row, { user_id: a.userId, actor_kind: 'user' });

  // Başkasının kayıtlı çıkış noktası ve anonim istekte kayıtlı çıkış noktası: aynı 422 (AZ-04).
  for (const actor of [b, null]) {
    const r = await search(actor, body);
    assert.equal(r.status, 422);
    assert.deepEqual(errorsOf(r), [['/origin/savedOriginId', 'reference_not_found']]);
  }

  // Okuma: sahibine POST yanıtının aynısı; başkasına, anonime, bozuk ve olmayan kimliğe 404.
  const got = await read(a, id);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(got.body, mine.body);
  for (const [actor, target] of [
    [b, id],
    [null, id],
    [a, 'bozuk-kimlik'],
    [a, uuidv7()],
  ] as const) {
    const r = await read(actor, target);
    assert.equal(r.status, 404, `${actor ? 'kullanıcı' : 'anonim'} ${target}`);
    assert.equal(r.body.code, 'not-found');
  }

  // Anonim arama kimliği bilen herkese açık, çıkış noktası gizli (API-02); oluşturan anonim de aynı projeksiyonu görür.
  const anon = await search(null, kadikoyQuery);
  assert.equal(anon.status, 201);
  for (const actor of [null, a]) {
    const r = await read(actor, anon.body.id as string);
    assert.equal(r.status, 200);
    assert.deepEqual(validate('#/components/schemas/RadarSearch', r.body), []);
    assert.equal((r.body.query as { origin: unknown }).origin, null);
    assert.deepEqual({ ...(r.body.query as object), origin: 'x' }, { ...(anon.body.query as object), origin: 'x' });
  }
});

test('girdi doğrulaması 422 (RAD-01 AC2, INP-01): şema ve iş kuralı hataları alan bazında, birlikte; kayıt yazılmaz', async () => {
  const before = await countSearches();
  const cases: [unknown, string[][]][] = [
    [{ ...kadikoyQuery, maxDriveMinutes: 300 }, [['/maxDriveMinutes', 'max']]],
    [{ ...kadikoyQuery, party: { adults: 25 } }, [['/party/adults', 'max']]],
    [{ ...kadikoyQuery, party: { adults: 20, children: 5 } }, [['/party', 'invariant']]],
    [{ ...kadikoyQuery, sort: 'price' }, [['/sort', 'unknown_field']]],
    [{ ...kadikoyQuery, timeWindow: { start: windowIn(2, 6).end, end: windowIn(2, 6).start } }, [['/timeWindow/end', 'invariant']]],
    [{ ...kadikoyQuery, timeWindow: windowIn(70, 6) }, [['/timeWindow/start', 'max']]],
    [{ ...kadikoyQuery, party: { adults: 2, pets: { count: 1 } } }, [['/party/pets/size', 'required']]],
    [{ ...kadikoyQuery, stay: { type: 'overnight' } }, [['/stay/nights', 'required']]],
    [{ ...kadikoyQuery, origin: { lat: 39.93, lon: 32.85 } }, [['/origin', 'origin_outside_tr']]],
    [
      { ...kadikoyQuery, origin: { districtId: uuidv7() }, regionIds: [S.regionIgneada, uuidv7()], party: { adults: 19, children: 2 } },
      [
        ['/party', 'invariant'],
        ['/origin/districtId', 'reference_not_found'],
        ['/regionIds/1', 'reference_not_found'],
      ],
    ],
  ];
  for (const [body, expected] of cases) {
    const r = await search(null, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.headers.get('content-type')?.startsWith('application/problem+json'), true);
    assert.deepEqual(errorsOf(r), expected, JSON.stringify(body));
  }
  assert.equal(await countSearches(), before);
});

test('anonim erişim bayrağı: kapalıyken anonim 401, kullanıcı aramaya devam eder; açılınca anonim yine 201', async () => {
  const flags = app.get(FeatureFlags);
  const user = await newActor('bayrak');
  try {
    await asOwner("UPDATE platform.feature_flag SET enabled = false WHERE key = 'radar.anonymous.enabled'");
    flags.invalidate();
    const denied = await search(null, kadikoyQuery);
    assert.equal(denied.status, 401);
    assert.equal(denied.body.code, 'unauthenticated');
    assert.equal((await search(user, kadikoyQuery)).status, 201);
  } finally {
    await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
    flags.invalidate();
  }
  assert.equal((await search(null, kadikoyQuery)).status, 201);
});

test('saklama (NFR-10): 30 günü geçen arama okunamaz; worker işi süresi geçenleri gruplar hâlinde siler', async () => {
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await search(null, kadikoyQuery);
    assert.equal(r.status, 201);
    ids.push(r.body.id as string);
  }
  const keep = await search(null, kadikoyQuery);
  await asOwner(
    `UPDATE radar.radar_search SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
      WHERE id = ANY($1::uuid[])`,
    [ids],
  );
  assert.equal((await read(null, ids[0] as string)).status, 404);

  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  try {
    const handler = new RadarRetentionHandler(db, { register: () => undefined } as unknown as JobRegistry);
    // Önceki testlerden süresi geçen kayıt kalmadı: 2'lik gruplarla tam 3 satır.
    assert.equal(await handler.run(2, 10), 3);
    assert.equal(await handler.run(2, 10), 0);
  } finally {
    await pool.end();
  }
  const left = await asOwner<{ id: string }>('SELECT id FROM radar.radar_search WHERE id = ANY($1::uuid[])', [[...ids, keep.body.id]]);
  assert.deepEqual(left, [{ id: keep.body.id }]);
  assert.equal((await read(null, keep.body.id as string)).status, 200);
});
