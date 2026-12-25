// Sağlayıcılar uçtan uca (ADM-18; A-23; 0077; 43-openapi-admin.yaml): panel anahtarı ve isteği yazar, worker sağlayıcının yerel
// taklidini çağırır, editör ürünü tesise bağlar, ziyaretçi sağlayıcının verdiği adrese gider. Rol sunucuda (AZ-05), anahtar hiçbir
// yanıtta ve kayıtta yok (KEY-01), adres istekten alınmaz (EXT-01), sürüm (BUS-02), hız sınırı (RES-01), denetim kaydı (LOG-01).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ProviderGateway } from '../src/modules/outbound/providers/gateway.js';
import { ProviderRequestHandler } from '../src/modules/outbound/providers/request.handler.js';
import { ProviderStore } from '../src/modules/outbound/providers/store.js';
import { ProviderSyncHandler } from '../src/modules/outbound/providers/sync.handler.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { placeCampaign } from '../src/platform/offer-providers.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, nextCode, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { stubBooking, ViatorStub } from './support/viator-stub.js';
import { testMonitor } from './support/integrations.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const KEY = `ornek-anahtar-${run}-WXYZ`;
const PARTNER = '01900000-0000-7000-8002-000000000002';
const { call, signIn, csrf } = adminHttp(() => base);
const ctx = { signal: new AbortController().signal };
const BASE = '/admin/v1/providers/viator';
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
let stub: ViatorStub;
let worker: ReturnType<typeof createDatabase>;
let requests: ProviderRequestHandler;
let sync: ProviderSyncHandler;
interface Who { account: Account; client: Client; id: string }
let editor: Who;
let verifier: Who;
let boss: Who;
let support: Who;

interface Provider {
  code: string; enabled: boolean; environment: string; partnerId: string | null; partnerStatus: string | null; dailyLimit: number; keepMinutes: number; comparison: string; aiUse: string; rightsNote: string | null;
  rightsReviewedAt: string | null; rightsReviewedByName: string | null; keySet: boolean; keyHint: string | null; version: number; lastOkAt: string | null; lastErrorCode: string | null; destinations: number;
  productsActive: number; productsInactive: number; calls24h: number; bookings30d: number;
}
interface Ask { id: string; status: string; errorCode: string | null; total: number | null; items: { code: string; url: string; price: number | null; linked: boolean }[] }
interface Product { id: string; linkId: string; linkVersion: number; productCode: string; placeId: string; label: string; url: string; linkState: string; status: string; fromPrice: number | null; currency: string | null; bookings: number; offerExpiresAt: string | null }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

