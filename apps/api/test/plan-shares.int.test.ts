// Plan paylaşım linki uçtan uca (PLC-06 AC1; createPlanShare, getSharedPlan; AZ-01, AZ-02, AZ-04, API-02, TOK, RES-01).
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
import { RadarRetentionHandler } from '../src/modules/radar/retention.handler.js';
import { hashShareToken } from '../src/modules/radar/share-token.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { sameForEveryone } from './support/cache-ab.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Plan = Schemas['PlanSuggestion'];
type Search = Schemas['RadarSearch'];
type Share = Schemas['PlanShare'];
type Shared = Schemas['SharedPlan'];

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const DAY = 86_400_000;
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

interface Actor {
  userId: string;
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
    [`share.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call<T>(method: string, path: string, actor: Actor | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (actor) {
    headers.cookie = actor.cookie;
    if (method !== 'GET') headers[CSRF_HEADER] = actor.csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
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

async function search(actor: Actor | null, body: unknown = overnight()): Promise<Search> {
  const r = await call<Search>('POST', '/v1/radar/searches', actor, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

const anchorOf = (p: Plan) => p.accommodation?.place.id ?? p.activities[0]?.place.id;
const planFor = (s: Search, placeId: string) => s.plans.find((p) => anchorOf(p) === placeId) as Plan;
const share = (actor: Actor | null, searchId: string, planId: string, key?: string) =>
  call<Share>('POST', `/v1/radar/searches/${searchId}/plans/${planId}/shares`, actor, undefined, key ? { 'idempotency-key': key } : {});
const shared = (token: string) => call<Shared>('GET', `/v1/share/plans/${token}`, null);
const tokenOf = (s: Share) => s.shareId;
const problem = (b: object) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'requestId' && k !== 'instance'));
const sharesOf = async (planId: string) =>
  (await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM radar.plan_share WHERE plan_id = $1', [planId]))[0]?.n ?? 0;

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
      write: [{ limit: 200, windowSeconds: 60 }],
      edge: [{ limit: 500, windowSeconds: 60 }],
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

test('paylaşım: salt okunur kopya, arayana bağlı alan yok, kimliksiz okuma, paylaşım yüzeyli bağlantılar', async () => {
  const ayse = await newActor('ayse');
  const s = await search(ayse);
  const card = planFor(s, S.placeBungalow);
  assert.ok(card.warnings.some((w) => w.code === 'drive_time_approximate'), 'rotalama kapalı: yol süresi yaklaşık');

  const created = await share(ayse, s.id, card.id);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.deepEqual(validate('#/components/schemas/PlanShare', created.body), []);
  assert.equal(created.headers.get('cache-control'), 'private, no-store');
  const token = tokenOf(created.body);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(created.body.url, `${process.env.APP_PUBLIC_ORIGIN}/p/${token}`);
  const ttl = Date.parse(created.body.expiresAt) - Date.now();
  assert.ok(ttl > 29.9 * DAY && ttl <= 30 * DAY, String(ttl));
  // Kayıtta token yok, yalnız hash; arama ve kullanıcı kimliği yok.
  const [row] = await asOwner<{ token_hash: Buffer; plan: Record<string, unknown> }>(
    'SELECT token_hash, plan FROM radar.plan_share WHERE plan_id = $1',
    [card.id],
  );
  assert.deepEqual(row?.token_hash, hashShareToken(token));
  assert.equal(JSON.stringify(row?.plan).includes(ayse.userId), false);
  assert.equal(JSON.stringify(row?.plan).includes(s.id), false);

  // Kimliksiz okuma; şema `additionalProperties: false` (arayana bağlı alan sızarsa düşer).
  const r = await shared(token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/SharedPlan', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'public, max-age=60');
  // AZ-03 (Codex 3): gerçek token'la başarılı ve saklanabilir yanıt; A, B ve anonim için aynı, çerezsiz.
  const bora = await newActor('cache-b');
  assert.deepEqual(await sameForEveryone(`${base}/v1/share/plans/${token}`, { a: ayse.cookie, b: bora.cookie }), { status: 200, shareable: true });
  assert.equal(r.body.shareId, token);
  assert.equal(r.body.expiresAt, created.body.expiresAt);
  const plan = r.body.plan;
  for (const key of ['id', 'rank', 'score', 'scoreBreakdown', 'reasons', 'travel', 'memberFit']) assert.equal(key in plan, false, key);
  const text = JSON.stringify(r.body);
  assert.equal(text.includes(s.id), false, 'arama kimliği yok');
  assert.equal(text.includes(card.id), false, 'plan kimliği yok');
  if (s.query.origin) {
    assert.equal(text.includes(s.query.origin.cellId), false, 'çıkış hücresi yok');
    if (s.query.origin.districtName) assert.equal(text.includes(s.query.origin.districtName), false, 'çıkış ilçesi yok');
  }
  // Varış ve dönüş saatsiz (yol süresinden türer); diğer öğeler ve gün aynı.
  assert.equal(plan.timeline.length, card.timeline.length);
  plan.timeline.forEach((e, i) => {
    const original = card.timeline[i] as Schemas['TimelineEntry'];
    if (e.kind === 'arrival' || e.kind === 'departure') {
      assert.equal('time' in e, false, e.kind);
      assert.deepEqual({ ...e, time: original.time }, original);
    } else {
      assert.deepEqual(e, original);
    }
  });
  // Yol, bütçe ve grup menzili uyarıları düşer; diğerleri kalır.
  assert.deepEqual(
    plan.warnings.map((w) => w.code),
    card.warnings.map((w) => w.code).filter((c) => !['drive_time_approximate', 'over_budget', 'out_of_range_for_members'].includes(c)),
  );
  assert.deepEqual(plan.accommodation, card.accommodation);
  assert.deepEqual(plan.activities, card.activities);
  assert.deepEqual(plan.food, card.food);
  assert.deepEqual(plan.weather, card.weather);
  assert.deepEqual(plan.cost, card.cost);
  assert.deepEqual(plan.region, card.region);
  assert.equal(plan.disclaimer, DISCLAIMER);

  // Bağlantılar aynı kayıtlar; tıklama `share_page` yüzeyiyle, hazır mesaj tarih/gece/kişi bilgisiyle (PLC-03 AC2).
  const shape = (links: Schemas['OutboundLinkPublic'][]) => links.map((l) => [l.id, l.kind, l.placeId]);
  assert.deepEqual(shape(plan.outboundLinks), shape(card.outboundLinks));
  const wa = plan.outboundLinks[0] as Schemas['OutboundLinkPublic'];
  assert.equal(wa.label, 'WhatsApp');
  const res = await fetch(`${base}${wa.redirectUrl}`, { headers: { origin: ORIGIN }, redirect: 'manual' });
  assert.equal(res.status, 302);
  const message = new URL(res.headers.get('location') ?? '').searchParams.get('text') ?? '';
  assert.match(message, /\(1 gece\)/);
  assert.match(message, /Kişi sayısı: 2/);
  const [click] = await asOwner<{ surface: string }>(
    'SELECT surface FROM outbound.outbound_click WHERE link_id = $1 ORDER BY clicked_at DESC LIMIT 1',
    [wa.id],
  );
  assert.equal(click?.surface, 'share_page');

  // Oturumlu okuma da aynı yanıtı alır (kimlik yok sayılır).
  const withSession = await call<Shared>('GET', `/v1/share/plans/${token}`, ayse);
  assert.deepEqual(
    { ...withSession.body, plan: { ...withSession.body.plan, outboundLinks: shape(withSession.body.plan.outboundLinks) } },
    { ...r.body, plan: { ...r.body.plan, outboundLinks: shape(r.body.plan.outboundLinks) } },
  );

  // Arama silinse de paylaşım süresince okunur (FK yok).
  await asOwner('DELETE FROM radar.radar_search WHERE id = $1', [s.id]);
  assert.equal((await shared(token)).status, 200);

  // Bilinmeyen query parametresi reddedilir (INP-01).
  assert.equal((await call('GET', `/v1/share/plans/${token}?x=1`, null)).status, 422);
});

test('yetki: anonim 401; kullanıcı araması yalnız sahibine; başka aramanın planı ve biçimsiz kimlik 404', async () => {
  const ali = await newActor('ali');
  const veli = await newActor('veli');
  const own = await search(ali);
  const anon = await search(null);
  const ownPlan = planFor(own, S.placeBungalow);
  const anonPlan = planFor(anon, S.placeBungalow);

  const unauth = await share(null, anon.id, anonPlan.id);
  assert.equal(unauth.status, 401, JSON.stringify(unauth.body));
  assert.equal(await sharesOf(anonPlan.id), 0);

  // Anonim arama her oturuma açık (arama kimliği gibi); kullanıcı araması yalnız sahibine (AZ-02).
  assert.equal((await share(veli, anon.id, anonPlan.id)).status, 201);
  const stranger = await share(veli, own.id, ownPlan.id);
  assert.equal(stranger.status, 404);
  assert.equal(await sharesOf(ownPlan.id), 0);
  assert.equal((await share(ali, own.id, ownPlan.id)).status, 201);

  // Başka aramanın planı bu aramanın altından paylaşılamaz (AZ-04); biçimsiz ve bilinmeyen kimlik aynı 404.
  const cross = await share(ali, own.id, anonPlan.id);
  assert.equal(cross.status, 404);
  const malformed = await share(ali, 'abc', ownPlan.id);
  assert.equal(malformed.status, 404);
  assert.deepEqual(problem(cross.body), problem(malformed.body));

  // Süresi geçen arama paylaşılamaz.
  await asOwner(
    `UPDATE radar.radar_search SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days' WHERE id = $1`,
    [own.id],
  );
  assert.equal((await share(ali, own.id, ownPlan.id)).status, 404);
  // Süresi geçmiş kayıt bırakılmaz (radar saklama testi temiz başlangıç bekler).
  await asOwner('DELETE FROM radar.radar_search WHERE id = $1', [own.id]);
});

