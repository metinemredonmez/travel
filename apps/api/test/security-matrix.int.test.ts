// SEC-1: P0 çapraz test seti (40 §14.1, §17.1 aşama 8; 50-roadmap SEC-1). Hikâye testleri her ucu kendi
// senaryosuyla dener; bu dosya aynı kuralları uygulamanın gerçek rota tablosundaki BÜTÜN uçlarda dener. Yeni bir
// uç eklendiğinde ayrıca test yazılmasa da buradaki matrise kendiliğinden girer.
//
//  - Kimliksiz ret (AZ-01, SES-01): korunan her uç çerezsiz, sahte çerezle ve sahte Bearer'la 401.
//  - Misafir oturumu hesap uçlarına giremez (`user` kimliği; 43-api §3).
//  - CSRF (WEB-03): durum değiştiren her uç token'sız, başka oturumun token'ıyla, çerez-başlık uyuşmazlığında,
//    siteler arası Fetch Metadata'yla ve yabancı Origin'le 403; her ret güvenlik olayı yazar.
//  - BOLA (AZ-01): plan dışı kullanıcı plan kapsamlı her uçta 404; başka planın alt kaynağı (oylama, kalem, masraf,
//    üye, davet) kendi planının yolundan da 404; başka kullanıcının kayıtlı noktası ve cihazı 404.
//  - BFLA (AZ-02): rolü yetmeyen üye ve misafir organizatör uçlarında 403.
//  - Tekrar ve çift işlem (BUS-02): Idempotency-Key zorunlu her uç anahtarsız 400.
//  - Oturum iptali (SES-04): çıkış yapılan oturum hiçbir okuma ucunda geçmez.
//  - Log redaksiyonu (LOG-02): matris boyunca hiçbir oturum, CSRF ya da davet token'ı ve e-posta loga yazılmaz.
//  - Dışa çıkış (EXT-01): matris boyunca uygulama loopback dışına istek atmaz.
//
// Her ret senaryosunda HTTP kodu + problem kodu + veritabanı yan etkisi birlikte denetlenir (40 §17.1 aşama 8):
// uygulama şemalarındaki her tablonun içerik özeti istekten önce ve sonra aynıdır. Gerçek PostgreSQL + Valkey.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { clientOperations, type OperationMeta } from '@travel/contract/operations';
import { Redis } from 'ioredis';
import pg from 'pg';
import { Sessions } from '../src/modules/identity/sessions.js';
import { GUEST_COOKIE, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DEFAULT_POLICIES } from '../src/platform/rate-limit.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec } from './support/openapi.js';
import { appRoutes } from './support/routes.js';

type Json = Record<string, unknown>;
interface Client {
  jar: Map<string, string>;
}
interface Res {
  status: number;
  body: { code?: string } & Json;
  headers: Headers;
}
interface Route {
  key: string;
  method: string;
  path: string;
  op: OperationMeta;
}

const ORIGIN = 'http://127.0.0.1:3000';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const run = Date.now().toString(36);
const spec = loadSpec('43-openapi.yaml');
const nativeFetch = globalThis.fetch;

let app: NestExpressApplication;
let base = '';
let notice = '';
let routes: Route[] = [];
const egress: string[] = [];
const logged: string[] = [];
/** Loglarda görünmemesi gereken değerler (oturum, CSRF ve davet token'ları, e-postalar). */
const secrets = new Set<string>();

const org: Client = { jar: new Map() };
const member: Client = { jar: new Map() };
const guest: Client = { jar: new Map() };
const outsider: Client = { jar: new Map() };
let tripId = '';
let outsiderTripId = '';
let orgSessionId = '';
/** Plan T'deki gerçek alt kaynak kimlikleri: yol parametresi → değer (rota ailesine göre). */
const ids: Record<string, string> = {};

const key = (): string => `k-${uuidv7()}`;
const email = (label: string): string => `matris.${label}.${run}@example.test`;

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else {
      client.jar.set(name, value);
      secrets.add(value);
    }
  }
}

interface CallOpts {
  client?: Client | null;
  body?: unknown;
  headers?: Record<string, string>;
  /** CSRF başlığını otomatik ekleme (CSRF matrisi kendisi yazar). */
  noCsrf?: boolean;
  /** Çerez kavanozunu yanıtla güncelleme. */
  keepJar?: boolean;
}

