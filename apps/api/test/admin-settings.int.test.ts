// Ayarlar ve sıralama uçtan uca (ADM-09; A-10, A-11; 0079; 43-openapi-admin.yaml): bayrak, ayar, sürüm geçmişi ve geri dönüş;
// ağırlık taslağı ve etkinleştirme. Değişiklik sitede de görülür. Rol ve yeniden doğrulama (AZ-05, SES-03), aynı anda iki
// değişiklik (BUS-02), girdi (INP-01), denetim kaydı (LOG-01), eski istemci (43-api §11).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { RuntimeSettings, SETTING_DEFAULTS } from '../src/platform/runtime-settings.js';
import { RankingVersions } from '../src/modules/radar/ranking-versions.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const siteValidate = responseValidator(loadSpec('43-openapi.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
interface Who { client: Client; id: string }
let boss: Who;
/** Yetkili ama son beş dakikada doğrulanmamış; damga geri alınamadığı için ayrı kişi. */
let stalePerson: Who;
let editor: Who;

interface Flag { key: string; enabled: boolean; version: number; reason: string; updatedBy: string | null; updatedByName: string | null }
interface Setting { key: string; value: Record<string, unknown>; version: number; reason: string; rateLimitClasses?: { name: string; windows: { defaultLimit: number; minLimit: number; maxLimit: number }[] }[] }
interface Version { id: string; kind: string; key: string; version: number; value: unknown; reason: string; changedBy: string | null; rolledBackFromVersion: number | null }
interface Ranking { id: string; version: number; status: string; weights: Record<string, number>; reason: string; explanation: string; activatedBy: string | null; activationReason: string | null; retiredAt: string | null }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

async function person(label: string, role: string): Promise<Who> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
/** Yeniden doğrulama gerçekte şifre ve kodla yapılır (admin-outbound.int); burada yalnız damgası verilir. */
const reauth = (who: Who) => asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [who.id]);
async function ok<T>(method: string, path: string, schema: string | null, body?: unknown, status = 200, who = boss): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (method: string, path: string, body?: unknown, who = boss) => call<Problem & { current?: { version: number }; currentVersion?: number }>(method, `/admin/v1/${path}`, who.client, body);
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
const audits = (action: string) =>
  asOwner<{ actor_id: string; outcome: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
    'SELECT actor_id, outcome, reason, before, after FROM platform.audit_log WHERE action = $1 AND actor_id = $2 ORDER BY id DESC', [action, boss.id]);

const flag = async (key: string): Promise<Flag> => (await ok<{ items: Flag[] }>('GET', 'flags', null)).items.find((f) => f.key === key) as Flag;
const setting = async (key: string): Promise<Setting> => (await ok<{ items: Setting[] }>('GET', 'settings', null)).items.find((s) => s.key === key) as Setting;
const put = async (key: string, value: unknown, reason: string): Promise<Setting> => ok<Setting>('PUT', `settings/${key}`, 'Setting', { value, reason, version: (await setting(key)).version });
const history = (query: string) => ok<Page<Version>>('GET', `config-versions?${query}`, null);

