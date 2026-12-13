// İlçe araması ve kayıtlı çıkış noktaları uçtan uca (GEO-01; RAD-02 AC2–AC3, İL-10; INP-01, AZ-04, WEB-03).
// Gerçek PostgreSQL + Valkey. Oturum giriş akışı yerine doğrudan servisle açılır (giriş akışı identity.int.test.ts'de).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { latLngToCell } from 'h3-js';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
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
    [`cikis.${label}.${run}@example.test`],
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
  opts: { body?: unknown; headers?: Record<string, string>; csrf?: string | null } = {},
): Promise<Res> {
  const headers: Record<string, string> = { origin: ORIGIN, ...opts.headers };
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

const districts = (q: string, extra = '') => call('GET', `/v1/districts?q=${encodeURIComponent(q)}${extra}`, null);
const names = (r: Res) => (r.body.items as { name: string; province: string }[]).map((d) => `${d.name}/${d.province}`);
const save = (actor: Actor | null, body: unknown, opts: { csrf?: string | null } = {}) =>
  call('POST', '/v1/me/saved-origins', actor, { body, ...opts });
const list = (actor: Actor | null) => call('GET', '/v1/me/saved-origins', actor);
const stored = (userId: string) =>
  asOwner<{ label: string; origin_cell_id: string; district_id: string | null }>(
    'SELECT label, origin_cell_id::text, district_id FROM identity.saved_origin WHERE user_id = $1 ORDER BY created_at, id',
    [userId],
  );
const errorsOf = (r: Res) => (r.body.errors as { pointer: string; code: string }[]).map((e) => [e.pointer, e.code]);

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

test('ilçe araması: Türkçe harf katlama, il adı, yazım hatası; spec yanıtı; herkese açık önbellek ve ETag', async () => {
  const r = await districts('kadikoy');
  assert.equal(r.status, 200);
  assert.deepEqual(names(r), ['Kadıköy/İstanbul']);
  for (const item of r.body.items as unknown[]) assert.deepEqual(validate('#/components/schemas/District', item), []);
  assert.deepEqual((r.body.items as { id: string; center: unknown }[])[0], {
    id: S.districtKadikoy,
    name: 'Kadıköy',
    province: 'İstanbul',
    center: { lat: 40.99, lon: 29.03 },
  });
  assert.equal(r.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  assert.equal(r.headers.get('ratelimit-limit'), '300');
  const etag = r.headers.get('etag');
  assert.ok(etag);
  const again = await call('GET', '/v1/districts?q=kadikoy', null, { headers: { 'if-none-match': etag } });
  assert.equal(again.status, 304);

  assert.deepEqual(names(await districts('ÜSKÜDAR')), ['Üsküdar/İstanbul']);
  assert.deepEqual(names(await districts('izmit')), ['İzmit/Kocaeli']);
  assert.deepEqual(names(await districts('IZMIT')), ['İzmit/Kocaeli']);
  // İl adıyla: o ilin sözlükteki bütün ilçeleri (alt dize eşleşmesi).
  assert.deepEqual(names(await districts('istanbul')).sort(), ['Beşiktaş/İstanbul', 'Kadıköy/İstanbul', 'Üsküdar/İstanbul']);
  // Yazım hatası (bir harf eksik) kelime benzerliğiyle bulunur.
  assert.deepEqual(names(await districts('sapnca')), ['Sapanca/Sakarya']);
  assert.deepEqual(names(await districts('uskdar')), ['Üsküdar/İstanbul']);
  // Adı aranan metinle başlayan ilçe önce gelir.
  assert.equal(names(await districts('kart'))[0], 'Kartepe/Kocaeli');
  assert.equal(((await districts('istanbul', '&limit=2')).body.items as unknown[]).length, 2);
});

test('ilçe araması: LIKE jokerleri her şeyi eşleştirmez; parametre kuralları 422; kimlik yanıtı değiştirmez', async () => {
  assert.deepEqual(names(await districts('%%')), []);
  assert.deepEqual(names(await districts('__')), []);
  const cases: [string, string, string][] = [
    ['/v1/districts', '#/query/q', 'required'],
    ['/v1/districts?q=a', '#/query/q', 'min_length'],
    [`/v1/districts?q=${'x'.repeat(61)}`, '#/query/q', 'max_length'],
    ['/v1/districts?q=ka%07', '#/query/q', 'format'],
    ['/v1/districts?q=ka&limit=0', '#/query/limit', 'min'],
    ['/v1/districts?q=ka&limit=101', '#/query/limit', 'max'],
    ['/v1/districts?q=ka&q=kb', '#/query/q', 'duplicate_parameter'],
    ['/v1/districts?q=ka&province=x', '#/query/province', 'unknown_field'],
  ];
  for (const [path, pointer, code] of cases) {
    const r = await call('GET', path, null);
    assert.equal(r.status, 422, path);
    assert.deepEqual(validate('#/components/schemas/ValidationProblem', r.body), [], path);
    assert.deepEqual(errorsOf(r), [[pointer, code]], path);
  }
  const a = await newActor('ara');
  const anon = await districts('kadikoy');
  const authed = await call('GET', '/v1/districts?q=kadikoy', a);
  assert.equal(authed.status, 200);
  assert.equal(authed.headers.get('etag'), anon.headers.get('etag'));
});

test('kayıtlı çıkış noktası: nokta r8 hücresine yuvarlanır; ham koordinat saklanmaz ve dönmez; ilçe adı eklenir', async () => {
  const a = await newActor('nokta');
  // Hücre merkezi 5 ondalıkla döner; 6 ondalıklı girdi yanıtta kendiliğinden görünemez.
  const input = { lat: 40.990317, lon: 29.028711 };
  const r = await save(a, { label: '  Ev  ', origin: input });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/SavedOrigin', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const origin = r.body.origin as { cellId: string; lat: number; lon: number; districtName: string | null };
  const expected = latLngToCell(input.lat, input.lon, 8);
  assert.equal(origin.cellId, expected);
  assert.equal(origin.districtName, 'Kadıköy');
  assert.notEqual(origin.lat, input.lat);
  assert.notEqual(origin.lon, input.lon);
  assert.equal(r.body.label, 'Ev');
  // Yanıt gövdesinde girdi koordinatı hiçbir biçimde yok.
  assert.ok(!JSON.stringify(r.body).includes('40.990317') && !JSON.stringify(r.body).includes('29.028711'));
  assert.deepEqual(await stored(a.userId), [{ label: 'Ev', origin_cell_id: BigInt(`0x${expected}`).toString(), district_id: S.districtKadikoy }]);

  // İlçe adından: ilçe merkezinin hücresi.
  const d = await save(a, { label: 'İş', origin: { districtId: S.districtIzmit } });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  assert.equal((d.body.origin as { cellId: string }).cellId, latLngToCell(40.765, 29.94, 8));
  assert.equal((d.body.origin as { districtName: string }).districtName, 'İzmit');

  const l = await list(a);
  assert.equal(l.status, 200);
  assert.equal(l.headers.get('cache-control'), 'private, no-store');
  const items = l.body.items as { label: string; origin: unknown }[];
  for (const item of items) assert.deepEqual(validate('#/components/schemas/SavedOrigin', item), []);
  assert.deepEqual(items.map((i) => i.label), ['Ev', 'İş']);
  assert.deepEqual(items[0]?.origin, origin, 'liste kayıt anındaki yuvarlanmış noktayı döner');
});

test('kayıtlı çıkış noktası: kapsama dışı nokta, olmayan ilçe, aynı ad ve gövde hataları 422; satır yazılmaz', async () => {
  const a = await newActor('hata');
  const cases: [unknown, [string, string]][] = [
    // Ankara: sentetik ilçe listesinde kapsama yok (tam listeyle kapsanır).
    [{ label: 'Uzak', origin: { lat: 39.93, lon: 32.85 } }, ['/origin', 'origin_outside_tr']],
    [{ label: 'Yok', origin: { districtId: '0190a000-0000-7000-8000-00000000dead' } }, ['/origin/districtId', 'reference_not_found']],
    [{ label: '   ', origin: { lat: 40.99, lon: 29.03 } }, ['/label', 'min_length']],
    [{ label: 'Ev\u202E', origin: { lat: 40.99, lon: 29.03 } }, ['/label', 'format']],
  ];
  for (const [body, error] of cases) {
    const r = await save(a, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.deepEqual(validate('#/components/schemas/ValidationProblem', r.body), [], JSON.stringify(r.body));
    assert.deepEqual(errorsOf(r), [error]);
  }
  // Şema: kaba kutu dışı, fazla alan, iki biçim birden, uzun ad.
  for (const body of [
    { label: 'Ev', origin: { lat: 48.85, lon: 2.35 } },
    { label: 'Ev', origin: { lat: 40.99, lon: 29.03, accuracy: 5 } },
    { label: 'Ev', origin: { lat: 40.99, lon: 29.03, districtId: S.districtKadikoy } },
    { label: 'x'.repeat(31), origin: { lat: 40.99, lon: 29.03 } },
    { label: 'Ev', origin: { lat: 40.99, lon: 29.03 }, userId: a.userId },
  ]) {
    const r = await save(a, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal(r.body.code, 'validation-failed');
  }
  // Ham girdi hata gövdesine yansımaz (LOG-02).
  const far = await save(a, { label: 'Uzak', origin: { lat: 39.9312, lon: 32.8543 } });
  assert.ok(!JSON.stringify(far.body).includes('39.9312'));
  assert.deepEqual(await stored(a.userId), []);
  // Aynı ad ikinci kez: 422 invariant.
  assert.equal((await save(a, { label: 'Ev', origin: { lat: 40.99, lon: 29.03 } })).status, 201);
  const dup = await save(a, { label: 'Ev', origin: { districtId: S.districtBesiktas } });
  assert.equal(dup.status, 422);
  assert.deepEqual(errorsOf(dup), [['/label', 'invariant']]);
});

test('kayıtlı çıkış noktası: en çok 3; dördüncü 409 resource-limit-reached; silince yer açılır', async () => {
  const a = await newActor('sinir');
  for (const [label, districtId] of [['Ev', S.districtKadikoy], ['İş', S.districtBesiktas], ['Anne', S.districtUskudar]] as const) {
    assert.equal((await save(a, { label, origin: { districtId } })).status, 201);
  }
  const fourth = await save(a, { label: 'Yazlık', origin: { districtId: S.districtSapanca } });
  assert.equal(fourth.status, 409);
  assert.deepEqual(validate('#/components/schemas/ConflictProblem', fourth.body), []);
  assert.equal(fourth.body.code, 'resource-limit-reached');
  assert.equal(fourth.body.limit, 'saved_origins');
  assert.equal((await stored(a.userId)).length, 3);
  const first = ((await list(a)).body.items as { id: string }[])[0];
  assert.ok(first);
  const del = await call('DELETE', `/v1/me/saved-origins/${first.id}`, a);
  assert.equal(del.status, 204);
  assert.equal((await save(a, { label: 'Yazlık', origin: { districtId: S.districtSapanca } })).status, 201);
});

test('kayıtlı çıkış noktası: yalnız sahibi görür ve siler (404); oturumsuz 401; CSRF 403; sorgu parametresi 422', async () => {
  const a = await newActor('sahip');
  const b = await newActor('baska');
  const mine = await save(a, { label: 'Ev', origin: { districtId: S.districtKadikoy } });
  assert.equal(mine.status, 201);
  const id = mine.body.id as string;
  assert.deepEqual((await list(b)).body.items, []);
  for (const target of [id, '0190a000-0000-7000-8000-00000000dead', 'not-a-uuid']) {
    const r = await call('DELETE', `/v1/me/saved-origins/${target}`, b);
    assert.equal(r.status, 404, target);
    assert.equal(r.body.code, 'not-found');
  }
  assert.equal((await stored(a.userId)).length, 1);

  assert.equal((await list(null)).status, 401);
  assert.equal((await save(null, { label: 'Ev', origin: { lat: 40.99, lon: 29.03 } })).status, 401);
  assert.equal((await call('DELETE', `/v1/me/saved-origins/${id}`, null)).status, 401);
  assert.equal((await save(a, { label: 'İş', origin: { lat: 40.99, lon: 29.03 } }, { csrf: null })).status, 403);
  assert.equal((await call('DELETE', `/v1/me/saved-origins/${id}`, a, { csrf: null })).status, 403);
  assert.equal((await call('GET', '/v1/me/saved-origins?limit=5', a)).status, 422);
  assert.equal((await stored(a.userId)).length, 1);
  assert.equal((await call('DELETE', `/v1/me/saved-origins/${id}`, a)).status, 204);
  assert.equal((await call('DELETE', `/v1/me/saved-origins/${id}`, a)).status, 404);
});
