// Menzil alanı, "Sürpriz yap", arama geçmişi ve kayıtlı arama uçtan uca (RAD-10, RAD-11, RAD-12; G-17, G-18; 0088; AZ-01, AZ-02, AZ-04, INP-01, RES-01).
// Gerçek PostgreSQL + Valkey, sentetik katalog; rotalama ve hava kapalı (dışarıya istek yok).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Search = Schemas['RadarSearch'];

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const DAY = 86_400_000;
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

interface Actor {
  cookie: string;
  csrf: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

async function newActor(label: string): Promise<Actor> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [`kayit.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call<T>(method: string, path: string, actor: Actor | null, body?: unknown): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (actor) {
    headers.cookie = actor.cookie;
    if (method !== 'GET') headers[CSRF_HEADER] = actor.csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

async function search(actor: Actor | null, body: unknown = overnight()): Promise<Search> {
  const r = await call<Search>('POST', '/v1/radar/searches', actor, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}


const overnight = (over: Record<string, unknown> = {}) => ({
  timeWindow: { preset: 'next_weekend' },
  origin: { lat: 40.99, lon: 29.03 },
  maxDriveMinutes: 120,
  party: { adults: 2 },
  stay: { type: 'overnight', nights: 1 },
  regionIds: [S.regionSapancaKartepe],
  vibe: { tags: [{ tag: 'lakeside', required: false }] },
  ...over,
});

type Saved = Schemas['SavedSearch'];
type Problem = { code: string; errors?: { pointer: string; code: string }[]; limit?: string };

const errorsOf = (b: unknown) => ((b as Problem).errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const surprise = (actor: Actor | null, id: string, exclude: string[] = []) =>
  call<Schemas['SurprisePlan']>('GET', `/v1/radar/searches/${id}/surprise${exclude.length > 0 ? `?exclude=${exclude.join(',')}` : ''}`, actor);
const saved = (actor: Actor) => call<{ items: Saved[] }>('GET', '/v1/me/saved-searches', actor).then((r) => r.body.items);
const save = (actor: Actor | null, searchId: string, name: string) => call<Saved & Problem>('POST', '/v1/me/saved-searches', actor, { searchId, name });

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'radar-anon': [{ limit: 200, windowSeconds: 60 }],
      radar: [{ limit: 200, windowSeconds: 60 }],
      read: [{ limit: 500, windowSeconds: 60 }],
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

test('sürpriz plan (RAD-12): yalnız aramanın kendi planlarından ve eşiği geçenlerden; elenen gelmez; başkasının araması 404', async () => {
  const owner = await newActor('surpriz');
  const s = await search(owner);
  assert.ok(s.plans.length >= 2);
  // Eşiği belirgin yapmak için skorlar yazılır: biri dışında hepsi geçer.
  const all = s.plans.map((p) => p.id);
  const [low, ...high] = all;
  await asOwner('UPDATE radar.plan_suggestion SET score = CASE WHEN id = $2 THEN 69.99 ELSE 70 END WHERE search_id = $1', [s.id, low]);
  const seen = new Set<string>();
  for (let i = 0; i < 12; i += 1) {
    const r = await surprise(owner, s.id, [...seen].slice(0, high.length - 1));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(validate('#/components/schemas/SurprisePlan', r.body), []);
    assert.deepEqual([r.body.eligibleCount, r.body.minScore], [high.length, 70]);
    assert.ok(r.body.plan && high.includes(r.body.plan.id));
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    seen.add(r.body.plan.id);
  }
  assert.deepEqual([...seen].sort(), [...high].sort(), 'eleyerek bütün uygun planlar gelir');
  const none = await surprise(owner, s.id, high);
  assert.deepEqual([none.body.plan, none.body.eligibleCount], [null, high.length]);

  // Yayından kalkan tesisin planı çıkmaz.
  const place = (await asOwner<{ place_id: string }>('SELECT place_id FROM radar.plan_suggestion WHERE id = $1', [high[0]]))[0]?.place_id;
  await asOwner("UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'ops' WHERE id = $1", [place]);
  try {
    assert.ok((await surprise(owner, s.id)).body.eligibleCount < high.length);
  } finally {
    await asOwner("UPDATE catalog.place SET status = 'published', suspended_at = NULL, suspension_reason = NULL WHERE id = $1", [place]);
  }
  // AZ-04: başkası, anonim ve olmayan arama aynı yanıtı alır. INP-01: bozuk ve çok uzun eleme listesi.
  const other = await newActor('surpriz-baskasi');
  for (const [who, id] of [[other, s.id], [null, s.id], [owner, uuidv7()], [owner, 'x']] as const) assert.equal((await surprise(who, id)).status, 404);
  for (const bad of [['x'], [''], Array.from({ length: 21 }, () => uuidv7())]) assert.deepEqual([(await surprise(owner, s.id, bad)).status, errorsOf((await surprise(owner, s.id, bad)).body)], [422, ['#/query/exclude format']]);
  assert.equal((await call('GET', `/v1/radar/searches/${s.id}/surprise?exclude=${uuidv7()}&exclude=${uuidv7()}`, owner)).status, 422);
  // Anonim arama kimliğini bilen herkes için açıktır (getRadarSearch ile aynı kural).
  assert.equal((await surprise(null, (await search(null)).id)).status, 200);
});

test('arama geçmişi ve kayıtlı arama (RAD-11; AZ-01, AZ-04, INP-01): yalnız sahibinin; sorgu sunucudan kopyalanır; yeniden aranabilir; geçmiş tarih ileri haftaya kayar', async () => {
  const [ada, bora] = [await newActor('ada'), await newActor('bora')];
  const recent = (who: Actor) => call<{ items: Schemas['RecentSearch'][] }>('GET', '/v1/me/searches', who);
  assert.deepEqual((await recent(ada)).body.items, []);
  const first = await search(ada);
  const second = await search(ada, overnight({ maxDriveMinutes: 90, stay: undefined, vibe: undefined, budget: { perPersonMaxKurus: 300_000, mode: 'flexible' } }));
  const list = await recent(ada);
  assert.deepEqual(validate('#/components/schemas/RecentSearch', list.body.items[0]), []);
  assert.deepEqual(list.body.items.map((x) => x.id), [second.id, first.id], 'en yeni önce');
  assert.deepEqual(list.body.items[1]?.query, first.query, 'geçmişteki sorgu aramanın yankısıyla aynı');
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual((await recent(bora)).body.items, []);
  for (const path of ['/v1/me/searches', '/v1/me/saved-searches']) assert.equal((await call('GET', path, null)).status, 401);

  const made = await save(ada, second.id, '  Göl kaçamağı ');
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(validate('#/components/schemas/SavedSearch', made.body), []);
  assert.deepEqual([made.body.name, made.body.dateShifted, made.body.query], ['Göl kaçamağı', false, second.query]);
  assert.deepEqual(await saved(ada), [made.body]);
  assert.deepEqual(await saved(bora), []);

  // Başkasının, anonim, olmayan ve süresi geçmiş arama aynı 422; aynı ad 422.
  const expired = await search(ada);
  await asOwner("UPDATE radar.radar_search SET created_at = now() - interval '31 days', expires_at = now() - interval '1 day' WHERE id = $1", [expired.id]);
  for (const id of [(await search(bora)).id, (await search(null)).id, uuidv7(), expired.id]) {
    const r = await save(ada, id, 'Sızıntı');
    assert.deepEqual([r.status, errorsOf(r.body)], [422, ['/searchId reference_not_found']]);
  }
  assert.ok(!(await recent(ada)).body.items.some((x) => x.id === expired.id));
  assert.deepEqual(errorsOf((await save(ada, first.id, 'Göl kaçamağı')).body), ['/name invariant']);
  for (const name of ['   ', 'x'.repeat(61), 'yön‮']) assert.equal((await save(ada, first.id, name)).status, 422, JSON.stringify(name));
  assert.equal((await call('POST', '/v1/me/saved-searches', ada, { searchId: first.id, name: 'Fazla', query: {} })).status, 422);
  assert.equal((await save(null, first.id, 'Anonim')).status, 401);

  // Kaydedilen pencere geçmişte kaldı: aynı gün ve saatler, gelecekteki ilk hafta. Dönen sorgu olduğu gibi yeniden aranabilir.
  await asOwner(`UPDATE radar.saved_search SET time_window = tstzrange(lower(time_window) - interval '70 days', upper(time_window) - interval '70 days', '[)') WHERE id = $1`, [made.body.id]);
  const [shifted] = await saved(ada);
  assert.ok(shifted);
  assert.equal(shifted.dateShifted, true);
  const [start, was] = [Date.parse(shifted.query.timeWindow.start), Date.parse(second.query.timeWindow.start)];
  assert.ok(start > Date.now() && start - Date.now() <= 7 * DAY && (was - start) % (7 * DAY) === 0);
  const { origin, timeWindow, ...rest } = shifted.query;
  assert.ok(origin);
  const again = await search(ada, { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== null)), timeWindow, origin: { lat: origin.lat, lon: origin.lon } });
  assert.deepEqual(again.query, shifted.query);

  // Silme: başkası silemez (404), sahibi siler; ikinci silme 404.
  const del = (who: Actor, id: string) => call('DELETE', `/v1/me/saved-searches/${id}`, who).then((r) => r.status);
  assert.deepEqual([await del(bora, made.body.id), await del(ada, 'x'), (await saved(ada)).length], [404, 404, 1]);
  assert.deepEqual([await del(ada, made.body.id), await del(ada, made.body.id), (await saved(ada)).length], [204, 404, 0]);
});

test('kayıtlı arama en çok 20 (RES-01): 21. kayıt 409 ve sınırın adı; arama kaydı silinse de kayıtlı arama kalır', async () => {
  const cem = await newActor('cem');
  const s = await search(cem);
  for (let i = 1; i <= 20; i += 1) assert.equal((await save(cem, s.id, `Kayıt ${i}`)).status, 201);
  const over = await save(cem, s.id, 'Kayıt 21');
  assert.deepEqual([over.status, over.body.code, over.body.limit], [409, 'resource-limit-reached', 'saved_searches']);
  await asOwner('DELETE FROM radar.radar_search WHERE id = $1', [s.id]);
  assert.equal((await saved(cem)).length, 20);
});

test('menzil alanı (RAD-10): yalnız aramanın sahibine; başkası, misafir, anonim arama, süresi geçen ve olmayan arama aynı 404', async () => {
  const [owner, other] = [await newActor('menzil'), await newActor('menzil-baska')];
  const s = await search(owner);
  const reach = (actor: Actor | null, id: string) => call<Schemas['RadarReach'] & Problem>('GET', `/v1/radar/searches/${id}/reach`, actor);
  const r = await reach(owner, s.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/RadarReach', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  // Rotalama bu testte kapalı: alan dairedir ve öyle söylenir.
  assert.deepEqual([r.body.minutes, r.body.routingStatus, r.body.area.type], [120, 'approximate', 'MultiPolygon']);
  assert.ok(r.body.attribution.includes('OpenStreetMap'));

  const anonymous = await search(null);
  for (const [who, id] of [[other, s.id], [null, s.id], [null, anonymous.id], [owner, anonymous.id], [owner, uuidv7()], [owner, 'x']] as const) {
    const denied = await reach(who, id);
    assert.deepEqual([denied.status, denied.body.code], [404, 'not-found']);
  }
  await asOwner("UPDATE radar.radar_search SET created_at = now() - interval '31 days', expires_at = now() - interval '1 day' WHERE id = $1", [s.id]);
  assert.equal((await reach(owner, s.id)).status, 404);
  assert.equal((await call('GET', `/v1/radar/searches/${s.id}/reach?minutes=240`, owner)).status, 422);
});