async function person(label: string, role: string): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { account, client, id: me.id };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.ok(!JSON.stringify(r.body).includes(KEY), 'yanıtta anahtar');
  return r.body;
}
async function list<T extends object>(who: Who, path: string, schema: string): Promise<T[]> {
  const page = await ok<Page<T>>(who, 'GET', path, null);
  for (const item of page.items) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...item }), [], path);
  return page.items;
}
const no = (who: Who, method: string, path: string, body?: unknown): Promise<Res<Problem>> => call<Problem>(method, `/admin/v1/${path}`, who.client, body);
const provider = async (): Promise<Provider> => (await list<Provider>(boss, 'providers', 'OfferProvider'))[0] as Provider;
const patch = async (body: Record<string, unknown>): Promise<Provider> => ok<Provider>(boss, 'PATCH', 'providers/viator', 'OfferProvider', { version: (await provider()).version, ...body });
/** Panelin isteği, ardından worker'ın işi, ardından panelin okuduğu sonuç. */
async function asked(who: Who, body: Record<string, unknown>): Promise<Ask> {
  const r = await ok<Ask>(who, 'POST', 'providers/viator/requests', 'ProviderRequest', body, 202);
  if (r.status === 'queued') await requests.handle({ providerRequestId: r.id }, ctx);
  return ok<Ask>(who, 'GET', `provider-requests/${r.id}`, 'ProviderRequest');
}
async function publicLinks(): Promise<{ label: string; redirectUrl: string; partner: string | null }[]> {
  const res = await fetch(`${siteBase}/v1/places/${S.placeAtv}`);
  assert.equal(res.status, 200);
  return ((await res.json()) as { outboundLinks: { label: string; redirectUrl: string; partner: string | null }[] }).outboundLinks;
}
const clean = async (): Promise<void> => {
  await asOwner('DELETE FROM outbound.outbound_link WHERE partner_id = $1', [PARTNER]);
  for (const t of ['provider_request', 'provider_call', 'provider_booking', 'provider_destination']) await asOwner(`DELETE FROM outbound.${t}`);
  await asOwner(`UPDATE outbound.provider SET enabled = false, environment = 'production', partner_id = NULL, rights_note = NULL, rights_reviewed_at = NULL, rights_reviewed_by = NULL, secret_id = NULL,
    secret_ciphertext = NULL, secret_wrapped_dek = NULL, secret_key_version = NULL, secret_hint = NULL, daily_limit = 500, keep_minutes = 60, comparison = 'unknown', ai_use = 'unknown',
    blocked_until = NULL, last_ok_at = NULL, last_error_at = NULL, last_error_code = NULL, destinations_at = NULL, bookings_at = NULL`);
};

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await clean();
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-prv-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  stub = await new ViatorStub().listen();
  stub.key = KEY;
  const config = loadWorkerConfig();
  worker = createDatabase(config.databaseUrl, 'worker');
  const gateway = new ProviderGateway(worker.db, { integrationKeys: config.integrationKeys, offerProviderTestBaseUrl: stub.origin }, testMonitor());
  const store = new ProviderStore(worker.db, gateway);
  requests = new ProviderRequestHandler(worker.db, gateway, store, new JobRegistry());
  sync = new ProviderSyncHandler(worker.db, gateway, store, new JobRegistry());
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  editor = await person('ed', 'ops_editor');
  verifier = await person('ver', 'ops_verifier');
  boss = await person('yon', 'admin');
  support = await person('des', 'support');
  await asOwner(`INSERT INTO outbound.affiliate_partner (id, code, name, disclosure_text, tracking_query, status, terms_reviewed_at) VALUES ($1, 'viator_uctan', 'Viator (uçtan)', 'Partner: Viator', 'pid=P1', 'active', now()) ON CONFLICT DO NOTHING`, [PARTNER]);
});
after(async () => {
  await app?.close();
  await site?.close();
  await stub.close();
  await worker.db.destroy();
  await clean();
  await asOwner('DELETE FROM outbound.affiliate_partner WHERE id = $1', [PARTNER]);
  await asOwner(`DELETE FROM outbound.allowed_domain WHERE domain = 'viator.com'`);
});

test('roller: girişsiz 401, destek hiçbirini okuyamaz, ayarı yalnız admin değiştirir, ürünü yalnız editör ve doğrulayıcı bağlar (AZ-05)', async () => {
  assert.equal((await call<Problem>('GET', '/admin/v1/providers', browser())).status, 401);
  for (const path of ['providers', 'providers/viator/destinations', 'provider-products', 'provider-calls', 'provider-bookings', `provider-requests/${PARTNER}`]) problem(await no(support, 'GET', path), 403, 'forbidden');
  problem(await no(support, 'POST', 'providers/viator/requests', { kind: 'connect' }), 403, 'forbidden');
  for (const who of [editor, verifier]) problem(await no(who, 'PATCH', 'providers/viator', { version: 1, enabled: false }), 403, 'forbidden');
  problem(await no(boss, 'POST', 'provider-products', { requestId: PARTNER, code: 'A1', label: 'Olmaz' }), 403, 'forbidden');
  problem(await no(boss, 'PATCH', 'providers/viator', { version: 1, enabled: false }), 401, 'reauth-required');
  problem(await no(editor, 'GET', 'providers/baska/destinations'), 404, 'not-found');
  problem(await no(editor, 'POST', 'providers/baska/requests', { kind: 'price', productId: PARTNER }), 404, 'not-found');
  assert.equal((await call<Problem>('POST', `${BASE}/requests`, { jar: editor.client.jar }, { kind: 'connect' })).status, 403, 'CSRF belirteci yok');
});

