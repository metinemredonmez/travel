// Plan ayrıntısı uçtan uca (PLC-05 AC1–AC2; PLC-02 AC2, PLC-03 AC2, OUT-02; AZ-01, AZ-02, AZ-04, API-02).
// Gerçek PostgreSQL + Valkey, sentetik katalog; rotalama ve hava kapalı (dışarıya istek yok).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { DISCLAIMER } from '../src/modules/catalog/index.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Plan = Schemas['PlanSuggestion'];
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
    [`plan.${label}.${run}@example.test`],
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

const detail = (actor: Actor | null, searchId: string, planId: string) =>
  call<Plan>('GET', `/v1/radar/searches/${searchId}/plans/${planId}`, actor);

const anchorOf = (p: Plan) => p.accommodation?.place.id ?? p.activities[0]?.place.id;
const planFor = (s: Search, placeId: string) => s.plans.find((p) => anchorOf(p) === placeId) as Plan;
const codes = (p: Plan) => p.warnings.map((w) => w.code);
const withoutLinks = (p: Plan) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'outboundLinks'));
const problem = (b: object) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'requestId' && k !== 'instance'));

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

interface StoredBody {
  cost: { components: { kind: string; observedAt: string | null }[] };
}

/** Saklanan planın gövdesini değiştirir (zamanın geçmesini taklit eder). */
async function rewritePlan(planId: string, change: (body: StoredBody) => void): Promise<void> {
  const [row] = await asOwner<{ plan: StoredBody }>('SELECT plan FROM radar.plan_suggestion WHERE id = $1', [planId]);
  if (!row) throw new Error('plan yok');
  change(row.plan);
  await asOwner('UPDATE radar.plan_suggestion SET plan = $2::jsonb WHERE id = $1', [planId, JSON.stringify(row.plan)]);
}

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