async function call(method: string, path: string, opts: CallOpts = {}): Promise<Res> {
  const headers: Record<string, string> = { origin: ORIGIN, ...opts.headers };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const client = opts.client ?? null;
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (UNSAFE.has(method) && csrf !== undefined && !opts.noCsrf && headers[CSRF_HEADER] === undefined) headers[CSRF_HEADER] = csrf;
  }
  for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
  const res = await nativeFetch(`${base}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    redirect: 'manual',
  });
  const text = await res.text();
  if (client && !opts.keepJar) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: parse(text), headers: res.headers };
}

function parse(text: string): Res['body'] {
  try {
    return (text ? JSON.parse(text) : {}) as Res['body'];
  } catch {
    return { raw: text };
  }
}

const sessionIds = new Map<Client, string>();

async function newUser(label: string, name: string): Promise<{ client: Client; id: string }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [email(label), name],
  );
  if (!u) throw new Error('kullanıcı yok');
  secrets.add(email(label));
  return { client: await login(u.id), id: u.id };
}

/** Kodla giriş yerine doğrudan oturum (doğrulama anı şimdi). */
async function login(userId: string): Promise<Client> {
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, userId, undefined, { authenticated: true }));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  secrets.add(s.token);
  secrets.add(csrf);
  const client = { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) };
  sessionIds.set(client, s.id);
  return client;
}

/** Spec'teki istek örneği (49 gövdenin hepsinde var); BodyGuard'ı geçer ki ret sebebi kuralın kendisi olsun. */
function example(r: Route): unknown {
  const paths = spec.paths as Record<string, Record<string, Json>>;
  const op = paths[r.path]?.[r.method.toLowerCase()];
  const content = (op?.requestBody as Json | undefined)?.content as Record<string, Json> | undefined;
  const json = content?.['application/json'];
  if (!json) return undefined;
  if (json.example !== undefined) return structuredClone(json.example);
  const first = Object.values((json.examples ?? {}) as Record<string, { value: unknown }>)[0];
  return structuredClone(first?.value);
}

/** Spec'te zorunlu sorgu parametreleri (ör. silmede `version`): örnek, varsayılan ya da alt sınır. */
function query(r: Route): string {
  const paths = spec.paths as Record<string, Record<string, Json>>;
  const components = (spec.components as Json).parameters as Record<string, Json>;
  const params = ((paths[r.path]?.[r.method.toLowerCase()]?.parameters ?? []) as Json[]).map((p) =>
    typeof p.$ref === 'string' ? (components[p.$ref.split('/').pop() as string] as Json) : p,
  );
  const pairs = params
    .filter((p) => p.in === 'query' && p.required === true)
    .map((p) => {
      const schema = (p.schema ?? {}) as Json;
      // Sorgu parametresi örnekleri yalın değerdir (sayı, metin, enum).
      const value = (p.example ?? schema.example ?? schema.default ?? (schema.enum as unknown[] | undefined)?.[0] ?? schema.minimum ?? 1) as
        | string
        | number
        | boolean;
      const text = String(value);
      return `${encodeURIComponent(p.name as string)}=${encodeURIComponent(text)}`;
    });
  return pairs.length === 0 ? '' : `?${pairs.join('&')}`;
}

/** Yol şablonunu doldurur: `{tripId}` verilen plan; diğer parametreler bilinen gerçek kimlik ya da rastgele. */
function fill(r: Route, trip: string, known: Record<string, string> = {}): string {
  return fillPath(r, trip, known) + query(r);
}

function fillPath(r: Route, trip: string, known: Record<string, string>): string {
  return r.path.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => {
    if (name === 'tripId') return trip;
    const family = `${name}@${familyOf(r.path)}`;
    if (known[family] !== undefined) return known[family];
    if (known[name] !== undefined) return known[name];
    if (name === 'provider') return 'google';
    if (name === 'token' || name === 'exportToken') return 'x'.repeat(43);
    return uuidv7();
  });
}

/** `{itemId}` üç ailede ortak: manuel kalem, program kalemi, liste kalemi. */
function familyOf(path: string): string {
  const m = /\/(manual-items|itinerary-items|checklist-items)\//.exec(path);
  return m?.[1] ?? '';
}

function withBody(r: Route): { body?: unknown } {
  const b = example(r);
  return b === undefined ? {} : { body: b };
}

// --- Yan etki özeti -------------------------------------------------------------------------------------------
// Uygulama şemalarındaki her tablonun içerik özeti. Okumanın kendisinin değiştirdiği alanlar dışarıda: oturumun
// son görülme anı (dakikada bir dokunulur). Güvenlik olayı tablosu ayrıca sayılır (ret olayının kanıtı).
const IGNORE_TABLES = new Set(['platform.security_event']);
const IGNORE_COLUMNS: Record<string, string[]> = { 'identity.session': ['last_seen_at'] };
let snapshotSql = '';
/** Özet ve olay sayımı için tek sahip bağlantısı (her sorguda yeni bağlantı açılmaz). */
let owner: pg.Client;

/** Tek sorgu: her tablo için satırların (yok sayılan sütunlar çıkarılmış) sıralı JSON metninin özeti. */
function buildSnapshotSql(tables: string[]): string {
  // Tablo adları katalogdan gelir ve tırnaklanır; yok sayılan sütun adları sabit listeden, literal olarak.
  return tables
    .map((t) => {
      const [schema, name] = t.split('.') as [string, string];
      const drop = (IGNORE_COLUMNS[t] ?? []).map((c) => ` - '${c}'`).join('');
      return `SELECT '${t}' AS t, md5(coalesce(string_agg(j, '|' ORDER BY j), '')) AS h FROM (SELECT (to_jsonb(x)${drop})::text AS j FROM ${quote(schema)}.${quote(name)} x) s`;
    })
    .join('\nUNION ALL\n');
}

async function snapshot(): Promise<Map<string, string>> {
  // sast-ignore: ts-query-template — tablo adları katalogdan, tırnaklı; istek verisi yok (yalnız test).
  const { rows } = await owner.query<{ t: string; h: string }>(snapshotSql);
  return new Map(rows.map((r) => [r.t, r.h]));
}

function quote(ident: string): string {
  return `"${ident.replaceAll('"', '""')}"`;
}

