// Yönetim panelinin P0 çapraz test seti (SEC-1'in api-admin karşılığı; docs/43-openapi-admin.yaml). Hikâye testleri her ucu
// kendi senaryosuyla dener; bu dosya aynı kuralları uygulamanın gerçek rota tablosundaki BÜTÜN yönetim uçlarında dener.
// Yeni bir uç eklendiğinde ayrıca test yazılmasa da matrise kendiliğinden girer.
//
//  - Kimliksiz ret (AZ-01, SES-01): oturum isteyen her uç çerezsiz ve sahte çerezle 401, Bearer ile 400.
//  - Rol matrisi (AZ-02, AZ-05): her uç × rolsüz ve beş rol; sözleşmenin (`x-admin-roles`) dışında kalan 403.
//  - Yeniden doğrulama (AUT, ADM-07 AC2): `x-requires-reauth` olan her uç, yeniden doğrulanmamış oturumla 401.
//  - CSRF (WEB-03): durum değiştiren her uç token'sız, başka oturumun token'ıyla, çerez-başlık uyuşmazlığında, siteler
//    arası ve yabancı ya da eksik Origin'le 403.
//  - Girdi (INP-01, INP-04): bilinmeyen gövde alanı her uçta 422; bozuk yol kimliği, NUL ve eşsiz vekil karakter 5xx üretmez.
//  - Oturum ve rol iptali (SES-02, SES-04): alınan rol ve kapatılan oturum bir sonraki istekte geçersiz.
//  - Önbellek (AZ-03): oturumlu her okuma `private, no-store`.
//
// Her ret senaryosunda HTTP kodu + problem kodu + veritabanı yan etkisi birlikte denetlenir. Olumlu kontrol: aynı istek
// izinli rolle gönderilince kapıyı geçer (bilinmeyen sorgu parametresi yüzünden 422; işlem çalışmaz, yan etki kalmaz).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminOperations, type OperationMeta } from '@travel/contract/operations';
import pg from 'pg';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { ADMIN_CSRF_COOKIE, ADMIN_SESSION_COOKIE } from '../src/platform/admin-access.js';
import { CSRF_HEADER } from '../src/platform/csrf.js';
import { DEFAULT_POLICIES } from '../src/platform/rate-limit.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec } from './support/openapi.js';
import { appRoutes } from './support/routes.js';

type Json = Record<string, unknown>;
interface Route { key: string; method: string; path: string; op: OperationMeta }
interface Row { route: string; status: number; code: string | undefined }

const ROLES = ['ops_editor', 'ops_verifier', 'moderator', 'support', 'admin'] as const;
type Role = (typeof ROLES)[number] | 'rolsuz';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const PASSWORD = 'sabah yedide göl kenarında';
const run = Date.now().toString(36);
const spec = loadSpec('43-openapi-admin.yaml');
const { call, signIn, csrf } = adminHttp(() => base);

let app: NestExpressApplication | undefined;
let base = '';
let owner: pg.Client;
let routes: Route[] = [];
const people = {} as Record<Role, { client: Client; id: string }>;
/** Yol parametresi → gerçek kayıt (tesis ve alt öğeleri). */
const ids: Record<string, string> = {};

/** Yeni oturum; `people` içindekiyle aynı hesap değildir. */
async function person(label: string, role: Role): Promise<{ client: Client; id: string }> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  if (role !== 'rolsuz') {
    await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  }
  await csrf(client);
  return { client, id: me.id };
}

// ---- İstek üretimi ----

const operation = (r: Route): Json => ((spec.paths as Record<string, Record<string, Json>>)[r.path]?.[r.method.toLowerCase()] ?? {});

/** Sözleşmedeki istek örneği; gövdesi olmayan uçta `undefined`. */
function example(r: Route): Json | undefined {
  const json = ((operation(r).requestBody as Json | undefined)?.content as Record<string, Json> | undefined)?.['application/json'];
  if (json === undefined) return undefined;
  const first = Object.values((json.examples ?? {}) as Record<string, { value: unknown }>)[0]?.value;
  return structuredClone(json.example ?? first) as Json;
}

function path(r: Route, known: Record<string, string> = {}): string {
  return r.path.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => known[name] ?? (name === 'provider' ? 'google' : name === 'queue' ? 'retention' : uuidv7()));
}