test('ayrıntı: aramadaki planla aynı içerik, güncel beyan, bileşene bağlı ve ayrıntı yüzeyli bağlantılar', async () => {
  const s = await search(null);
  const card = planFor(s, S.placeBungalow);
  const r = await detail(null, s.id, card.id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/PlanSuggestion', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const plan = r.body;

  // AC1: zaman çizelgesi, yol süresi, günlük hava ve bileşen maliyetleri aramadaki planla aynı.
  assert.deepEqual(withoutLinks(plan), withoutLinks(card));
  assert.ok(plan.timeline.some((e) => e.kind === 'arrival') && plan.timeline.some((e) => e.kind === 'departure'));
  assert.ok(plan.cost.components.some((c) => c.kind === 'accommodation') && plan.cost.components.some((c) => c.kind === 'activity'));
  // AC2: sabit beyan.
  assert.equal(plan.disclaimer, DISCLAIMER);
  assert.match(plan.disclaimer, /rezervasyon ya da ödeme almaz/);

  // Bağlantılar aynı kayıtlar ve aynı sıra; her biri plandaki bir bileşenin tesisine bağlı. Token yüzeyi farklı.
  const shape = (p: Plan) => p.outboundLinks.map((l) => [l.id, l.kind, l.label, l.placeId, l.disclosure]);
  assert.deepEqual(shape(plan), shape(card));
  const components = new Set([plan.accommodation?.place.id, ...plan.activities.map((a) => a.place.id)]);
  assert.ok(plan.outboundLinks.length > 0 && plan.outboundLinks.every((l) => components.has(l.placeId)));
  assert.deepEqual(
    plan.outboundLinks.filter((l) => l.placeId === S.placeBungalow).slice(0, 3).map((l) => l.label),
    ['WhatsApp', 'Web sitesi', 'Instagram'],
  );
  assert.ok(plan.outboundLinks.some((l) => l.placeId === S.placeAtv), 'aktivitenin bağlantısı');
  assert.notDeepEqual(
    plan.outboundLinks.map((l) => l.redirectUrl),
    card.outboundLinks.map((l) => l.redirectUrl),
  );

  // PLC-03 AC2 ve OUT-02: hazır mesaj sorgudaki bilgiyle; tıklama `plan_detail` yüzeyiyle kaydedilir.
  const wa = plan.outboundLinks[0] as Schemas['OutboundLinkPublic'];
  const res = await fetch(`${base}${wa.redirectUrl}`, { headers: { origin: ORIGIN }, redirect: 'manual' });
  assert.equal(res.status, 302);
  const text = new URL(res.headers.get('location') ?? '').searchParams.get('text') ?? '';
  assert.match(text, /\(1 gece\)/);
  assert.match(text, /Kişi sayısı: 2/);
  const [click] = await asOwner<{ surface: string }>(
    'SELECT surface FROM outbound.outbound_click WHERE link_id = $1 ORDER BY clicked_at DESC LIMIT 1',
    [wa.id],
  );
  assert.equal(click?.surface, 'plan_detail');

  // Bilinmeyen sorgu parametresi reddedilir (INP-01).
  const extra = await call<Record<string, unknown>>('GET', `/v1/radar/searches/${s.id}/plans/${card.id}?fields=all`, null);
  assert.equal(extra.status, 422);
  assert.deepEqual(
    (extra.body.errors as { pointer: string }[]).map((e) => e.pointer),
    ['#/query/fields'],
  );
});

test('yetki: başka aramanın planı, olmayan plan, biçimsiz kimlik, başkasının araması ve süresi geçmiş arama aynı 404', async () => {
  const s1 = await search(null);
  const s2 = await search(null);
  const p1 = s1.plans[0] as Plan;
  const p2 = s2.plans[0] as Plan;
  assert.equal((await detail(null, s1.id, p1.id)).status, 200);

  const missing = await detail(null, s1.id, uuidv7());
  assert.equal(missing.status, 404);
  const expected = problem(missing.body);
  const same404 = async (r: Promise<Res<Plan>>, why: string) => {
    const x = await r;
    assert.equal(x.status, 404, why);
    assert.deepEqual(problem(x.body), expected, why);
  };
  // AZ-04: başka aramanın planı bu aramanın altından açılmaz.
  await same404(detail(null, s1.id, p2.id), 'başka aramanın planı');
  await same404(detail(null, s1.id, 'abc'), 'biçimsiz plan kimliği');
  await same404(detail(null, 'abc', p1.id), 'biçimsiz arama kimliği');
  await same404(detail(null, uuidv7(), p1.id), 'olmayan arama');

  // AZ-02: kullanıcı araması yalnız sahibine açılır; başka kullanıcı ve anonim aynı 404'ü alır.
  const owner = await newActor('owner');
  const other = await newActor('other');
  const mine = await search(owner);
  const minePlan = mine.plans[0] as Plan;
  assert.equal((await detail(owner, mine.id, minePlan.id)).status, 200);
  await same404(detail(other, mine.id, minePlan.id), 'başka kullanıcı');
  await same404(detail(null, mine.id, minePlan.id), 'anonim');

  // 30 günü geçen arama okunmaz.
  await asOwner(
    `UPDATE radar.radar_search SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days' WHERE id = $1`,
    [s2.id],
  );
  try {
    await same404(detail(null, s2.id, p2.id), 'süresi geçmiş');
  } finally {
    // Saklama testi (radar.int) yalnız kendi süresi geçmiş kayıtlarını bekler.
    await asOwner('DELETE FROM radar.radar_search WHERE id = $1', [s2.id]);
  }
});

test('fiyat okuma anında yaşlanır: 90 günü geçen gözlemin tutarı gizlenir, toplam kalkar; arama okuması aynı', async () => {
  const s = await search(null);
  const card = planFor(s, S.placeBungalow);
  const stay = card.cost.components.find((c) => c.kind === 'accommodation');
  assert.equal(stay?.freshness, 'stale', 'fikstürde 50 günlük gözlem');
  assert.ok(codes(card).includes('price_stale'));

  // Kayıttaki gözlem 70 gün önceye çekilince uyarı güncel gün sayısını yazar.
  await rewritePlan(card.id, (b) => {
    for (const c of b.cost.components) if (c.kind === 'accommodation') c.observedAt = new Date(Date.now() - 70 * DAY - 3_600_000).toISOString();
  });
  const seventy = (await detail(null, s.id, card.id)).body;
  assert.match(seventy.warnings.find((w) => w.code === 'price_stale')?.message ?? '', /^Fiyat 70 gün önce doğrulandı/);
  assert.deepEqual(seventy.cost.total, card.cost.total);

  await rewritePlan(card.id, (b) => {
    for (const c of b.cost.components) if (c.kind === 'accommodation') c.observedAt = new Date(Date.now() - 100 * DAY).toISOString();
  });
  const r = await detail(null, s.id, card.id);
  assert.equal(r.status, 200);
  assert.deepEqual(validate('#/components/schemas/PlanSuggestion', r.body), []);
  const hidden = r.body.cost.components.find((c) => c.kind === 'accommodation');
  assert.equal(hidden?.range, null);
  assert.equal(hidden?.freshness, 'hidden');
  assert.equal(r.body.cost.total, null);
  assert.equal(r.body.cost.perPerson, null);
  assert.ok(r.body.accommodation?.unitOptions.cheapest.every((u) => u.range === undefined));
  assert.ok(codes(r.body).includes('price_hidden') && !codes(r.body).includes('price_stale'));
  assert.equal(r.body.warnings.find((w) => w.code === 'price_hidden')?.message, 'Fiyatı tesisten sorun.');

  // Arama okuması da aynı kuralı uygular: liste ile ayrıntı çelişmez.
  const listed = await call<Search>('GET', `/v1/radar/searches/${s.id}`, null);
  assert.equal(listed.status, 200);
  assert.deepEqual(validate('#/components/schemas/RadarSearch', listed.body), []);
  const again = listed.body.plans.find((p) => p.id === card.id) as Plan;
  assert.deepEqual(withoutLinks(again), withoutLinks(r.body));
});

test('yayından kalkan tesis: uyarı eklenir, tesisin bağlantısı gösterilmez', async () => {
  const s = await search(null);
  const card = planFor(s, S.placeBungalow);
  try {
    await asOwner(
      "UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'report' WHERE id = $1",
      [S.placeBungalow],
    );
    const r = await detail(null, s.id, card.id);
    assert.equal(r.status, 200);
    assert.deepEqual(validate('#/components/schemas/PlanSuggestion', r.body), []);
    assert.ok(codes(r.body).includes('place_no_longer_listed'));
    assert.ok(!r.body.outboundLinks.some((l) => l.placeId === S.placeBungalow), JSON.stringify(r.body.outboundLinks));
    // Kart bağlantısı da artık yönlendirmez (yayın denetimi /r ucunda).
    const old = card.outboundLinks.find((l) => l.placeId === S.placeBungalow) as Schemas['OutboundLinkPublic'];
    const res = await fetch(`${base}${old.redirectUrl}`, { headers: { origin: ORIGIN }, redirect: 'manual' });
    assert.equal(res.status, 404);
  } finally {
    await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  }
});