test('Idempotency-Key: aynı yanıt, tek kayıt, şifreli saklama; plan başına 10 sınırı; süresi geçen ve bilinmeyen aynı 404', async () => {
  const can = await newActor('can');
  const s = await search(can);
  const card = planFor(s, S.placeBungalow);
  const key = `share-idem-${run}`;
  const first = await share(can, s.id, card.id, key);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const replay = await share(can, s.id, card.id, key);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(replay.body, first.body);
  assert.equal(await sharesOf(card.id), 1);
  const [idem] = await asOwner<{ response_body: unknown; response_body_ciphertext: Buffer | null }>(
    `SELECT response_body, response_body_ciphertext FROM platform.idempotency_key
      WHERE actor_kind = 'user' AND actor_id = $1 AND key = $2`,
    [can.userId, key],
  );
  assert.equal(idem?.response_body, null);
  assert.ok(idem?.response_body_ciphertext && idem.response_body_ciphertext.length > 64);
  assert.equal(idem.response_body_ciphertext.includes(Buffer.from(first.body.shareId)), false, 'düz token saklanmaz');

  // RES-01: plan başına en çok 10 geçerli paylaşım.
  for (let i = 1; i < 10; i++) assert.equal((await share(can, s.id, card.id)).status, 201);
  const over = await share(can, s.id, card.id);
  assert.equal(over.status, 409, JSON.stringify(over.body));
  assert.equal((over.body as unknown as { code: string }).code, 'resource-limit-reached');
  assert.equal((over.body as unknown as { limit: string }).limit, 'plan_shares');
  assert.equal(await sharesOf(card.id), 10);

  // Son dakika (denetim D-06): önbellek süresi kalan ömrü aşmaz ve süre dolunca yeniden sormak zorundadır.
  const token = first.body.shareId;
  await asOwner(
    `UPDATE radar.plan_share SET created_at = created_at - (interval '30 days' - interval '30 seconds'),
            expires_at = expires_at - (interval '30 days' - interval '30 seconds')
      WHERE token_hash = $1`,
    [hashShareToken(token)],
  );
  const closing = await shared(token);
  assert.equal(closing.status, 200, JSON.stringify(closing.body));
  assert.match(closing.headers.get('cache-control') ?? '', /^public, max-age=(2[0-9]|30), must-revalidate$/);

  // Süresi geçen paylaşım, bilinmeyen ve biçimsiz token aynı 404 (ayırt edilmez).
  await asOwner(
    `UPDATE radar.plan_share SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
      WHERE token_hash = $1`,
    [hashShareToken(token)],
  );
  const expired = await shared(token);
  assert.equal(expired.status, 404);
  const unknown = await shared('A'.repeat(43));
  const malformed = await shared('kisa');
  assert.equal(unknown.status, 404);
  assert.equal(malformed.status, 404);
  assert.deepEqual(problem(expired.body), problem(unknown.body));
  assert.deepEqual(problem(expired.body), problem(malformed.body));
  // Süresi geçen sayılmaz: yeni paylaşım üretilebilir.
  assert.equal((await share(can, s.id, card.id)).status, 201);
});