function changed(a: Map<string, string>, b: Map<string, string>): string[] {
  return [...a.keys()].filter((t) => a.get(t) !== b.get(t));
}

async function csrfEvents(): Promise<number> {
  const { rows } = await owner.query<{ n: string }>("SELECT count(*)::text AS n FROM platform.security_event WHERE event_type = 'auth.csrf.rejected'");
  return Number(rows[0]?.n ?? 0);
}

/** Her satır: rota, beklenen ve gelen. Hepsi birden raporlanır; ilk hatada durulmaz. */
function mismatches(rows: { route: string; status: number; code: string | undefined }[], status: number, code: string): string[] {
  return rows.filter((r) => r.status !== status || r.code !== code).map((r) => `${r.route} → ${r.status} ${r.code ?? ''}`);
}

before(async () => {
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  await migrateTestDb();
  owner = new pg.Client({ connectionString: testUrls().migrator, application_name: 'travel-security-matrix' });
  await owner.connect();
  // Matris yüzlerce istek atar: bütün hız sınıfları bu test için yükseltilir (yalnız ci/local profilinde mümkün).
  const high = Object.fromEntries(Object.keys(DEFAULT_POLICIES).map((c) => [c, [{ limit: 100_000, windowSeconds: 60 }]]));
  useTestEnv({ RATE_LIMIT_OVERRIDES: JSON.stringify(high) });
  // Erişim satırı (rota şablonu) yalnız JSON kipte yazılır; redaksiyon denetimi onu da kapsasın.
  process.env.LOG_FORMAT = 'json';
  // Uygulamanın dışa çıkışı kaydedilir (testin kendi istekleri `nativeFetch` ile gider).
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    egress.push(new URL(input instanceof Request ? input.url : input).host);
    return nativeFetch(input, init);
  });
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream) as (chunk: unknown, ...rest: unknown[]) => boolean;
    stream.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      logged.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return write(chunk, ...rest);
    });
  }
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';

  const ops = clientOperations as Record<string, OperationMeta>;
  routes = appRoutes(app).map((k) => {
    const [method, path] = k.split(' ') as [string, string];
    const op = ops[k];
    if (!op) throw new Error(`operasyon yok: ${k}`);
    return { key: k, method, path, op };
  });

  const tableRows = await asOwner<{ t: string }>(
    `SELECT n.nspname || '.' || c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'ext', 'public', 'migrations') AND n.nspname NOT LIKE 'pg\\_%'
      ORDER BY 1`,
  );
  snapshotSql = buildSnapshotSql(tableRows.map((x) => x.t).filter((t) => !IGNORE_TABLES.has(t)));

  // Taraflar: organizatör, kayıtlı üye, misafir, plana üye olmayan kullanıcı (kendi planının organizatörü).
  const a = await newUser('org', 'Barış');
  const m = await newUser('uye', 'Deniz');
  const x = await newUser('dis', 'Can');
  org.jar = a.client.jar;
  orgSessionId = sessionIds.get(a.client) as string;
  member.jar = m.client.jar;
  outsider.jar = x.client.jar;
  const t = await call('POST', '/v1/trips', { client: org, body: { title: 'İğneada kampı' }, headers: { 'idempotency-key': key() } });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  tripId = t.body.id as string;
  const t2 = await call('POST', '/v1/trips', { client: outsider, body: { title: 'Kendi planım' }, headers: { 'idempotency-key': key() } });
  assert.equal(t2.status, 201, JSON.stringify(t2.body));
  outsiderTripId = t2.body.id as string;

  const inv = await call('POST', `/v1/trips/${tripId}/invites`, { client: org, body: { maxUses: 10 }, headers: { 'idempotency-key': key() } });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const token = inv.body.token as string;
  secrets.add(token);
  ids.inviteId = inv.body.id as string;
  const g = await call('POST', `/v1/invites/${token}/join`, {
    client: guest,
    body: { displayName: 'Mert', privacyNoticeVersion: notice },
    headers: { 'idempotency-key': key() },
  });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  assert.ok(guest.jar.has(GUEST_COOKIE), 'misafir çerezi yok');
  const d = await call('POST', `/v1/invites/${token}/join`, { client: member, body: { privacyNoticeVersion: notice }, headers: { 'idempotency-key': key() } });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  ids.memberId = d.body.memberId as string;
  const [own] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [tripId]);
  const orgMemberId = own?.id as string;

  // Plan T'nin alt kaynakları (organizatör açar). Gövdeler bugüne göre üretilir; örneklerdeki tarihler eskiyebilir.
  const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const create = async (path: string, body: unknown, idem: boolean): Promise<string> => {
    const res = await call('POST', `/v1/trips/${tripId}${path}`, { client: org, body, headers: idem ? { 'idempotency-key': key() } : {} });
    assert.ok(res.status === 201 || res.status === 200, `${path}: ${res.status} ${JSON.stringify(res.body)}`);
    // Yanıt tek nesne, `{ item }` ya da `{ items: [...] }` (program ve liste kalemleri birden çok ekler).
    const items = res.body.items as Json[] | undefined;
    return (res.body.id ?? (res.body.item as Json | undefined)?.id ?? items?.[0]?.id) as string;
  };
  ids.pollId = await create(
    '/polls',
    {
      type: 'date',
      closesAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      anonymous: false,
      options: [
        { startDate: day(30), endDate: day(31) },
        { startDate: day(37), endDate: day(38) },
      ],
    },
    false,
  );
  ids['itemId@manual-items'] = await create('/cost-estimate/manual-items', { label: 'Yakıt (tahmini)', amountKurus: 240000, scope: 'shared' }, true);
  ids['itemId@itinerary-items'] = await create('/itinerary-items', { day: day(30), startTime: '09:00', title: 'Longoz yürüyüşü' }, false);
  ids['itemId@checklist-items'] = await create('/checklist-items', { name: 'Çadır', quantity: 1 }, false);
  ids.expenseId = await create(
    '/expenses',
    {
      payerMemberId: orgMemberId,
      amountKurus: 120000,
      currency: 'TRY',
      description: 'Odun',
      category: 'accommodation',
      spentOn: day(0),
      splitType: 'equal',
      shares: [{ memberId: orgMemberId }, { memberId: ids.memberId }],
    },
    true,
  );
  for (const [k, v] of Object.entries(ids)) assert.match(v, /^[0-9a-f-]{36}$/, k);

  // Saldırganın kendi planı aynı durumda olmalı ki durum kapısı (409) değil kaynağın plana bağlılığı sınansın.
  const tState = await call('GET', `/v1/trips/${tripId}`, { client: org });
  const t2State = await call('GET', `/v1/trips/${outsiderTripId}`, { client: outsider });
  if (t2State.body.status !== tState.body.status) {
    const moved = await call('POST', `/v1/trips/${outsiderTripId}/status`, {
      client: outsider,
      body: { to: tState.body.status, version: t2State.body.version },
    });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
  }

  // Kullanıcıya ait (plan dışı) kaynaklar: organizatörün kayıtlı noktası ve cihazı.
  const so = await call('POST', '/v1/me/saved-origins', { client: org, body: { label: 'Ev', origin: { lat: 40.9903, lon: 29.0287 } } });
  assert.equal(so.status, 201, JSON.stringify(so.body));
  ids.savedOriginId = so.body.id as string;
  const dev = await call('POST', '/v1/devices', { client: org, body: { platform: 'ios', pushToken: `ExponentPushToken[matris-${run}]`, appVersion: '1.0.0' } });
  assert.ok(dev.status === 201 || dev.status === 200, JSON.stringify(dev.body));
  ids.deviceId = dev.body.id as string;
});