/** Site önbelleği 30 sn; testte yeni değer hemen okunur. */
function fresh(): void {
  site?.get(RuntimeSettings, { strict: false }).invalidate();
  site?.get(FeatureFlags, { strict: false }).invalidate();
}
async function siteCall(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; headers: Headers; body: Record<string, unknown> }> {
  const r = await fetch(`${siteBase}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin: 'http://127.0.0.1:3000', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, headers: r.headers, body: (await r.json()) as Record<string, unknown> };
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ RATE_LIMIT_KEY: `test-only-rate-limit-key-ayar-${run}-0123456789` });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-set-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  boss = await person('aya', 'admin');
  editor = await person('aye', 'ops_editor');
  stalePerson = await person('ayd', 'admin');
  await reauth(boss);
});

after(async () => {
  // Öteki dosyalar başlangıç değerlerini bekler.
  for (const [key, value] of Object.entries(SETTING_DEFAULTS)) await asOwner('UPDATE platform.setting SET value = $2 WHERE key = $1', [key, JSON.stringify(value)]);
  await app?.close();
  await site?.close();
});

const NO_CONTROLLER_VALUE = SETTING_DEFAULTS['legal.controller'];

test('bayrak: gerekçe ve yeniden doğrulamayla değişir, geçmişe ve denetim kaydına yazılır, sitede okunur (AZ-05, BUS-02, LOG-01)', async () => {
  const { items } = await ok<{ items: Flag[] }>('GET', 'flags', null);
  for (const f of items) assert.deepEqual(validate('#/components/schemas/FeatureFlag', { ...f }), [], f.key);
  assert.equal(items.length, 11);
  const key = 'radar.anonymous.enabled';
  const was = await flag(key);
  const change = { enabled: !was.enabled, reason: 'Deneme: anonim arama', version: was.version };
  problem(await no('PUT', `flags/${key}`, change, stalePerson), 401, 'reauth-required');
  problem(await no('PUT', `flags/${key}`, change, editor), 403, 'forbidden');
  problem(await no('PUT', `flags/${key}`, { ...change, reason: 'kısa' }), 422, 'validation-failed', '/reason');
  problem(await no('PUT', `flags/${key}`, { ...change, enabled: 'evet' }), 422, 'validation-failed', '/enabled');
  problem(await no('PUT', `flags/${key}`, { ...change, enabled: was.enabled }), 422, 'validation-failed', '/enabled');
  problem(await no('PUT', 'flags/yok.boyle.bayrak', change), 404, 'not-found');
  problem(await no('PUT', 'flags/%00', change), 404, 'not-found');
  assert.equal((await flag(key)).version, was.version, 'reddedilen istek yazmaz');

  // Aynı sürümle aynı anda gelen iki istekten biri yazar (BUS-02).
  const both = await Promise.all([no('PUT', `flags/${key}`, change), no('PUT', `flags/${key}`, change)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const lost = both.find((r) => r.status === 409);
  assert.equal(lost?.body.code, 'version-conflict');
  assert.equal(lost?.body.current?.version, was.version + 1);
  const now = await flag(key);
  assert.deepEqual([now.enabled, now.version, now.reason, now.updatedBy], [!was.enabled, was.version + 1, change.reason, boss.id]);
  assert.ok(now.updatedByName);
  const [log] = await audits('platform.flag.update');
  assert.deepEqual([log?.outcome, log?.reason, log?.before, log?.after], ['success', change.reason, { key, value: was.enabled, version: was.version }, { key, value: !was.enabled, version: was.version + 1 }]);

  fresh();
  const search = await siteCall('/v1/radar/searches', { timeWindow: { preset: 'next_weekend' }, origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 120, party: { adults: 2 } });
  assert.equal(search.status, now.enabled ? 201 : 401, JSON.stringify(search.body));
  // Sitenin ekran ayarları aynı bayrağı ve sınırları okur (W-1).
  const shown = await siteCall('/v1/client-config');
  assert.deepEqual([shown.status, shown.headers.get('cache-control')], [200, 'public, max-age=30']);
  assert.deepEqual(siteValidate('#/components/schemas/ClientConfig', shown.body), []);
  assert.deepEqual((shown.body as { search: unknown }).search, { guests: now.enabled, guestResultLimit: 5, resultLimit: 8, freeText: false });

  // Arama motoru bayrağı kapalı başlar; site bunu ve kendi herkese açık adresini aynı yanıttan okur (G-65, ACC-03 AC4).
  const web = shown.body as { searchIndex: boolean; siteOrigin: string };
  assert.deepEqual([web.searchIndex, web.siteOrigin], [false, process.env.APP_PUBLIC_ORIGIN]);
  const index = await flag('web.search_index.enabled');
  const opened = await ok<Flag>('PUT', 'flags/web.search_index.enabled', 'FeatureFlag', { enabled: true, reason: 'Deneme: açık beta', version: index.version });
  fresh();
  assert.equal(((await siteCall('/v1/client-config')).body as { searchIndex: boolean }).searchIndex, true);
  await ok<Flag>('PUT', 'flags/web.search_index.enabled', 'FeatureFlag', { enabled: false, reason: 'Deneme bitti, kapatılıyor', version: opened.version });
  fresh();

  // Bir adımda geri dönüş: eski değerle yeni sürüm.
  const page = await history(`key=${key}&limit=2`);
  for (const v of page.items) assert.deepEqual(validate('#/components/schemas/ConfigVersion', { ...v }), []);
  assert.deepEqual(page.items.map((v) => [v.version, v.value]), [[was.version + 1, !was.enabled], [was.version, was.enabled]]);
  const target = page.items[1] as Version;
  const back = await ok<Version>('POST', `config-versions/${target.id}/rollback`, 'ConfigVersion', { reason: 'Deneme bitti, geri dönülüyor', expectedCurrentVersion: now.version });
  assert.deepEqual([back.version, back.value, back.rolledBackFromVersion, back.changedBy], [now.version + 1, was.enabled, was.version, boss.id]);
  assert.equal((await flag(key)).enabled, was.enabled);
  assert.equal((await audits('platform.flag.rollback')).length, 1);
  problem(await no('POST', `config-versions/${target.id}/rollback`, { reason: 'Deneme bitti, geri dönülüyor', expectedCurrentVersion: now.version }), 409, 'version-conflict');
  problem(await no('POST', `config-versions/${target.id}/rollback`, { reason: 'Deneme bitti, geri dönülüyor', expectedCurrentVersion: back.version }), 422, 'validation-failed');
  problem(await no('POST', `config-versions/${randomUUID()}/rollback`, { reason: 'Deneme bitti, geri dönülüyor', expectedCurrentVersion: 1 }), 404, 'not-found');
});

test('ayar: değer anahtara göre denetlenir; bilinmeyen, sınır dışı ve ters değer yazılmaz (INP-01)', async () => {
  const { items } = await ok<{ items: Setting[] }>('GET', 'settings', null);
  for (const s of items) assert.deepEqual(validate('#/components/schemas/Setting', { ...s }), [], s.key);
  assert.deepEqual(items.map((s) => s.key), ['ai.budget', 'client.min_versions', 'legal.controller', 'radar.result_limits', 'rate_limits']);
  const classes = items[4]?.rateLimitClasses ?? [];
  assert.ok(classes.some((c) => c.name === 'read') && !classes.some((c) => /auth|admin|invite|join/.test(c.name)), 'giriş, davet ve panel sınıfları panelden değişmez (AUT-02)');
  const bad: [string, unknown, string][] = [
    ['rate_limits', { 'auth-otp-verify': [1000] }, '/value/auth-otp-verify'],
    ['rate_limits', { read: [1] }, '/value/read/0'],
    ['rate_limits', { read: [1_000_000] }, '/value/read/0'],
    ['rate_limits', { read: [100, 200] }, '/value/read'],
    ['rate_limits', { read: ['100'] }, '/value/read/0'],
    ['radar.result_limits', { anonymousMax: 5 }, '/value/defaultLimit'],
    ['radar.result_limits', { anonymousMax: 50, defaultLimit: 8 }, '/value/anonymousMax'],
    ['radar.result_limits', { anonymousMax: 5, defaultLimit: 8, gizli: 1 }, '/value/gizli'],
    ['client.min_versions', { ios: '1.4', android: null }, '/value/ios'],
    ['client.min_versions', { ios: null }, '/value/android'],
    ['legal.controller', { ...NO_CONTROLLER_VALUE, email: 'adres' }, '/value/email'],
    ['legal.controller', { ...NO_CONTROLLER_VALUE, address: 'kısa' }, '/value/address'],
    ['legal.controller', { ...NO_CONTROLLER_VALUE, mersis: '123' }, '/value/mersis'],
    ['legal.controller', { ...NO_CONTROLLER_VALUE, name: '<b>Ad</b>' }, '/value/name'],
    ['legal.controller', { name: 'Ad Soyad' }, '/value/address'],
  ];
  for (const [key, value, pointer] of bad) {
    problem(await no('PUT', `settings/${key}`, { value, reason: 'Geçersiz değer denemesi', version: (await setting(key)).version }), 422, 'validation-failed', pointer);
  }
  problem(await no('PUT', 'settings/rate_limits', { value: [], reason: 'Geçersiz değer denemesi', version: 1 }), 422, 'validation-failed', '/value');
  problem(await no('PUT', 'settings/tags.dictionary', { value: {}, reason: 'Geçersiz değer denemesi', version: 1 }), 404, 'not-found');
  problem(await no('PUT', 'settings/radar.result_limits', { value: { anonymousMax: 4, defaultLimit: 8 }, reason: 'Doğrulanmamış oturum', version: 1 }, stalePerson), 401, 'reauth-required');
});

test('veri sorumlusu: ad, adres ve e-posta birlikte girilince sitede görünür, öncesinde null (G-60; WEB-01, INP-01)', async () => {
  const shown = async () => {
    fresh();
    return (await siteCall('/v1/client-config')).body.controller;
  };
  assert.equal(await shown(), null);
  await put('legal.controller', { ...NO_CONTROLLER_VALUE, name: 'Örnek Deneme Ltd.' }, 'Unvan girildi, adres bekleniyor');
  assert.equal(await shown(), null, 'eksik bilgi yayınlanmaz');
  const full = { name: 'Örnek Deneme Ltd.', address: 'Örnek Mah. 1. Sokak No: 1 Kadıköy İstanbul', email: 'kvkk@example.test', kep: null, phone: '+902120000000', mersis: null, hosting: 'Örnek Barındırma, Türkiye' };
  assert.deepEqual((await put('legal.controller', full, 'Adres ve e-posta girildi')).value, full);
  assert.deepEqual(await shown(), full);
  await put('legal.controller', NO_CONTROLLER_VALUE, 'Deneme bitti');
  assert.equal(await shown(), null);
});

test('ayar sitede etkili olur: istek sınırı, sonuç sayısı ve en eski mobil sürüm; eski arama kendi sınırıyla kalır (RES-01, RAD-01 AC3)', async () => {
  fresh();
  const before = await siteCall('/v1/tags');
  const read = ((await setting('rate_limits')).rateLimitClasses ?? []).find((c) => c.name === 'read')?.windows[0];
  assert.equal(before.headers.get('ratelimit-limit'), String(read?.defaultLimit));
  // Varsayılana eşit sınıf saklanmaz; farklı olan saklanır.
  const saved = await put('rate_limits', { read: [read?.minLimit], write: ((await setting('rate_limits')).rateLimitClasses ?? []).find((c) => c.name === 'write')?.windows.map((w) => w.defaultLimit) }, 'Yoğunluk denemesi: okuma sınırı');
  assert.deepEqual(saved.value, { read: [read?.minLimit] });
  fresh();
  assert.equal((await siteCall('/v1/tags')).headers.get('ratelimit-limit'), String(read?.minLimit));
  await put('rate_limits', {}, 'Yoğunluk denemesi bitti');
  fresh();
  assert.equal((await siteCall('/v1/tags')).headers.get('ratelimit-limit'), String(read?.defaultLimit));

  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  await put('radar.result_limits', { anonymousMax: 3, defaultLimit: 6 }, 'Sonuç sayısı denemesi');
  fresh();
  const body = { timeWindow: { preset: 'next_weekend' }, origin: { districtId: S.districtKadikoy }, maxDriveMinutes: 240, party: { adults: 2 } };
  const s = await siteCall('/v1/radar/searches', body);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  assert.equal(s.body.resultLimitApplied, 3);
  assert.ok((s.body.plans as unknown[]).length <= 3);
  await put('radar.result_limits', SETTING_DEFAULTS['radar.result_limits'], 'Sonuç sayısı denemesi bitti');
  fresh();
  const again = await siteCall(`/v1/radar/searches/${String(s.body.id)}`);
  assert.equal(again.status, 200);
  assert.equal(again.body.resultLimitApplied, 3);
  assert.equal((await siteCall('/v1/radar/searches', body)).body.resultLimitApplied, 5);

  await put('client.min_versions', { ios: '2.0.0', android: null }, 'Eski sürüm denemesi');
  fresh();
  const old = await siteCall('/v1/tags', undefined, { 'x-client-version': 'ios/1.9.9' });
  assert.deepEqual([old.status, old.body.code, old.body.minimumVersion], [400, 'client-version-unsupported', 'ios/2.0.0']);
  assert.deepEqual(siteValidate('#/components/schemas/Problem', old.body), []);
  for (const v of ['ios/2.0.0', 'ios/2.0.1', 'android/0.1.0', 'web/1.0.0', 'bozuk']) assert.equal((await siteCall('/v1/tags', undefined, { 'x-client-version': v })).status, 200, v);
  await put('client.min_versions', { ios: null, android: null }, 'Eski sürüm denemesi bitti');
  fresh();
  assert.equal((await siteCall('/v1/tags', undefined, { 'x-client-version': 'ios/1.9.9' })).status, 200);
});

test('geçmiş: anahtara göre süzülür, sayfalanır; başkasının imleci ve sınırı daralmış eski değer kabul edilmez', async () => {
  const all = await history('key=radar.result_limits&limit=1');
  assert.equal(all.items.length, 1);
  assert.ok(all.page.nextCursor);
  const next = await history(`key=radar.result_limits&limit=1&cursor=${encodeURIComponent(all.page.nextCursor ?? '')}`);
  assert.equal(next.items[0]?.version, (all.items[0]?.version ?? 0) - 1);
  problem(await no('GET', `config-versions?key=rate_limits&cursor=${encodeURIComponent(all.page.nextCursor ?? '')}`), 422, 'validation-failed', '#/query/cursor');
  problem(await no('GET', 'config-versions?key=DROP TABLE'), 422, 'validation-failed', '#/query/key');
  assert.equal((await history('limit=100')).items.at(-1)?.changedBy, null, 'başlangıç değerleri');
  // Koddaki aralık daralınca (burada doğrudan yazılmış geçersiz geçmiş satırı) geri dönüş reddedilir.
  const now = await setting('radar.result_limits');
  const [stale] = await asOwner<{ id: string }>(
    `INSERT INTO platform.config_version (kind, key, version, value, reason) VALUES ('setting', 'radar.result_limits', $1, '{"anonymousMax": 99, "defaultLimit": 8}', 'Eski aralıktan kalma değer') RETURNING id`, [100_000 + Number(Date.now() % 1_000_000)]);
  problem(await no('POST', `config-versions/${stale?.id ?? ''}/rollback`, { reason: 'Eski değere dönüş', expectedCurrentVersion: now.version }), 409, 'invalid-state');
});

test('sıralama: taslak açılır, etkinleşir, sitede görünür ve tek adımda geri alınır (RAD-08, BUS-01, BUS-02, LOG-01)', async () => {
  const list = () => ok<{ items: Ranking[] }>('GET', 'ranking-versions', null).then((r) => r.items);
  const first = await list();
  for (const r of first) assert.deepEqual(validate('#/components/schemas/RankingVersion', { ...r }), []);
  const active = first[0] as Ranking;
  assert.equal(active.status, 'active');
  assert.match(active.explanation, /yüzde|%/i);
  const w = active.weights;
  const draft = { ...w, vibe: Math.round(((w.vibe ?? 0) - 0.05) * 100) / 100, weather: Math.round(((w.weather ?? 0) + 0.05) * 100) / 100 };
  const reason = 'Kış deneme ağırlıkları';
  problem(await no('POST', 'ranking-versions', { weights: { ...draft, vibe: 0.9 }, reason }), 422, 'validation-failed', '/weights');
  problem(await no('POST', 'ranking-versions', { weights: { ...draft, vibe: 0.201 }, reason }), 422, 'validation-failed', '/weights/vibe');
  problem(await no('POST', 'ranking-versions', { weights: w, reason }), 422, 'validation-failed', '/weights');
  problem(await no('POST', 'ranking-versions', { weights: { ...draft, gizli: 0 }, reason }), 422, 'validation-failed', '/weights/gizli');
  problem(await no('POST', 'ranking-versions', { weights: draft, reason }, editor), 403, 'forbidden');
  const made = await ok<Ranking>('POST', 'ranking-versions', 'RankingVersion', { weights: draft, reason }, 201);
  assert.deepEqual([made.status, made.weights, made.reason], ['draft', draft, reason]);
  assert.equal((await list())[0]?.id, active.id, 'taslak aramayı değiştirmez');

  const go = { reason: 'Kış sezonu başladı', expectedActiveVersion: active.version };
  problem(await no('POST', `ranking-versions/${made.id}/activate`, go, stalePerson), 401, 'reauth-required');
  problem(await no('POST', `ranking-versions/${active.id}/activate`, go), 409, 'invalid-state');
  const stale = await no('POST', `ranking-versions/${made.id}/activate`, { ...go, expectedActiveVersion: active.version + 500 });
  problem(stale, 409, 'version-conflict');
  assert.equal(stale.body.current?.version, active.version);
  const both = await Promise.all([no('POST', `ranking-versions/${made.id}/activate`, go), no('POST', `ranking-versions/${made.id}/activate`, go)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await asOwner(`SELECT 1 FROM radar.ranking_version WHERE status = 'active'`)).length, 1);
  const now = await list();
  assert.deepEqual([now[0]?.id, now[0]?.activatedBy, now[0]?.activationReason], [made.id, boss.id, go.reason]);
  assert.ok(now.find((r) => r.id === active.id)?.retiredAt);
  assert.equal((await site?.get(RankingVersions, { strict: false }).active())?.version, made.version, 'sonraki arama yeni sürümle sıralar');

  const back = await ok<Ranking>('POST', `ranking-versions/${active.id}/activate`, 'RankingVersion', { reason: 'Deneme bitti, önceki sürüm', expectedActiveVersion: made.version });
  assert.deepEqual([back.status, back.retiredAt], ['active', null]);
  const logs = await audits('radar.ranking.activate');
  assert.deepEqual(logs.map((l) => l.after), [{ activeVersion: active.version, returned: true }, { activeVersion: made.version, returned: false }]);
  assert.equal((await audits('radar.ranking.create')).length, 1);
  problem(await no('POST', `ranking-versions/${randomUUID()}/activate`, go), 404, 'not-found');
});