test('ayar: anahtar, partner ve şart olmadan açılmaz; anahtar yanıtta, denetimde ve olayda yok; sürüm çakışması 409; anahtarı silmek kapatır', async () => {
  const re = await call<Problem>('POST', '/admin/v1/auth/password/reauth', boss.client, { password: PASSWORD, code: await nextCode(boss.account) });
  assert.ok(re.status < 300, JSON.stringify(re.body));
  const since = (await asOwner<{ now: Date }>('SELECT clock_timestamp() AS now'))[0]?.now as Date;
  const { version } = await provider();
  problem(await no(boss, 'PATCH', 'providers/viator', { version, enabled: true }), 422, 'validation-failed', '/apiKey');
  problem(await no(boss, 'PATCH', 'providers/viator', { version, enabled: true, apiKey: KEY }), 422, 'validation-failed', '/partnerId');
  problem(await no(boss, 'PATCH', 'providers/viator', { version, enabled: true, apiKey: KEY, partnerId: PARTNER }), 422, 'validation-failed', '/rightsReviewed');
  for (const apiKey of ['qzx9', 'bosluk iceren anahtar', 'a'.repeat(201)]) {
    const bad = await no(boss, 'PATCH', 'providers/viator', { version, apiKey });
    problem(bad, 422, 'validation-failed', '/apiKey');
    assert.ok(!JSON.stringify(bad.body).includes(apiKey), 'hata gövdesi değeri taşımaz');
  }
  const saved = await ok<Provider>(boss, 'PATCH', 'providers/viator', 'OfferProvider', { version, enabled: true, apiKey: KEY, partnerId: PARTNER, rightsReviewed: true, comparison: 'allowed', aiUse: 'forbidden', rightsNote: '  Şartlar okundu.  ' });
  assert.deepEqual([saved.enabled, saved.keySet, saved.keyHint, saved.comparison, saved.aiUse, saved.rightsNote, saved.version], [true, true, 'WXYZ', 'allowed', 'forbidden', 'Şartlar okundu.', version + 1]);
  assert.ok(saved.rightsReviewedAt !== null && saved.rightsReviewedByName !== null);
  problem(await no(boss, 'PATCH', 'providers/viator', { version, dailyLimit: 100 }), 409, 'version-conflict');
  assert.deepEqual([(await patch({ dailyLimit: 100, rightsNote: null })).dailyLimit, (await provider()).rightsNote], [100, null]);
  await sleep(150);
  const rows = await asOwner<{ row: string }>(
    `SELECT row_to_json(a)::text AS row FROM platform.audit_log a WHERE action = 'outbound.provider.update' AND occurred_at >= $1
      UNION ALL SELECT row_to_json(e)::text FROM platform.security_event e WHERE event_type = 'admin.provider.changed' AND occurred_at >= $1
      UNION ALL SELECT encode(secret_ciphertext, 'escape') FROM outbound.provider`, [since]);
  assert.ok(rows.length >= 5);
  for (const r of rows) assert.ok(!r.row.includes(KEY));
  // Anahtarı silmek sağlayıcıyı kapatır; kapalıyken istek yazılmaz.
  const gone = await patch({ apiKey: null });
  assert.deepEqual([gone.enabled, gone.keySet, gone.keyHint], [false, false, null]);
  problem(await no(boss, 'POST', 'providers/viator/requests', { kind: 'connect' }), 409, 'invalid-state');
  assert.equal(stub.calls.length, 0, 'panel sağlayıcıya hiç bağlanmaz');
  await patch({ apiKey: KEY, enabled: true });
});