after(async () => {
  await app?.close();
  await owner?.end();
  globalThis.fetch = nativeFetch;
  const url = process.env.VALKEY_URL_TEST;
  if (url) {
    const r = new Redis(url);
    await r.flushdb();
    r.disconnect();
  }
});

const protectedRoutes = (): Route[] => routes.filter((r) => r.op.identity === 'session' || r.op.identity === 'user');

test('korunan her uç kimliksiz, sahte çerezle ve sahte Bearer\'la 401; yan etki yok', async () => {
  const list = protectedRoutes();
  assert.ok(list.length >= 60, `korunan uç sayısı ${list.length}`);
  const before = await snapshot();
  const rows: { route: string; status: number; code: string | undefined }[] = [];
  const bearer: string[] = [];
  for (const r of list) {
    const path = fill(r, tripId, ids);
    const none = await call(r.method, path, withBody(r));
    rows.push({ route: `${r.key} (çerezsiz)`, status: none.status, code: none.body.code });
    const fake = await call(r.method, path, { ...withBody(r), client: { jar: new Map([[SESSION_COOKIE, 'sahte'], [CSRF_COOKIE, 'a.b']]) }, keepJar: true });
    rows.push({ route: `${r.key} (sahte çerez)`, status: fake.status, code: fake.body.code });
    const jwt = await call(r.method, path, { ...withBody(r), headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.e30.' } });
    rows.push({ route: `${r.key} (sahte Bearer)`, status: jwt.status, code: jwt.body.code });
    if (jwt.status === 401 && !/^Bearer/.test(jwt.headers.get('www-authenticate') ?? '')) bearer.push(r.key);
  }
  assert.deepEqual(mismatches(rows, 401, 'unauthenticated'), []);
  assert.deepEqual(bearer, [], 'WWW-Authenticate: Bearer yok');
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('çerez ve Bearer birlikte: hangisinin geçerli olduğu belirsiz, 400', async () => {
  const res = await call('GET', '/v1/me', { client: org, headers: { authorization: 'Bearer eyJhbGciOiJub25lIn0.e30.' }, keepJar: true });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'ambiguous-credentials');
});

test('misafir oturumu hesap uçlarına (`user`) giremez: 401; yan etki yok', async () => {
  const list = routes.filter((r) => r.op.identity === 'user');
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), client: guest, headers: { 'idempotency-key': key() }, keepJar: true });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 401, 'unauthenticated'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('durum değiştiren her uç CSRF denetiminden geçer: beş saldırı biçimi 403, her ret olay yazar, yan etki yok', async () => {
  const list = routes.filter((r) => UNSAFE.has(r.method) && ['session', 'user', 'optional'].includes(r.op.identity));
  assert.ok(list.length >= 40, `uç sayısı ${list.length}`);
  const valid = org.jar.get(CSRF_COOKIE) as string;
  const otherSession = outsider.jar.get(CSRF_COOKIE) as string;
  // Aynı oturum için imzası geçerli ikinci token: başlık çerezle aynı değilse yine reddedilir.
  const sibling = issueCsrfToken(process.env.CSRF_KEY as string, orgSessionId);
  const attacks: { name: string; headers: Record<string, string>; jar?: (j: Map<string, string>) => Map<string, string> }[] = [
    { name: 'token yok', headers: {} },
    { name: 'başka oturumun token\'ı', headers: { [CSRF_HEADER]: otherSession }, jar: (j) => new Map([...j, [CSRF_COOKIE, otherSession]]) },
    { name: 'çerez ≠ başlık', headers: { [CSRF_HEADER]: sibling } },
    { name: 'siteler arası', headers: { [CSRF_HEADER]: valid, 'sec-fetch-site': 'cross-site' } },
    { name: 'yabancı Origin', headers: { [CSRF_HEADER]: valid, origin: 'https://saldirgan.example' } },
  ];
  const before = await snapshot();
  const events = await csrfEvents();
  const rows = [];
  for (const r of list) {
    for (const a of attacks) {
      const client = { jar: a.jar ? a.jar(new Map(org.jar)) : new Map(org.jar) };
      const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), client, headers: { ...a.headers, 'idempotency-key': key() }, noCsrf: true, keepJar: true });
      rows.push({ route: `${r.key} (${a.name})`, status: res.status, code: res.body.code });
    }
  }
  assert.deepEqual(mismatches(rows, 403, 'csrf-failed'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
  // Olay yazımı yanıtı beklemez; kısa süre içinde hepsi yazılmış olmalı.
  const expected = events + rows.length;
  for (let i = 0; i < 50 && (await csrfEvents()) < expected; i++) await new Promise((r) => setTimeout(r, 100));
  // (olay yazımı uygulama havuzundan; sayım tek sahip bağlantısından)
  assert.equal(await csrfEvents(), expected);
});

test('kimlik uçları (OTP, OIDC) yabancı Origin ve siteler arası istekte 403', async () => {
  const list = routes.filter((r) => UNSAFE.has(r.method) && r.op.identity === 'auth');
  assert.ok(list.length >= 4);
  const rows = [];
  for (const r of list) {
    const variants: Record<string, string>[] = [{ origin: 'https://saldirgan.example' }, { 'sec-fetch-site': 'cross-site' }];
    for (const headers of variants) {
      const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), headers });
      rows.push({ route: `${r.key} ${JSON.stringify(headers)}`, status: res.status, code: res.body.code });
    }
  }
  assert.deepEqual(mismatches(rows, 403, 'csrf-failed'), []);
});