function headersFor(client: Client | null, extra: Record<string, string | null>): Record<string, string | null> {
  return client === null ? extra : { [CSRF_HEADER]: client.csrf ?? null, ...extra };
}

/** Çerez kavanozunu değiştirmeden gönderir: matris oturumu düşürmez. */
function send(r: Route, client: Client | null, opts: { query?: string; body?: unknown; extra?: Record<string, string | null>; known?: Record<string, string>; raw?: string } = {}): Promise<Res<Problem>> {
  const copy: Client | null = client === null ? null : { jar: new Map(client.jar) };
  // Anahtarı zorunlu uç, anahtarı gövdeden önce arar (BUS-04); matris öteki kapıları dener.
  const own = { ...(r.op.idempotency === 'required' ? { 'idempotency-key': uuidv7() } : {}), ...opts.extra };
  const extra = r.method === 'GET' ? own : headersFor(client, own);
  return call<Problem>(r.method, `${opts.raw ?? path(r, opts.known)}${opts.query ?? ''}`, copy, opts.body, extra);
}

// ---- Yan etki özeti ----

/** Her tablonun içerik özeti; ret olayı ve son görülme anı dışarıda. */
const IGNORED = new Set(['platform.security_event']);
let snapshotSql = '';

async function prepareSnapshot(): Promise<void> {
  const tables = await asOwner<{ t: string }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'ext', 'public', 'migrations', 'geo') AND n.nspname NOT LIKE 'pg\\_%' ORDER BY 1`,
  );
  snapshotSql = tables.filter((x) => !IGNORED.has(x.t)).map(({ t }) =>
    `SELECT '${t}' AS t, md5(coalesce(string_agg(j, '|' ORDER BY j), '')) AS h
       FROM (SELECT (to_jsonb(x)${t === 'identity.admin_session' ? " - 'last_seen_at' - 'idle_expires_at'" : ''})::text AS j FROM ${t} x) s`).join('\nUNION ALL\n');
}
async function snapshot(): Promise<Map<string, string>> {
  // sast-ignore: ts-query-template — tablo adları katalogdan, `format('%I')` ile tırnaklı; istek verisi yok (yalnız test).
  const { rows } = await owner.query<{ t: string; h: string }>(snapshotSql);
  return new Map(rows.map((r) => [r.t, r.h]));
}
/** İş bitince hiçbir tablonun değişmediğini denetler. */
async function unchanged(work: () => Promise<void>): Promise<void> {
  const a = await snapshot();
  await work();
  const b = await snapshot();
  assert.deepEqual([...a.keys()].filter((t) => a.get(t) !== b.get(t)), [], 'değişen tablolar');
}

/** Rotaları sınırlı paralellikle dener; her satır beklenenle karşılaştırılır, ilk hatada durulmaz. */
async function each<T>(list: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...list];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  }));
}
const wrong = (rows: Row[], status: number, code: string): string[] =>
  rows.filter((r) => r.status !== status || r.code !== code).map((r) => `${r.route} → ${r.status} ${r.code ?? ''}`).sort();

const signedIn = (): Route[] => routes.filter((r) => r.op.identity === 'admin');
const allowed = (r: Route, role: Role): boolean =>
  role === 'rolsuz' ? r.op.adminAllowRoleless === true : (r.op.adminRoles ?? []).some((x) => x === role);
/** Bu ucu çağırabilen ilk rol. */
const legit = (r: Route): Client => people[ROLES.find((role) => allowed(r, role)) ?? 'admin'].client;

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-mat-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    // Matris binlerce istek atar: bütün hız sınıfları bu test için yükseltilir (yalnız ci/local profilinde mümkün).
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(Object.keys(DEFAULT_POLICIES).map((k) => [k, [{ limit: 100_000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  owner = new pg.Client({ connectionString: testUrls().migrator, application_name: 'travel-admin-matrix' });
  await owner.connect();
  await prepareSnapshot();

  const ops = adminOperations as Record<string, OperationMeta>;
  routes = appRoutes(app).filter((k) => k.includes(' /admin/v1/')).map((key) => {
    const [method, p] = key.split(' ') as [string, string];
    const op = ops[key];
    if (op === undefined) throw new Error(`sözleşmede olmayan rota: ${key}`);
    return { key, method, path: p, op };
  });
  for (const role of ['rolsuz', ...ROLES] as const) people[role] = await person(`mat-${role.replace('_', '')}`, role);

  // Gerçek tesis ve alt öğeleri: girdi denemeleri kaydın yokluğuna (404) değil doğrulamaya takılsın.
  const editor = people.ops_editor.client;
  const make = async (p: string, body: unknown): Promise<string> => {
    const r = await call<{ id: string } & Problem>('POST', `/admin/v1/${p}`, editor, body);
    assert.equal(r.status, 201, `${p}: ${JSON.stringify(r.body)}`);
    return r.body.id;
  };
  const [region] = await asOwner<{ id: string }>(
    `INSERT INTO catalog.region (slug, name, status, centroid, boundary)
     VALUES ($1, $2, 'hidden', ST_SetSRID(ST_MakePoint(30.2, 40.7), 4326)::geography, ST_Multi(ST_MakeEnvelope(30.0, 40.5, 30.4, 40.9, 4326))::geography) RETURNING id`,
    [`matris-${run}`, `Matris Bölgesi ${run}`]);
  const [district] = await asOwner<{ id: string }>('SELECT id FROM geo.v_district ORDER BY id LIMIT 1');
  const observedAt = new Date(Date.now() - 60_000).toISOString();
  const source = { source: 'phone', observedAt };
  ids.placeId = await make('places', {
    regionId: region?.id, category: 'accommodation', subtype: 'bungalow', name: `Matris Evi ${run}`, location: { lat: 40.7, lon: 30.2 }, districtId: district?.id,
    sources: { '/name': source, '/location': source, '/district': source },
  });
  ids.unitId = await make(`places/${ids.placeId}/units`, { name: 'Bungalov', unitType: 'bungalow', capacityAdults: 2, capacityChildren: 0, count: 2, source });
  ids.contactChannelId = await make(`places/${ids.placeId}/contact-channels`, { type: 'phone', value: '0264 000 00 00', verifiedAt: observedAt });
});

after(async () => {
  await app?.close();
  await owner?.end();
  if (ids.placeId !== undefined) await asOwner(`UPDATE catalog.place SET status = 'archived', archived_at = now() WHERE id = $1`, [ids.placeId]).catch(() => undefined);
});

test('kimliksiz: oturum isteyen her uç çerezsiz ve sahte çerezle 401, Bearer ile 400; yan etki yok (AZ-01, SES-01)', async () => {
  assert.ok(signedIn().length >= 70, `uç sayısı ${signedIn().length}`);
  const none: Row[] = [];
  const fake: Row[] = [];
  const bearer: Row[] = [];
  await unchanged(() => each(signedIn(), async (r) => {
    const push = (to: Row[], x: Res<Problem>): void => void to.push({ route: r.key, status: x.status, code: x.body.code });
    push(none, await send(r, null));
    push(fake, await send(r, { jar: new Map([[ADMIN_SESSION_COOKIE, 'A'.repeat(43)]]) }));
    push(bearer, await send(r, legit(r), { extra: { authorization: `Bearer ${'A'.repeat(43)}` } }));
  }));
  assert.deepEqual(wrong(none, 401, 'unauthenticated'), []);
  assert.deepEqual(wrong(fake, 401, 'unauthenticated'), []);
  assert.deepEqual(wrong(bearer, 400, 'ambiguous-credentials'), []);
});

// Rol matrisinden önce: o test pencereyi açar ve oturum anları geri alınamaz.
test('yeniden doğrulama isteyen her uç, son beş dakikada doğrulanmamış oturumla 401; yan etki yok (ADM-07 AC2)', async () => {
  const list = signedIn().filter((r) => r.op.requiresReauth === true);
  assert.ok(list.length >= 8, `uç sayısı ${list.length}`);
  const never: Row[] = [];
  const tables = unchanged(() => each(list, async (r) => {
    const x = await send(r, legit(r), { body: example(r) });
    never.push({ route: r.key, status: x.status, code: x.body.code });
  }));
  await tables.catch(() => undefined);
  assert.deepEqual(wrong(never, 401, 'reauth-required'), []);
  await tables;
});

test('rol matrisi: her uç × rolsüz ve beş rol; sözleşme dışı rol 403, izinli rol kapıyı geçer; yan etki yok (AZ-02, AZ-05)', async () => {
  // Bütün oturumlar yeni doğrulanmış sayılır: ret yalnız rolden gelsin.
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL', [Object.values(people).map((p) => p.id)]);
  const denied: Row[] = [];
  const passed: Row[] = [];
  const pairs = signedIn().flatMap((r) => (['rolsuz', ...ROLES] as const).map((role) => ({ r, role })));
  await unchanged(() => each(pairs, async ({ r, role }) => {
    const x = await send(r, people[role].client, { query: '?bilinmeyen=1' });
    (allowed(r, role) ? passed : denied).push({ route: `${r.key} (${role})`, status: x.status, code: x.body.code });
  }));
  assert.ok(denied.length > 200 && passed.length > 100, `${denied.length} ret, ${passed.length} izin`);
  assert.deepEqual(wrong(denied, 403, 'forbidden'), []);
  assert.deepEqual(wrong(passed, 422, 'validation-failed'), []);
});

test('CSRF: durum değiştiren her uç altı saldırı biçiminde 403; oturum öncesi uçlar yabancı Origin ile 403; yan etki yok (WEB-03)', async () => {
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL', [Object.values(people).map((p) => p.id)]);
  const rows: Row[] = [];
  const unsafe = signedIn().filter((r) => UNSAFE.has(r.method));
  assert.ok(unsafe.length >= 40, `uç sayısı ${unsafe.length}`);
  await unchanged(() => each(unsafe, async (r) => {
    const mine = legit(r);
    const other = people.rolsuz.client;
    const swapped: Client = { jar: new Map(mine.jar), csrf: other.csrf };
    swapped.jar.set(ADMIN_CSRF_COOKIE, other.jar.get(ADMIN_CSRF_COOKIE) ?? '');
    const attacks: [string, Client, Record<string, string | null>][] = [
      ['token yok', mine, { [CSRF_HEADER]: null }],
      ['başka oturumun token\'ı', swapped, {}],
      ['çerez ≠ başlık', mine, { [CSRF_HEADER]: other.csrf ?? '' }],
      ['siteler arası', mine, { 'sec-fetch-site': 'cross-site' }],
      ['yabancı Origin', mine, { origin: 'https://saldirgan.example' }],
      ['Origin yok', mine, { origin: null }],
    ];
    for (const [name, client, extra] of attacks) {
      const x = await send(r, client, { extra, query: '?bilinmeyen=1' });
      rows.push({ route: `${r.key} (${name})`, status: x.status, code: x.body.code });
    }
  }));
  const open = routes.filter((r) => r.op.identity === 'admin-pre-sso' && UNSAFE.has(r.method) && r.op.crossSiteCallback !== true);
  assert.ok(open.length >= 10, `oturum öncesi uç ${open.length}`);
  await unchanged(() => each(open, async (r) => {
    for (const [name, extra] of [['yabancı Origin', { origin: 'https://saldirgan.example' }], ['Origin yok', { origin: null }], ['siteler arası', { 'sec-fetch-site': 'cross-site' }]] as const) {
      const x = await send(r, null, { body: example(r), extra });
      rows.push({ route: `${r.key} (${name})`, status: x.status, code: x.body.code });
    }
  }));
  assert.deepEqual(wrong(rows, 403, 'csrf-failed'), []);
});

test('girdi: bilinmeyen alan her gövdede 422; bozuk yol kimliği, NUL ve eşsiz vekil karakter hiçbir uçta 5xx üretmez (INP-01, INP-04, API-02)', async () => {
  const unknown: Row[] = [];
  const broken: string[] = [];
  const bodies = signedIn().filter((r) => example(r) !== undefined);
  assert.ok(bodies.length >= 25, `gövdeli uç ${bodies.length}`);
  await unchanged(async () => {
    await each(bodies, async (r) => {
      const x = await send(r, legit(r), { body: { ...example(r), bilinmeyen: 1 }, known: ids });
      unknown.push({ route: r.key, status: x.status, code: x.body.code });
    });
    await each(signedIn().filter((r) => r.path.includes('{')), async (r) => {
      for (const bad of ["x'--", '%00', '..%2f..%2fetc', '%F0%9F%98%80', '0'.repeat(300), '00000000-0000-0000-0000-000000000000']) {
        const x = await send(r, legit(r), { raw: r.path.replace(/\{[A-Za-z]+\}/g, bad), body: example(r) });
        if (x.status < 400 || x.status >= 500) broken.push(`${r.key} [${bad.slice(0, 20)}] → ${x.status}`);
      }
    });
  });
  assert.deepEqual(wrong(unknown, 422, 'validation-failed'), []);
  // Gövdedeki her metin alanı sırayla bozulur; gerçek tesis ve alt öğe kimlikleriyle. PostgreSQL'in saklayamadığı metin (NUL,
  // eşsiz vekil karakter) hiçbir uçta işleme ulaşmaz: gövdesi okunan her uç 422 verir. Giriş öncesi uçlar da listededir.
  await each(routes.filter((r) => example(r) !== undefined), async (r) => {
    const sample = example(r);
    if (sample === undefined) return;
    const who = r.op.identity === 'admin' ? legit(r) : null;
    for (const at of textLeaves(sample)) {
      for (const bad of ['a\u0000b', 'a\ud800b', '\u202eters']) {
        const x = await send(r, who, { body: replaced(sample, at, bad), known: ids });
        const refused = bad.startsWith('a') ? x.status === 422 && x.body.code === 'validation-failed' : x.status < 500;
        if (!refused) broken.push(`${r.key} ${at.join('/')} ${JSON.stringify(bad)} → ${x.status} ${x.body.code ?? ''}`);
      }
    }
  });
  // Sorgu parametresi: sözleşmedeki her parametre NUL ile gönderilir.
  await each(signedIn().filter((r) => r.method === 'GET'), async (r) => {
    for (const name of queryNames(r)) {
      const x = await send(r, legit(r), { query: `?${name}=a%00b`, known: ids });
      if (x.status !== 422 || x.body.code !== 'validation-failed') broken.push(`${r.key}?${name} NUL → ${x.status} ${x.body.code ?? ''}`);
    }
  });
  assert.deepEqual(broken.sort(), []);
});

test('oturumlu her okuma `private, no-store` ve 5xx yok (AZ-03)', async () => {
  const bad: string[] = [];
  await each(signedIn().filter((r) => r.method === 'GET'), async (r) => {
    const x = await send(r, legit(r), { known: ids });
    const cache = x.headers.get('cache-control') ?? '';
    if (x.status >= 500 || (x.status < 300 && !(cache.includes('private') && cache.includes('no-store')))) bad.push(`${r.key} → ${x.status} ${cache}`);
  });
  assert.deepEqual(bad.sort(), []);
});

test('iptal: alınan rol ve kapatılan oturum bir sonraki istekte geçersiz, bütün uçlarda (SES-02, SES-04, AZ-05)', async () => {
  const lost = await person('mat-alinan', 'admin');
  const closed = await person('mat-kapali', 'admin');
  const mine = signedIn().filter((r) => allowed(r, 'admin'));
  // Rol geri alınınca açık oturum da kapanır: eski yetki de, rolsüz kişi olarak devam eden oturum da kalmaz.
  await asOwner('UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = $1', [lost.id]);
  const old: Client = { jar: new Map(closed.client.jar), csrf: closed.client.csrf };
  assert.equal((await call('POST', '/admin/v1/auth/logout', closed.client)).status, 204);
  const demoted: Row[] = [];
  const gone: Row[] = [];
  await unchanged(() => each(mine, async (r) => {
    const a = await send(r, lost.client, { query: '?bilinmeyen=1' });
    demoted.push({ route: r.key, status: a.status, code: a.body.code });
    const b = await send(r, old, { query: '?bilinmeyen=1' });
    gone.push({ route: r.key, status: b.status, code: b.body.code });
  }));
  assert.deepEqual(wrong(demoted, 401, 'unauthenticated'), []);
  assert.deepEqual(wrong(gone, 401, 'unauthenticated'), []);
});

/** Gövdedeki metin değerlerinin yolları. */
function textLeaves(node: unknown, at: string[] = []): string[][] {
  if (typeof node === 'string') return [at];
  if (node === null || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => textLeaves(v, [...at, k]));
}
function replaced(body: Json, at: string[], value: string): Json {
  const copy = structuredClone(body);
  let node = copy;
  for (const k of at.slice(0, -1)) node = node[k] as Json;
  node[at.at(-1) as string] = value;
  return copy;
}

/** Sözleşmedeki sorgu parametrelerinin adları. */
function queryNames(r: Route): string[] {
  const parameters = (operation(r).parameters ?? []) as (Json & { $ref?: string })[];
  return parameters.map((p) => (p.$ref === undefined ? p : (((spec.components as Json).parameters as Record<string, Json>)[p.$ref.split('/').at(-1) ?? ''] ?? {})))
    .filter((p) => p.in === 'query').map((p) => String(p.name));
}