test('bağlantı denemesi → arama → tesise bağlama → sitede sağlayıcının tam adresi; alan adı onaysızsa bağlanamaz; aynı ürün iki kez bağlanamaz', async () => {
  problem(await no(editor, 'POST', 'providers/viator/requests', { kind: 'connect' }), 403, 'forbidden');
  problem(await no(editor, 'POST', 'providers/viator/requests', { kind: 'search', placeId: S.placeAtv, destination: '30000' }), 422, 'validation-failed', '/destination');
  const connected = await asked(boss, { kind: 'connect' });
  assert.deepEqual([connected.status, connected.total], ['done', 4]);
  const places = await list<{ ref: string; root: boolean; parentRef: string | null }>(editor, 'providers/viator/destinations', 'ProviderDestination');
  assert.deepEqual(places.map((d) => [d.ref, d.root]), [['30000', true], ['30002', false], ['30003', false], ['30001', false]]);

  for (const [body, pointer] of [[{ kind: 'search', placeId: S.placeAtv }, '/destination'], [{ kind: 'price' }, '/productId'], [{ kind: 'connect', term: 'bike' }, '/term'], [{ kind: 'search', placeId: PARTNER, destination: '30000' }, '/placeId']] as const) {
    problem(await no(boss, 'POST', 'providers/viator/requests', body), 422, 'validation-failed', pointer);
  }
  const search = { kind: 'search', placeId: S.placeAtv, destination: '30000', term: ' bike ' };
  const found = await asked(editor, search);
  assert.deepEqual(found.items.map((i) => [i.code, i.price, i.linked]), [['5010P1', 1450, false]]);
  const calls = stub.calls.length;
  assert.equal((await asked(verifier, search)).id, found.id, 'süresi dolmamış aynı arama yeniden sorulmaz');
  assert.equal(stub.calls.length, calls);

  const body = { requestId: found.id, code: '5010P1', label: 'Göl çevresi bisiklet turu' };
  // Alan adı onayı olmadan bağlanamaz (EXT-01).
  const blocked = await no(editor, 'POST', 'provider-products', body);
  problem(blocked, 409, 'invalid-state');
  assert.match(blocked.body.detail ?? '', /alan adı/);
  await asOwner(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id) VALUES ('viator.com', 'affiliate', $1, $2) ON CONFLICT (domain) DO NOTHING`, [S.adminSubmitter, S.adminVerifier]);
  await asOwner(`INSERT INTO outbound.partner_domain (partner_id, domain) VALUES ($1, 'viator.com') ON CONFLICT DO NOTHING`, [PARTNER]);
  problem(await no(editor, 'POST', 'provider-products', { ...body, code: 'YOK1' }), 422, 'validation-failed', '/code');
  problem(await no(editor, 'POST', 'provider-products', { ...body, experienceId: PARTNER }), 422, 'validation-failed', '/experienceId');
  assert.ok([400, 422].includes((await no(editor, 'POST', 'provider-products', { ...body, url: 'https://kotu.test/' })).status), 'adres istekten alınmaz');
  const linked = await ok<Product>(editor, 'POST', 'provider-products', 'ProviderProduct', body, 201);
  assert.deepEqual([linked.label, linked.placeId, linked.linkState, linked.status, linked.fromPrice, linked.currency], ['Göl çevresi bisiklet turu', S.placeAtv, 'live', 'active', 1450, 'TRY']);
  problem(await no(verifier, 'POST', 'provider-products', body), 409, 'invalid-state');
  assert.deepEqual((await ok<Ask>(editor, 'GET', `provider-requests/${found.id}`, 'ProviderRequest')).items.map((i) => i.linked), [true]);
  // Ziyaretçi sağlayıcının verdiği adrese aynen gider: partnerin takip parametresi eklenmez.
  const pub = (await publicLinks()).find((l) => l.label === 'Göl çevresi bisiklet turu');
  assert.equal(pub?.partner, 'Viator (uçtan)');
  const go = await fetch(`${siteBase}${pub?.redirectUrl ?? ''}`, { redirect: 'manual' });
  assert.equal(go.status, 302);
  assert.equal(go.headers.get('location'), found.items[0]?.url);
  assert.ok(found.items[0]?.url.includes(placeCampaign(S.placeAtv)));
  // Dış bağlantılar listesinde de görünür; adresi oradan değiştirilemez.
  const links = await list<{ id: string; providerProductId: string | null; version: number }>(editor, `outbound-links?placeId=${S.placeAtv}&partnerId=${PARTNER}`, 'AdminOutboundLink');
  assert.deepEqual(links.map((l) => [l.id, l.providerProductId]), [[linked.linkId, linked.id]]);
  problem(await no(editor, 'PATCH', `outbound-links/${linked.linkId}`, { version: links[0]?.version, url: 'https://www.viator.com/baska' }), 409, 'invalid-state');
  const audit = await asOwner<{ actor_id: string; after: Record<string, unknown> }>(`SELECT actor_id, after FROM platform.audit_log WHERE action = 'outbound.provider.link' AND object_id = $1`, [linked.id]);
  assert.deepEqual(audit.map((a) => [a.actor_id, a.after.productCode]), [[editor.id, '5010P1']]);
});

test('fiyat, satıştan kalkma ve satış bildirimi panelde görünür; süresi dolan fiyat dönmez; deneme ortamında fiyat ve bağlama yok', async () => {
  const one = async (query = ''): Promise<Product> => (await list<Product>(editor, `provider-products?limit=10${query}`, 'ProviderProduct'))[0] as Product;
  const id = (await one()).id;
  assert.equal((await asked(verifier, { kind: 'price', productId: id })).status, 'done');
  assert.deepEqual([(await one()).fromPrice, (await one()).currency], [31.4, 'EUR']);
  await asOwner(`UPDATE outbound.provider_product SET offer_at = now() - interval '61 minutes', offer_expires_at = now() - interval '1 minute'`);
  assert.deepEqual([(await one()).fromPrice, (await one()).offerExpiresAt], [null, null]);

  stub.bookings = [stubBooking(`s-${run}`, 'CONFIRMATION', '5010P1', placeCampaign(S.placeAtv), new Date(Date.now() - 60_000).toISOString()), stubBooking(`t-${run}`, 'CUSTOMER_CANCELLATION', '7020P5', null, new Date().toISOString())];
  const product = stub.products[0];
  assert.ok(product);
  product.status = 'INACTIVE';
  await asOwner(`UPDATE outbound.provider_product SET checked_at = now() - interval '2 days'`);
  await sync.run('viator', ctx.signal);
  delete product.status;
  assert.deepEqual([(await one('&status=inactive')).id, (await one()).linkState, (await one()).bookings], [id, 'product_inactive', 1]);
  assert.equal((await list(editor, 'provider-products?status=active', 'ProviderProduct')).length, 0);
  assert.equal((await list(editor, 'provider-products?q=GÖL', 'ProviderProduct')).length, 1);
  assert.equal((await list(editor, 'outbound-links?state=product_inactive', 'AdminOutboundLink')).length, 1);
  assert.ok(!(await publicLinks()).some((l) => l.label === 'Göl çevresi bisiklet turu'), 'satıştan kalkan ürün sitede görünmez');
  const bookings = await list<{ event: string; placeId: string | null; placeName: string | null }>(boss, 'provider-bookings', 'ProviderBooking');
  assert.deepEqual(bookings.map((b) => [b.event, b.placeId]), [['customer_cancellation', null], ['confirmation', S.placeAtv]]);
  assert.equal((await list(boss, `provider-bookings?placeId=${S.placeAtv}&event=confirmation`, 'ProviderBooking')).length, 1);
  const p = await provider();
  assert.deepEqual([p.productsInactive, p.bookings30d, p.destinations, p.lastErrorCode], [1, 1, 4, null]);
  assert.ok(p.lastOkAt !== null && p.calls24h >= 6);

  // Sayfalama: imleç süzgece bağlıdır.
  const first = await ok<Page<{ id: string }>>(boss, 'GET', 'provider-calls?limit=2', null);
  assert.ok(first.page.nextCursor);
  const second = await ok<Page<{ id: string }>>(boss, 'GET', `provider-calls?limit=2&cursor=${encodeURIComponent(first.page.nextCursor)}`, null);
  assert.equal(new Set([...first.items, ...second.items].map((c) => c.id)).size, 4);
  assert.equal((await no(boss, 'GET', `provider-calls?limit=2&operation=search&cursor=${encodeURIComponent(first.page.nextCursor)}`)).status, 422);
  assert.ok((await list<{ operation: string }>(boss, 'provider-calls?operation=price&outcome=ok', 'ProviderCall')).every((c) => c.operation === 'price'));
  problem(await no(boss, 'GET', 'provider-calls?outcome=baska'), 422, 'validation-failed');

  // Bozuk tek bildirim ötekileri durdurmaz; ileri tarihli saat sonraki sorgunun başlangıcını kaydırmaz (EXT-02).
  stub.bookings = [
    stubBooking(`y-${run}`, 'CONFIRMATION', '5010P1', null, new Date(Date.now() + 400 * 86_400_000).toISOString()),
    stubBooking(`z-${run}`, 'CONFIRMATION', '5010P1', null, new Date().toISOString()),
  ];
  await asOwner(`UPDATE outbound.provider SET bookings_at = now() - interval '2 days'`);
  await sync.run('viator', ctx.signal);
  assert.equal((await provider()).lastErrorCode, null);
  assert.ok((await list<{ event: string }>(boss, 'provider-bookings', 'ProviderBooking')).length >= 3);
  const [mark] = await asOwner<{ ok: boolean }>(`SELECT bookings_at <= now() AS ok FROM outbound.provider`);
  assert.equal(mark?.ok, true);

  // Panelin payı günlük sınırın %80'i: arama dolunca zamanlanmış denetim yine çalışır (RES-01).
  const used = (await provider()).calls24h;
  await patch({ dailyLimit: Math.max(10, Math.floor(used / 0.8)) });
  const limited = await asked(verifier, { kind: 'price', productId: id });
  assert.deepEqual([limited.status, limited.errorCode], ['failed', 'daily_limit']);
  await asOwner(`UPDATE outbound.provider SET bookings_at = now() - interval '2 days'`);
  await sync.run('viator', ctx.signal);
  assert.ok((await provider()).calls24h > used);
  await patch({ dailyLimit: 500 });

  // İstekten sonra ortam değiştiyse çağrı yapılmaz: deneme yanıtı gerçek ürünün durumu olamaz.
  const waiting = await ok<Ask>(verifier, 'POST', 'providers/viator/requests', 'ProviderRequest', { kind: 'price', productId: id }, 202);
  const before = stub.calls.length;
  await patch({ environment: 'sandbox' });
  await requests.handle({ providerRequestId: waiting.id }, ctx);
  const stale = await ok<Ask>(verifier, 'GET', `provider-requests/${waiting.id}`, 'ProviderRequest');
  assert.deepEqual([stale.status, stale.errorCode, stub.calls.length], ['failed', 'stale', before]);
  problem(await no(editor, 'POST', 'providers/viator/requests', { kind: 'price', productId: id }), 409, 'invalid-state');
  const sandbox = await asked(editor, { kind: 'search', placeId: S.placeAtv, destination: '30002' });
  problem(await no(editor, 'POST', 'provider-products', { requestId: sandbox.id, code: '7020P5', label: 'Deneme' }), 409, 'invalid-state');
  await asOwner(`UPDATE outbound.provider_request SET finished_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE id = $1`, [sandbox.id]);
  problem(await no(editor, 'GET', `provider-requests/${sandbox.id}`), 404, 'not-found');
  problem(await no(editor, 'POST', 'provider-products', { requestId: sandbox.id, code: '7020P5', label: 'Deneme' }), 409, 'invalid-state');
  // Bağı kaldırmak: bağlantı silinince ürün kaydı da gider.
  const row = await one();
  assert.equal((await call('DELETE', `/admin/v1/outbound-links/${row.linkId}?version=${String(row.linkVersion)}`, editor.client)).status, 204);
  assert.equal((await list(editor, 'provider-products', 'ProviderProduct')).length, 0);
});

test('hız sınırı: bir kişi dakikada 20 istekten fazlasını yazamaz (RES-01)', async () => {
  await roomInWindow(10, 60);
  let last = 0;
  for (let i = 0; i < 21; i++) last = (await no(support, 'POST', 'providers/viator/requests', { kind: 'price', productId: PARTNER })).status;
  assert.equal(last, 429);
  problem(await no(verifier, 'POST', 'providers/viator/requests', { kind: 'price', productId: PARTNER }), 422, 'validation-failed', '/productId');
});