test('BOLA: plan dışı kullanıcı plan kapsamlı her uçta 404 (gerçek alt kaynak kimlikleriyle); yan etki yok', async () => {
  const list = routes.filter((r) => r.path.includes('{tripId}') && r.op.identity !== 'public');
  assert.ok(list.length >= 45, `uç sayısı ${list.length}`);
  // Olumlu kontrol: organizatör aynı okuma uçlarına erişir (404 kuralın kendisinden geliyor, kimlikten değil).
  // Ödeme bilgisi girilmemiş üyede 404 tasarım gereği (ayrıntı yok); olumlu kontrol dışında.
  for (const r of list.filter((x) => x.method === 'GET' && !x.path.endsWith('/payout-info'))) {
    const ok = await call('GET', fill(r, tripId, ids), { client: org });
    assert.notEqual(ok.status, 404, `${r.key}: organizatör 404 aldı`);
  }
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), client: outsider, headers: { 'idempotency-key': key() } });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 404, 'not-found'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('çapraz plan IDOR: kendi planının yolundan başka planın alt kaynağı 404; yan etki yok', async () => {
  // Saldırgan kendi planında organizatör: rol ve durum kapıları geçer, yalnız kaynağın plana bağlılığı sınanır.
  const list = routes.filter((r) => r.path.includes('{tripId}') && /\{(?!tripId)[A-Za-z]+\}/.test(r.path) && r.op.identity !== 'public')
    .filter((r) => !r.path.includes('{transferId}') && !r.path.includes('{requestId}'));
  assert.ok(list.length >= 15, `uç sayısı ${list.length}`);
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fill(r, outsiderTripId, ids), { ...withBody(r), client: outsider, headers: { 'idempotency-key': key() } });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 404, 'not-found'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('BOLA: başka kullanıcının kayıtlı noktası ve cihazı silinemez (404); yan etki yok', async () => {
  const before = await snapshot();
  const a = await call('DELETE', `/v1/me/saved-origins/${ids.savedOriginId}`, { client: outsider });
  const b = await call('DELETE', `/v1/devices/${ids.deviceId}`, { client: outsider });
  assert.deepEqual([a.status, a.body.code, b.status, b.body.code], [404, 'not-found', 404, 'not-found']);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('BFLA: organizatör uçlarında kayıtlı üye ve misafir 403; yan etki yok', async () => {
  const forMember = routes.filter((r) => r.op.tripRoles !== undefined && !r.op.tripRoles.includes('member'));
  const forGuest = routes.filter((r) => r.op.tripRoles !== undefined && !r.op.tripRoles.includes('guest'));
  assert.ok(forMember.length >= 10, `uç sayısı ${forMember.length}`);
  const before = await snapshot();
  const rows = [];
  for (const [who, client, list] of [['üye', member, forMember], ['misafir', guest, forGuest]] as const) {
    for (const r of list) {
      const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), client, headers: { 'idempotency-key': key() }, keepJar: true });
      rows.push({ route: `${r.key} (${who})`, status: res.status, code: res.body.code });
    }
  }
  assert.deepEqual(mismatches(rows, 403, 'forbidden'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('Idempotency-Key zorunlu her uç anahtarsız 400; yan etki yok', async () => {
  const list = routes.filter((r) => r.op.idempotency === 'required');
  assert.ok(list.length >= 10, `uç sayısı ${list.length}`);
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fill(r, tripId, ids), { ...withBody(r), client: org, keepJar: true });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 400, 'idempotency-key-missing'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

/** İstek gövdesi şemasının üst düzey zorunlu alanları (`$ref` bir kez çözülür; oneOf/allOf'ta boş). */
function requiredOf(r: Route): string[] {
  const paths = spec.paths as Record<string, Record<string, Json>>;
  const content = (paths[r.path]?.[r.method.toLowerCase()]?.requestBody as Json | undefined)?.content as Record<string, Json> | undefined;
  let schema = (content?.['application/json']?.schema ?? {}) as Json;
  if (typeof schema.$ref === 'string') schema = ((spec.components as Json).schemas as Record<string, Json>)[schema.$ref.split('/').pop() as string] ?? {};
  return Array.isArray(schema.required) ? (schema.required as string[]) : [];
}

test('INP-01: spec örneklerinden türetilen bozuk gövdeler (bilinmeyen alan, yanlış tür, eksik zorunlu alan) her uçta 422; yan etki yok', async () => {
  const list = routes.filter((r) => {
    const b = example(r);
    return b !== null && typeof b === 'object' && !Array.isArray(b);
  });
  assert.ok(list.length >= 45, `gövdeli uç sayısı ${list.length}`);
  const before = await snapshot();
  const rows: { route: string; status: number; code: string | undefined }[] = [];
  const send = async (r: Route, label: string, body: unknown): Promise<void> => {
    const res = await call(r.method, fill(r, tripId, ids), { client: org, body, keepJar: true, headers: { 'idempotency-key': key() } });
    rows.push({ route: `${r.key} [${label}]`, status: res.status, code: res.body.code });
  };
  for (const r of list) {
    const valid = example(r) as Json;
    await send(r, 'bilinmeyen alan', { ...valid, __fuzz: true });
    for (const field of Object.keys(valid)) {
      const value = valid[field];
      // Tür değişimi: yalın değere nesne, nesne ve diziye sayı (gövde doğrulayıcısı tür zorlamaz).
      await send(r, `tür:${field}`, { ...valid, [field]: value !== null && typeof value === 'object' ? 12345 : { __fuzz: true } });
    }
    for (const field of requiredOf(r)) {
      const rest = { ...valid };
      delete rest[field];
      await send(r, `eksik:${field}`, rest);
    }
  }
  assert.ok(rows.length >= 150, `istek sayısı ${rows.length}`);
  assert.deepEqual(mismatches(rows, 422, 'validation-failed'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('INP-04: aşırı büyük, aşırı derin ve bozuk gövde 4xx problem+json; 500 yok, yan etki yok', async () => {
  const raw = async (text: string): Promise<Res & { type: string | null }> => {
    const headers: Record<string, string> = {
      origin: ORIGIN,
      'content-type': 'application/json',
      'idempotency-key': key(),
      cookie: [...org.jar].map(([k, v]) => `${k}=${v}`).join('; '),
      [CSRF_HEADER]: org.jar.get(CSRF_COOKIE) ?? '',
    };
    const res = await nativeFetch(`${base}/v1/trips`, { method: 'POST', headers, body: text, redirect: 'manual' });
    return { status: res.status, body: parse(await res.text()), headers: res.headers, type: res.headers.get('content-type') };
  };
  const before = await snapshot();
  // 64 KiB sınırının üstü: ayrıştırılmadan 413.
  const big = await raw(JSON.stringify({ title: 'x'.repeat(70 * 1024) }));
  assert.equal(big.status, 413, JSON.stringify(big.body));
  assert.equal(big.body.code, 'payload-too-large');
  // Sınırın altında ama çok derin: dizi ve nesne iç içe.
  const depth = 5000;
  const deepArray = `{"title":${'['.repeat(depth)}${']'.repeat(depth)}}`;
  const deepObject = `${'{"a":'.repeat(depth)}1${'}'.repeat(depth)}`;
  const broken = '{"title": "yarım';
  for (const [label, text] of [
    ['derin dizi', deepArray],
    ['derin nesne', deepObject],
    ['bozuk JSON', broken],
  ] as const) {
    const res = await raw(text);
    assert.ok(res.status >= 400 && res.status < 500, `${label}: ${res.status}`);
    assert.match(res.type ?? '', /application\/problem\+json/, label);
    assert.doesNotMatch(JSON.stringify(res.body), /\.(js|ts):\d+|"stack"/, `${label}: yığın izi`);
  }
  assert.deepEqual(changed(before, await snapshot()), []);
  // Olumlu kontrol: aynı uç, aynı oturum, geçerli gövdeyle çalışır.
  const ok = await call('POST', '/v1/trips', { client: org, body: { title: `INP-04 olumlu ${run}` }, headers: { 'idempotency-key': key() } });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
});

test('çıkış yapılan oturum hiçbir okuma ucunda geçmez (401)', async () => {
  const [u] = await asOwner<{ id: string }>('SELECT id FROM identity.app_user WHERE email_normalized = $1', [email('org')]);
  const second = await login(u?.id as string);
  const stale = new Map(second.jar);
  const out = await call('POST', '/v1/auth/logout', { client: second, body: { scope: 'current' } });
  assert.equal(out.status, 204, JSON.stringify(out.body));
  const list = protectedRoutes().filter((r) => r.method === 'GET');
  const rows = [];
  for (const r of list) {
    const res = await call('GET', fill(r, tripId, ids), { client: { jar: new Map(stale) }, keepJar: true });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 401, 'unauthenticated'), []);
  // Olumlu kontrol: aynı kullanıcının diğer oturumu etkilenmez (çıkış yalnız o oturumu kapatır).
  assert.equal((await call('GET', '/v1/me', { client: org })).status, 200);
});

test('matris boyunca loglara hiçbir token, CSRF değeri ya da e-posta yazılmadı', () => {
  const text = logged.join('');
  assert.ok(text.length > 0, 'log yakalanmadı');
  assert.ok(secrets.size >= 10, `izlenen değer ${secrets.size}`);
  const leaked = [...secrets].filter((s) => s.length >= 8 && text.includes(s));
  assert.equal(leaked.length, 0, `loga sızan değer sayısı: ${leaked.length}`);
});

test('matris boyunca uygulama loopback dışına çıkmadı', () => {
  const outside = egress.filter((h) => !/^(127\.0\.0\.1|\[::1\]|localhost)(:\d+)?$/.test(h));
  assert.deepEqual(outside, []);
});