test('okuma anı: fiyat yaşı uygulanır; yayından kalkan tesiste uyarı, bağlantı yok ve yeni paylaşım 409', async () => {
  const deniz = await newActor('deniz');
  const s = await search(deniz);
  const card = planFor(s, S.placeBungalow);
  const created = await share(deniz, s.id, card.id);
  assert.equal(created.status, 201);
  const token = created.body.shareId;

  // Kopyadaki gözlem 50 gün önceye çekilir: okuma "güncel olmayabilir" der (PLC-02 AC2).
  const [row] = await asOwner<{ plan: { cost: { components: { kind: string; observedAt: string | null }[] } } }>(
    'SELECT plan FROM radar.plan_share WHERE token_hash = $1',
    [hashShareToken(token)],
  );
  if (!row) throw new Error('paylaşım yok');
  const old = new Date(Date.now() - 50 * DAY).toISOString();
  for (const c of row.plan.cost.components) if (c.kind === 'accommodation') c.observedAt = old;
  await asOwner('UPDATE radar.plan_share SET plan = $2::jsonb WHERE token_hash = $1', [hashShareToken(token), JSON.stringify(row.plan)]);
  const aged = await shared(token);
  assert.equal(aged.status, 200);
  assert.deepEqual(validate('#/components/schemas/SharedPlan', aged.body), []);
  assert.equal(aged.body.plan.cost.components.find((c) => c.kind === 'accommodation')?.freshness, 'stale');
  assert.ok(aged.body.plan.warnings.some((w) => w.code === 'price_stale'));

  try {
    await asOwner(
      "UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'report' WHERE id = $1",
      [S.placeBungalow],
    );
    const r = await shared(token);
    assert.equal(r.status, 200);
    assert.deepEqual(validate('#/components/schemas/SharedPlan', r.body), []);
    assert.ok(r.body.plan.warnings.some((w) => w.code === 'place_no_longer_listed'));
    assert.ok(!r.body.plan.outboundLinks.some((l) => l.placeId === S.placeBungalow), JSON.stringify(r.body.plan.outboundLinks));
    const again = await share(deniz, s.id, card.id);
    assert.equal(again.status, 409, JSON.stringify(again.body));
    assert.equal((again.body as unknown as { code: string }).code, 'invalid-state');
  } finally {
    await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  }
});

test('saklama (41 §15): worker işi süresi geçen paylaşımları gruplar hâlinde siler; geçerli olanlar kalır', async () => {
  const elif = await newActor('elif');
  const s = await search(elif);
  const card = planFor(s, S.placeBungalow);
  const tokens: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await share(elif, s.id, card.id);
    assert.equal(r.status, 201);
    tokens.push(r.body.shareId);
  }
  const [keep, ...expired] = tokens as [string, ...string[]];
  await asOwner(
    `UPDATE radar.plan_share SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
      WHERE token_hash = ANY($1::bytea[])`,
    [expired.map(hashShareToken)],
  );
  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  try {
    const handler = new RadarRetentionHandler(db, { register: () => undefined } as unknown as JobRegistry);
    assert.ok((await handler.runShares(2, 10)) >= expired.length);
    assert.equal(await handler.runShares(2, 10), 0);
  } finally {
    await pool.end();
  }
  const left = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM radar.plan_share WHERE plan_id = $1', [card.id]);
  assert.deepEqual(left, [{ n: 1 }]);
  assert.equal((await shared(keep)).status, 200);
});
