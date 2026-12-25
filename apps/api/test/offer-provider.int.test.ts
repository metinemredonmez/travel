// Sağlayıcı işleri (ADM-18): gerçek PostgreSQL, app_worker rolü, sağlayıcı yerel taklit. Arama ve fiyat isteği satıra yazılır,
// sınır ve bekleme uygulanır, reddedilen anahtarla kendiliğinden denenmez, satıştan kalkan ürün gizlenir ve geri gelince görünür,
// satış bildirimi tesisiyle eşleşir, süresi dolan veri silinir (KEY-01, RES-01, ARC-05, BUS-05, DAT-05, EXC-01).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { ProviderGateway } from '../src/modules/outbound/providers/gateway.js';
import { ProviderRequestHandler } from '../src/modules/outbound/providers/request.handler.js';
import { ProviderStore } from '../src/modules/outbound/providers/store.js';
import { ProviderSyncHandler } from '../src/modules/outbound/providers/sync.handler.js';
import { loadWorkerConfig, type WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { EnvelopeKey } from '../src/platform/envelope.js';
import { OFFER_PROVIDER_SECRET_PURPOSE, offerProviderAad, placeCampaign } from '../src/platform/offer-providers.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { stubBooking, ViatorStub } from './support/viator-stub.js';
import { testMonitor } from './support/integrations.js';

const DOMAIN = 'viator.com';
const PARTNER = '01900000-0000-7000-8002-000000000001';
const ctx = { signal: new AbortController().signal };
let stub: ViatorStub;
let worker: ReturnType<typeof createDatabase>;
let config: WorkerConfig;
let requests: ProviderRequestHandler;
let sync: ProviderSyncHandler;

/** Her testte taze geçit: devre kesicinin durumu süreç içindedir. */
const build = (): void => {
  const gateway = new ProviderGateway(worker.db, { integrationKeys: config.integrationKeys, offerProviderTestBaseUrl: stub.origin }, testMonitor());
  const store = new ProviderStore(worker.db, gateway);
  requests = new ProviderRequestHandler(worker.db, gateway, store, new JobRegistry());
  sync = new ProviderSyncHandler(worker.db, gateway, store, new JobRegistry());
};
const setKey = async (key: string, dailyLimit = 500): Promise<void> => {
  const keys = config.integrationKeys;
  assert.ok(keys);
  const id = randomUUID();
  const sealed = new EnvelopeKey(keys.kek, OFFER_PROVIDER_SECRET_PURPOSE, keys.kekVersion).seal(Buffer.from(key), offerProviderAad('viator', id));
  await asOwner(
    `UPDATE outbound.provider SET enabled = true, environment = 'production', partner_id = $1, rights_reviewed_at = now(), rights_reviewed_by = $2, secret_id = $3, secret_ciphertext = $4,
            secret_wrapped_dek = $5, secret_key_version = $6, daily_limit = $7, keep_minutes = 60, blocked_until = NULL, last_ok_at = NULL, last_error_at = NULL, last_error_code = NULL,
            destinations_at = NULL, bookings_at = NULL`,
    [PARTNER, S.adminSubmitter, id, sealed.ciphertext, sealed.wrappedDek, sealed.keyVersion, dailyLimit],
  );
};
const ask = async (kind: 'connect' | 'search' | 'price', fields: Record<string, string | null> = {}): Promise<string> => {
  const id = randomUUID();
  const row: Record<string, unknown> = { id, provider: 'viator', kind, environment: 'production', requested_by_admin_id: S.adminSubmitter, ...fields };
  const names = Object.keys(row);
  await asOwner(`INSERT INTO outbound.provider_request (${names.join(', ')}) VALUES (${names.map((_, i) => `$${String(i + 1)}`).join(', ')})`, Object.values(row));
  return id;
};
const one = async <T>(text: string, params: unknown[] = []): Promise<T> => (await asOwner<T & Record<string, unknown>>(text, params))[0] as T;
const outcome = (id: string) =>
  one<{ status: string; error_code: string | null; total: number | null; result: { code: string }[] | null; minutes: number; wait: number | null }>(
    `SELECT status, error_code, total, result, round(extract(epoch FROM expires_at - finished_at) / 60)::integer AS minutes, round(extract(epoch FROM retry_at - now()))::integer AS wait
       FROM outbound.provider_request WHERE id = $1`,
    [id],
  );
const run = async (id: string) => {
  await requests.handle({ providerRequestId: id }, ctx);
  return outcome(id);
};
const search = (term: string | null = 'bike') => ask('search', { place_id: S.placeBungalow, destination: '30000', term });
const linked = async (code: string): Promise<string> => {
  const link = await one<{ id: string }>(
    `INSERT INTO outbound.outbound_link (place_id, kind, partner_id, label, url, allowed_domain, disclosure, created_by_admin_id)
     VALUES ($1, 'affiliate', $2, 'Tur', $3, $4, 'Partner: Viator', $5) RETURNING id`,
    [S.placeBungalow, PARTNER, `https://www.viator.com/tours/${code}?pid=P0`, DOMAIN, S.adminSubmitter],
  );
  return (await one<{ id: string }>(`INSERT INTO outbound.provider_product (provider, product_code, link_id, created_by_admin_id) VALUES ('viator', $1, $2, $3) RETURNING id`, [code, link.id, S.adminSubmitter])).id;
};
const clear = async (): Promise<void> => {
  await asOwner('DELETE FROM outbound.outbound_link WHERE partner_id = $1', [PARTNER]);
  for (const t of ['provider_request', 'provider_call', 'provider_booking', 'provider_destination']) await asOwner(`DELETE FROM outbound.${t}`);
};

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ MAIL_FILE_DIR: join(await mkdtemp(join(tmpdir(), 'travel-saglayici-')), 'mail') });
  config = loadWorkerConfig();
  worker = createDatabase(config.databaseUrl, 'worker');
  stub = await new ViatorStub().listen();
  await asOwner(`INSERT INTO outbound.affiliate_partner (id, code, name, disclosure_text, status, terms_reviewed_at) VALUES ($1, 'viator_deneme', 'Viator (deneme)', 'Partner: Viator', 'active', now()) ON CONFLICT DO NOTHING`, [PARTNER]);
  await asOwner(`INSERT INTO outbound.allowed_domain (domain, purpose, added_by_admin_id, approved_by_admin_id) VALUES ($1, 'affiliate', $2, $3) ON CONFLICT (domain) DO NOTHING`, [DOMAIN, S.adminSubmitter, S.adminVerifier]);
  await asOwner(`INSERT INTO outbound.partner_domain (partner_id, domain) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [PARTNER, DOMAIN]);
});
beforeEach(async () => {
  await clear();
  stub.calls.length = 0;
  stub.override = null;
  stub.bookings = [];
  await setKey(stub.key);
  build();
});
after(async () => {
  await clear();
  await asOwner(`UPDATE outbound.provider SET enabled = false, partner_id = NULL, rights_reviewed_at = NULL, rights_reviewed_by = NULL, secret_id = NULL, secret_ciphertext = NULL, secret_wrapped_dek = NULL,
    secret_key_version = NULL, blocked_until = NULL, last_ok_at = NULL, last_error_at = NULL, last_error_code = NULL, destinations_at = NULL, bookings_at = NULL`);
  await asOwner('DELETE FROM outbound.affiliate_partner WHERE id = $1', [PARTNER]);
  await asOwner(`DELETE FROM outbound.allowed_domain WHERE domain = $1`, [DOMAIN]);
  await stub.close();
  await worker.db.destroy();
});

test('bağlantı denemesi yer listesini, arama sonucu satırı doldurur; çağrı kaydı anahtar ve metin taşımaz; aynı iş ikinci kez çalışmaz', async () => {
  const connected = await run(await ask('connect'));
  assert.deepEqual([connected.status, connected.total, connected.result], ['done', 4, null]);
  assert.deepEqual((await one<{ n: number }>(`SELECT count(*)::integer AS n FROM outbound.provider_destination`)).n, 4);
  const id = await search();
  const found = await run(id);
  assert.deepEqual([found.status, found.total, found.result?.map((x) => x.code), found.minutes], ['done', 1, ['5010P1'], 60]);
  assert.equal(stub.calls.at(-1)?.query.get('campaign-value'), placeCampaign(S.placeBungalow));
  const before = stub.calls.length;
  await requests.handle({ providerRequestId: id }, ctx);
  await requests.handle({ providerRequestId: randomUUID() }, ctx);
  assert.equal(stub.calls.length, before);
  const calls = await asOwner<Record<string, unknown>>('SELECT * FROM outbound.provider_call ORDER BY started_at');
  assert.deepEqual(calls.map((c) => [c.operation, c.outcome, c.http_status, c.items, c.limit_total]), [['destinations', 'ok', 200, 4, 150], ['search', 'ok', 200, 1, 150]]);
  assert.ok(!JSON.stringify(calls).includes(stub.key) && !JSON.stringify(calls).includes('bike'));
  await assert.rejects(requests.handle({ providerRequestId: 'x' }, ctx), /invalid_job_data/);
});

test('sağlayıcı hatası satıra yazılır: reddedilen anahtar, bekleme süresi, günlük sınır, kapalı sağlayıcı, okunamayan anahtar, eski istek', async () => {
  stub.override = () => ({ status: 429, headers: { 'retry-after': '120' } });
  const limited = await run(await search());
  assert.deepEqual([limited.status, limited.error_code], ['failed', 'rate_limited']);
  assert.ok((limited.wait ?? 0) > 100 && (limited.wait ?? 0) <= 120);
  // Bekleme süresi dolmadan sağlayıcıya gidilmez.
  const before = stub.calls.length;
  assert.equal((await run(await search('walk'))).error_code, 'waiting');
  assert.equal(stub.calls.length, before);
  stub.override = null;

  await setKey('yanlis-anahtar-0002');
  assert.equal((await run(await ask('connect'))).error_code, 'auth');
  // Reddedilen anahtarla zamanlanmış iş denemez; elle deneme serbesttir.
  const auth = stub.calls.length;
  assert.equal((await sync.run('viator', ctx.signal)).stopped, 'auth');
  assert.equal(stub.calls.length, auth);

  await setKey(stub.key, 10);
  await asOwner(`INSERT INTO outbound.provider_call (provider, operation, environment, duration_ms, outcome) SELECT 'viator', 'search', 'production', 1, 'ok' FROM generate_series(1, 10)`);
  const daily = await run(await search());
  assert.equal(daily.error_code, 'daily_limit');
  assert.ok((daily.wait ?? 0) > 80_000, 'en eski çağrıdan 24 saat sonrası');
  assert.equal(stub.calls.length, auth);
  await asOwner('DELETE FROM outbound.provider_call');

  await asOwner(`UPDATE outbound.provider SET secret_ciphertext = '\\x00'::bytea || secret_ciphertext`);
  assert.equal((await run(await search())).error_code, 'key_unreadable');
  await asOwner('UPDATE outbound.provider SET enabled = false');
  assert.equal((await run(await search())).error_code, 'disabled');
  const old = await search();
  await asOwner(`UPDATE outbound.provider_request SET created_at = now() - interval '11 minutes', expires_at = now() + interval '30 minutes' WHERE id = $1`, [old]);
  assert.equal((await run(old)).error_code, 'stale');
  assert.equal(stub.calls.length, auth);
});

test('ardışık ağ hatasında devre açılır ve sağlayıcıya gidilmez; anahtar değişince eski hata durumu ezilmez', async () => {
  stub.override = () => ({ status: 500 });
  for (let i = 0; i < 5; i++) assert.equal((await run(await search(`t${String(i)}`))).error_code, 'http_error');
  const n = stub.calls.length;
  assert.equal((await run(await search())).error_code, 'circuit_open');
  assert.equal(stub.calls.length, n);
  // Çağrı sürerken anahtar değişirse eski anahtarın sonucu yeni durumun üstüne yazılmaz.
  build();
  stub.override = () => ({ status: 401, delayMs: 300 });
  const slow = requests.handle({ providerRequestId: await search('yavas') }, ctx);
  await new Promise((resolve) => setTimeout(resolve, 80));
  await setKey(stub.key);
  await slow;
  assert.deepEqual(await one(`SELECT last_error_code, last_ok_at FROM outbound.provider`), { last_error_code: null, last_ok_at: null });
});

test('fiyat isteği satış durumunu ve sağlayıcının para birimiyle fiyatı yazar; satıştan kalkan ürün gizlenir, geri gelince görünür', async () => {
  const id = await linked('5010P1');
  assert.equal((await run(await ask('price', { product_id: id }))).status, 'done');
  const row = () => one<Record<string, unknown>>(
    `SELECT pp.status, pp.from_price::text AS price, pp.currency, pp.rating::text AS rating, pp.offer_expires_at > now() AS live, l.state FROM outbound.provider_product pp JOIN outbound.v_admin_link l ON l.id = pp.link_id WHERE pp.id = $1`, [id]);
  assert.deepEqual(await row(), { status: 'active', price: '31.40', currency: 'EUR', rating: '4.6', live: true, state: 'live' });
  const product = stub.products[0];
  assert.ok(product);
  product.status = 'INACTIVE';
  const late = () => asOwner(`UPDATE outbound.provider_product SET checked_at = now() - interval '25 hours'`);
  await asOwner('UPDATE outbound.provider SET destinations_at = now(), bookings_at = now()');
  await late();
  stub.calls.length = 0;
  assert.deepEqual([(await sync.run('viator', ctx.signal)).products, stub.paths], [1, ['GET /products/5010P1']]);
  assert.deepEqual(await row(), { status: 'inactive', price: null, currency: null, rating: null, live: null, state: 'product_inactive' });
  delete product.status;
  assert.equal((await sync.run('viator', ctx.signal)).products, 0, 'günde bir kez sorulur');
  await late();
  await sync.run('viator', ctx.signal);
  assert.deepEqual([(await row()).status, (await row()).state, (await row()).price], ['active', 'live', null]);
  // Sağlayıcının artık tanımadığı ürün de gizlenir.
  const gone = await linked('SILINDI');
  await run(await ask('price', { product_id: gone }));
  assert.equal((await one<{ status: string }>('SELECT status FROM outbound.provider_product WHERE id = $1', [gone])).status, 'inactive');
});

test('bakım işi: yer listesi haftalık, satış bildirimi saatlik; olay tesisle eşleşir ve ikinci kez yazılmaz; süresi dolan silinir; deneme ortamında yalnız yer listesi', async () => {
  stub.bookings = [
    stubBooking('r1', 'CONFIRMATION', '5010P1', placeCampaign(S.placeBungalow), new Date(Date.now() - 3_600_000).toISOString()),
    ...Array.from({ length: 60 }, (_, i) => stubBooking(`s${String(i)}`, 'CONFIRMATION', '5010P2', null, new Date(Date.now() - 7_200_000).toISOString())),
  ];
  const first = await sync.run('viator', ctx.signal);
  assert.deepEqual([first.destinations, first.bookings, first.stopped], [4, 61, null]);
  assert.deepEqual(stub.paths, ['GET /destinations', 'GET /bookings/modified-since', 'GET /bookings/modified-since']);
  assert.deepEqual(await one(`SELECT place_id, event, travel_date::text AS day FROM outbound.provider_booking WHERE event_ref = 'r1'`), { place_id: S.placeBungalow, event: 'confirmation', day: '2027-02-12' });
  stub.calls.length = 0;
  assert.deepEqual([(await sync.run('viator', ctx.signal)).destinations, stub.calls.length], [0, 0], 'vakti gelmeyen sorulmaz');
  await asOwner(`UPDATE outbound.provider SET bookings_at = now() - interval '61 minutes'`);
  assert.equal((await sync.run('viator', ctx.signal)).bookings, 0);
  assert.equal(stub.calls.length, 2);

  await asOwner(`UPDATE outbound.provider SET environment = 'sandbox', bookings_at = NULL, destinations_at = now() - interval '8 days'`);
  stub.calls.length = 0;
  await sync.run('viator', ctx.signal);
  assert.deepEqual(stub.paths, ['GET /destinations']);

  // Sağlayıcı kapalıyken de saklama süresi işler.
  const id = await search();
  await run(id);
  await asOwner(`UPDATE outbound.provider_request SET finished_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'`);
  await asOwner('UPDATE outbound.provider SET enabled = false');
  stub.calls.length = 0;
  await sync.handle({}, ctx);
  assert.equal((await one<{ n: number }>('SELECT count(*)::integer AS n FROM outbound.provider_request')).n, 0);
  assert.equal(stub.calls.length, 0);
});
