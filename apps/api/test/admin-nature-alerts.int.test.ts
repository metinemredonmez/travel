// Doğa uyarıları uçtan uca (A-25; WX-02, G-15; 0086; 43-openapi-admin.yaml adminListNatureAlerts, adminCreateNatureAlert,
// adminUpdateNatureAlert): panelde yazılan uyarı tesisin site ucuna yansır; rol sunucuda (AZ-05), sürüm çakışması (BUS-02), girdi (INP-01),
// denetim kaydı (LOG-01). Deprem işi (`nature-earthquakes`): yerel taklit sunucudan, bir kez, kaldırılan geri gelmez (EXT-01). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas, Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { EarthquakesHandler } from '../src/modules/catalog/earthquakes.handler.js';
import type { WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { testMonitor } from './support/integrations.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type NatureAlert = AdminSchemas['AdminNatureAlert'];
const adminSpec = responseValidator(loadSpec('43-openapi-admin.yaml'));
const siteSpec = responseValidator(loadSpec('43-openapi.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
let editor: Client;
let boss: Client;
let verifier: Client;
let support: Client;
let editorId = '';

async function person(label: string, role: string): Promise<{ client: Client; id: string }> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const http = <T = unknown>(who: Client, method: string, path: string, body?: unknown) => call<T & Omit<Problem, 'status'>>(method, `/admin/v1/nature-alerts${path}`, who, body);
const errorsOf = (b: Omit<Problem, 'status'>) => (b.errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const localDay = (days: number): string => new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
async function onSite(placeId: string): Promise<Schemas['NatureAlert'][]> {
  const res = await fetch(`${siteBase}/v1/places/${placeId}/nature-alerts`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { items: Schemas['NatureAlert'][] };
  for (const a of body.items) assert.deepEqual(siteSpec('#/components/schemas/NatureAlert', a), []);
  return body.items;
}
async function list(who: Client): Promise<NatureAlert[]> {
  const res = await http<{ items: NatureAlert[] }>(who, 'GET', '');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.items;
}

test('yazma (AZ-05, BUS-02, INP-01, LOG-01): editör ekler, düzeltir, kaldırır; tesisin site ucu hemen değişir; doğrulayan ve destek yazamaz', async () => {
  const input = {
    kind: 'forest_ban', severity: 'critical', title: `Ormana giriş yasağı ${run}`, detail: 'Ateş yakmak yasak.', startsOn: localDay(0), endsOn: localDay(30), source: 'Kocaeli Valiliği duyurusu', sourceUrl: 'https://example.test/duyuru',
    districtIds: [S.districtKartepe],
  };
  for (const who of [verifier, support]) assert.equal((await http(who, 'POST', '', input)).status, 403);
  assert.equal((await http(support, 'GET', '')).status, 403);
  const made = await http<NatureAlert>(editor, 'POST', '', input);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(adminSpec('#/components/schemas/AdminNatureAlert', { ...made.body }), []);
  assert.deepEqual([made.body.origin, made.body.status, made.body.version, made.body.expired, made.body.districts.map((d) => d.name)], ['manual', 'active', 1, false, ['Kartepe']]);
  assert.equal(made.body.placeCount, (await asOwner('SELECT 1 FROM catalog.v_published_place_district WHERE district_id = $1', [S.districtKartepe])).length);
  assert.deepEqual((await onSite(S.placeCamp)).map((a) => [a.id, a.title, a.source, a.sourceUrl]), [[made.body.id, input.title, input.source, input.sourceUrl]]);
  assert.deepEqual(await onSite(S.placeBungalow), [], 'başka ilçe');

  const bad: [string, string, Record<string, unknown>, string[]][] = [
    ['POST', '', { ...input, kind: 'earthquake' }, ['/kind invariant']],
    ['POST', '', { ...input, endsOn: localDay(-1) }, ['/endsOn invariant']],
    ['POST', '', { ...input, endsOn: localDay(190) }, ['/endsOn invariant']],
    ['POST', '', { ...input, startsOn: '2027-02-30' }, ['/startsOn format']],
    ['POST', '', { ...input, title: '   ', source: '    ' }, ['/title min_length', '/source min_length']],
    ['POST', '', { ...input, sourceUrl: 'javascript:alert(1)' }, ['/sourceUrl pattern']],
    ['POST', '', { ...input, sourceUrl: 'https://a:b@example.test/x' }, ['/sourceUrl format']],
    ['POST', '', { ...input, districtIds: [] }, ['/districtIds min']],
    ['POST', '', { ...input, districtIds: ['01900000-0000-7000-8000-00000000dead'] }, ['/districtIds reference_not_found']],
    ['POST', '', { ...input, origin: 'emsc' }, ['/origin unknown_field']],
  ];
  for (const [method, path, body, want] of bad) {
    const res = await http(editor, method, path, body);
    assert.deepEqual([res.status, errorsOf(res.body)], [422, want], JSON.stringify(body));
  }
  const id = made.body.id;
  assert.equal((await http(verifier, 'PATCH', `/${id}`, { status: 'cancelled', version: 1 })).status, 403);
  assert.equal((await http(editor, 'PATCH', '/01900000-0000-7000-8000-00000000dead', { status: 'cancelled', version: 1 })).status, 404);
  const moved = await http<NatureAlert>(editor, 'PATCH', `/${id}`, { districtIds: [S.districtSapanca], detail: null, version: 1 });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual([moved.body.version, moved.body.title, moved.body.detail, moved.body.districts.map((d) => d.name)], [2, input.title, null, ['Sapanca']]);
  assert.deepEqual([(await onSite(S.placeCamp)).length, (await onSite(S.placeBungalow)).length], [0, 1]);
  const stale = await http<{ current?: NatureAlert }>(boss, 'PATCH', `/${id}`, { severity: 'info', version: 1 });
  assert.deepEqual([stale.status, stale.body.code], [409, 'version-conflict']);
  assert.equal((await http<NatureAlert>(boss, 'PATCH', `/${id}`, { status: 'cancelled', version: 2 })).body.status, 'cancelled');
  assert.deepEqual(await onSite(S.placeBungalow), []);
  const kept = (await list(verifier)).find((x) => x.id === id);
  assert.deepEqual([kept?.status, kept?.placeCount], ['cancelled', 0], 'kayıt panelde kalır');

  const audit = await asOwner<{ action: string; actor_id: string; outcome: string }>('SELECT action, actor_id, outcome FROM platform.audit_log WHERE object_id = $1 ORDER BY occurred_at, id', [id]);
  assert.deepEqual(audit.map((a) => [a.action, a.outcome]), [['catalog.nature_alert.create', 'success'], ['catalog.nature_alert.update', 'success'], ['catalog.nature_alert.update', 'success']]);
  assert.equal(audit[0]?.actor_id, editorId);
});

test('deprem işi (EXT-01): yakındaki tesiste görünür, aynı deprem bir kez, düzeltme güncellenir, kaldırılan geri gelmez, içeriği panelden değişmez', async () => {
  let features: unknown[] = [];
  let status = 200;
  const server: Server = createServer((_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' }).end(status === 200 ? JSON.stringify({ features }) : undefined);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  const job = (provider: 'emsc' | 'disabled') =>
    new EarthquakesHandler(
      { earthquakes: { provider, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` } } as unknown as WorkerConfig, db, { register: () => undefined } as unknown as JobRegistry, testMonitor('earthquakes'),
    );
  const quake = (id: string, mag: number, lat = 40.9, lon = 30.3) => ({ properties: { unid: `${id}_${run}`, lat, lon, mag, time: new Date(Date.now() - 3_600_000).toISOString(), evtype: 'ke', flynn_region: 'WESTERN TURKEY' } });
  try {
    assert.equal(await job('disabled').run(), 0, 'kapalıyken çağrı yok');
    // Sapanca'ya ~23 km: 5,6 (100 km) görünür. Erzurum'daki 4,6 (50 km) bu tesisi ilgilendirmez.
    features = [quake('yakin', 5.6), quake('uzak', 4.6, 39.9, 41.3)];
    assert.equal(await job('emsc').run(), 2);
    assert.equal(await job('emsc').run(), 0, 'aynı deprem yeniden yazılmaz');
    const [near, ...rest] = await onSite(S.placeBungalow);
    assert.deepEqual([near?.kind, near?.severity, near?.title, near?.magnitude, near?.sourceUrl, rest.length], ['earthquake', 'warning', '5,6 büyüklüğünde deprem', 5.6, 'https://www.seismicportal.eu', 0]);
    assert.ok(!JSON.stringify(near).includes('TURKEY'), 'sağlayıcının metni gösterilmez');
    features = [quake('yakin', 5.2)];
    assert.equal(await job('emsc').run(), 1, 'sağlayıcı büyüklüğü düzeltti');
    const row = (await list(editor)).find((x) => x.id === near?.id);
    assert.deepEqual([row?.origin, row?.severity, row?.radiusKm, row?.districts, row?.version], ['emsc', 'info', 50, [], 2]);
    assert.deepEqual(adminSpec('#/components/schemas/AdminNatureAlert', { ...row }), []);

    const path = `/${row?.id}`;
    const edit = await http(editor, 'PATCH', path, { title: 'Elle değiştirildi', version: 2 });
    assert.deepEqual([edit.status, errorsOf(edit.body)], [422, ['/title invariant']]);
    assert.equal((await http<NatureAlert>(editor, 'PATCH', path, { status: 'cancelled', version: 2 })).body.status, 'cancelled');
    features = [quake('yakin', 5.9)];
    await job('emsc').run();
    assert.deepEqual(await onSite(S.placeBungalow), [], 'kaldırılan deprem yeniden açılmaz');

    status = 500;
    await assert.rejects(job('emsc').run(), /http_status/);
    status = 204;
    assert.equal(await job('emsc').run(), 0);
  } finally {
    await asOwner("DELETE FROM catalog.nature_alert WHERE origin = 'emsc' AND external_id LIKE $1", [`%${run}`]);
    await pool.end();
    server.close();
  }
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-nat-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive', 'read'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  ({ client: editor, id: editorId } = await person('doga-ed', 'ops_editor'));
  ({ client: boss } = await person('doga-yon', 'admin'));
  ({ client: verifier } = await person('doga-ver', 'ops_verifier'));
  ({ client: support } = await person('doga-des', 'support'));
});

after(async () => {
  await app?.close();
  await site?.close();
  await asOwner('DELETE FROM catalog.nature_alert WHERE title = $1', [`Ormana giriş yasağı ${run}`]);
});
