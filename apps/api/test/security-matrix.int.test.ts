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
import { SYNTHETIC_IDS, seedSynthetic } from '@travel/db/seed';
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
import { loadSpec, responseValidator } from './support/openapi.js';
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
const validate = responseValidator(spec);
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

/**
 * Plan kapsamlı matris için katı doldurma (AZ-01): `{tripId}` dışındaki her parametre fixture'daki gerçek bir alt
 * kaynak olmalı. Rastgele kimliğe düşen uç 404'ü kuraldan değil kaynağın yokluğundan alırdı; bu yüzden hata.
 */
function fillReal(r: Route, trip: string): string {
  for (const m of r.path.matchAll(/\{([A-Za-z]+)\}/g)) {
    const name = m[1] as string;
    if (name === 'tripId') continue;
    if (ids[`${name}@${familyOf(r.path)}`] === undefined && ids[name] === undefined) throw new Error(`${r.key}: {${name}} için gerçek kimlik yok`);
  }
  return fill(r, trip, ids);
}

/** Alt kaynak parametresi → tablosu; kimliğin hangi plana ait olduğu buradan okunur. */
const OWNER_TABLE: Record<string, string> = {
  inviteId: 'trips.trip_invite',
  memberId: 'trips.trip_member',
  pollId: 'trips.poll',
  requestId: 'trips.member_merge_request',
  'itemId@manual-items': 'trips.cost_manual_item',
  'itemId@itinerary-items': 'trips.itinerary_item',
  'itemId@checklist-items': 'trips.checklist_item',
  expenseId: 'ledger.expense',
  transferId: 'ledger.transfer',
  linkId: 'ledger.settlement_link',
  actionId: 'trips.ai_action',
};

/** Spec'teki başarı kodu ve JSON yanıt şeması (varsa). */
function success(r: Route): { status: number; schema?: string; mediaType: string } {
  const paths = spec.paths as Record<string, Record<string, Json>>;
  const responses = (paths[r.path]?.[r.method.toLowerCase()]?.responses ?? {}) as Record<string, Json>;
  const code = Object.keys(responses).find((c) => /^2\d\d$/.test(c));
  if (code === undefined) throw new Error(`${r.key}: başarı yanıtı yok`);
  const content = (responses[code]?.content ?? {}) as Record<string, Json>;
  const mediaType = Object.keys(content)[0] ?? '';
  const ref = (content[mediaType]?.schema as Json | undefined)?.$ref;
  return { status: Number(code), mediaType, ...(typeof ref === 'string' ? { schema: ref } : {}) };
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
  // Katalog uçlarının (AZ-03 paylaşılabilen yanıtlar) gerçek kaydı olsun.
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  ids.placeId = SYNTHETIC_IDS.placeBungalow;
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
  // Transfer (üye → organizatör) ve bekleyen birleştirme önerisi (misafir → üye): matristeki her alt kaynak gerçek (AZ-01).
  const xf = await call('POST', `/v1/trips/${tripId}/transfers`, {
    client: member,
    body: { toMemberId: orgMemberId, amountKurus: 100 },
    headers: { 'idempotency-key': key() },
  });
  assert.equal(xf.status, 201, JSON.stringify(xf.body));
  ids.transferId = xf.body.id as string;
  // Üyenin borç bağlantısı (LED-07); token adresin `#` kısmındadır.
  ids.linkId = await create('/settlement-links', { memberId: ids.memberId }, false);
  const mg = await call('POST', `/v1/trips/${tripId}/members/merge`, {
    client: org,
    body: { method: 'organizer_proposal', sourceMemberId: g.body.memberId, targetMemberId: ids.memberId },
    headers: { 'idempotency-key': key() },
  });
  assert.equal(mg.status, 202, JSON.stringify(mg.body));
  ids.requestId = mg.body.id as string;
  // AI işlem kaydı (BE-A G-02): matriste AI süreci yok; taslak satır sahip rolüyle yazılır (isteyen organizatör). Üretim
  // yolu decision-summary.int'te.
  const [act] = await asOwner<{ id: string }>(
    `INSERT INTO trips.ai_action (trip_id, feature, requested_by_member_id, model_id, prompt_version, input_summary, output_text, facts_digest)
     VALUES ($1, 'decision_summary', $2, 'scripted', 'summary-1', '3 kişi; tarih oylaması açık, öndeki 1 seçenek', 'Tarih oylamasında bir seçenek önde.', $3)
     RETURNING id`,
    [tripId, orgMemberId, 'ab'.repeat(16)],
  );
  ids.actionId = act?.id as string;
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

/**
 * Plan kapsamlı yazma uçlarında olumlu yoklama (AZ-01): meşru taraf bayat sürümle gelir. Beklenen yanıt 409; yani kaynak
 * bu planda bulundu, rol ve durum kapısı geçti, hiçbir şey yazılmadı. Taraf, işlemin kurala göre yapabilecek kişisidir
 * (ör. "Aldım" alacaklı organizatör, geri alma borçlu üye, birleştirmeyi kabul hedef üye).
 */
const STALE = 999;
const PROBES: Record<string, { who: 'org' | 'member'; body?: Json; query?: string; code: string }> = {
  'PATCH /v1/trips/{tripId}': { who: 'org', body: { title: 'Bayat', version: STALE }, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/status': { who: 'org', body: { to: 'cancelled', version: STALE }, code: 'version-conflict' },
  // Plan silme (GRP-14): bayat sürümle 409; plan silinmez (aşağıda plan aynı sürümde okunur).
  'DELETE /v1/trips/{tripId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/members/{memberId}': { who: 'org', body: { role: 'co_organizer', version: STALE }, code: 'version-conflict' },
  'DELETE /v1/trips/{tripId}/members/{memberId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/members/merge-requests/{requestId}/accept': { who: 'member', body: { version: STALE }, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/polls/{pollId}': { who: 'org', body: { status: 'closed', version: STALE }, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/cost-estimate/manual-items/{itemId}': { who: 'org', body: { amountKurus: 1, version: STALE }, code: 'version-conflict' },
  'DELETE /v1/trips/{tripId}/cost-estimate/manual-items/{itemId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/itinerary-items/{itemId}': { who: 'org', body: { startTime: '10:00', version: STALE }, code: 'version-conflict' },
  'DELETE /v1/trips/{tripId}/itinerary-items/{itemId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/checklist-items/{itemId}': { who: 'org', body: { done: true, version: STALE }, code: 'version-conflict' },
  'DELETE /v1/trips/{tripId}/checklist-items/{itemId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'PATCH /v1/trips/{tripId}/expenses/{expenseId}': { who: 'org', body: { amountKurus: 1, version: STALE }, code: 'version-conflict' },
  'DELETE /v1/trips/{tripId}/expenses/{expenseId}': { who: 'org', query: `?version=${STALE}`, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/transfers/{transferId}/confirm': { who: 'org', body: { version: STALE }, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/transfers/{transferId}/dispute': { who: 'org', body: { version: STALE }, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/transfers/{transferId}/cancel': { who: 'member', body: { version: STALE }, code: 'version-conflict' },
  // Yeniden işaretleme yalnız itiraz edilmiş transferde: kaynak bulundu, taraf doğru, durum kuralı 409 verir.
  'POST /v1/trips/{tripId}/transfers/{transferId}/mark-sent': { who: 'member', body: { version: STALE }, code: 'invalid-state' },
  // AI çıktısını onaylama ve geri alma (BE-A G-02): organizatör bayat sürümle 409; kayıt taslak kalır.
  'POST /v1/trips/{tripId}/ai-actions/{actionId}/approve': { who: 'org', body: { version: STALE }, code: 'version-conflict' },
  'POST /v1/trips/{tripId}/ai-actions/{actionId}/undo': { who: 'org', body: { version: STALE }, code: 'version-conflict' },
};

test('AZ-01 olumlu kontrol: meşru taraf her plan kapsamlı uçta beklenen yanıtı alır; alt kaynaklar gerçek ve bu plana ait', async () => {
  const list = routes.filter((r) => r.path.includes('{tripId}') && r.op.identity !== 'public');
  // Her alt kaynak kimliği gerçekten bu plana ait (dışarıdakinin 404'ü kaynağın yokluğundan gelemez).
  for (const [param, table] of Object.entries(OWNER_TABLE)) {
    const id = ids[param];
    assert.ok(id, `${param} kimliği yok`);
    // sast-ignore: ts-query-template — tablo adı sabit listeden; kimlik parametreyle (yalnız test).
    const { rows } = await owner.query<{ trip_id: string }>(`SELECT trip_id FROM ${table} WHERE id = $1`, [id]);
    assert.equal(rows[0]?.trip_id, tripId, `${param} bu plana ait değil`);
  }
  const [trip] = await asOwner<{ version: number }>('SELECT version FROM trips.trip WHERE id = $1', [tripId]);
  // Okuma: spec'teki başarı kodu ve yanıt şeması. Ödeme bilgisi yalnız borçluya, alacaklının bilgisi girilmişse açılır
  // (payouts.int): burada girilmediği için tasarım gereği 404; aynı satırın sahipliği yukarıda doğrulandı.
  const reads = list.filter((x) => x.method === 'GET' && !x.path.endsWith('/payout-info'));
  assert.ok(reads.length >= 11, `okuma ucu ${reads.length}`);
  // Takvim ve B planı yalnız kararı kilitli planda (x-trip-states); taslak planda üyeye durum kapısı 409 döner, dışarıdakine 404
  // (aşağıdaki BOLA testi). 200 yolları calendar.int ve backup-plans.int'te.
  const STATE_GATED: Record<string, string> = {
    'GET /v1/trips/{tripId}/calendar.ics': 'invalid-state',
    'GET /v1/trips/{tripId}/backup-plan': 'invalid-state',
  };
  const failures: string[] = [];
  for (const r of reads) {
    const want = success(r);
    const res = await call('GET', fillReal(r, tripId), { client: org });
    const gated = STATE_GATED[r.key];
    if (gated !== undefined) {
      if (res.status !== 409 || res.body.code !== gated) failures.push(`${r.key}: ${res.status} ${res.body.code} (beklenen 409 ${gated})`);
      continue;
    }
    if (res.status !== want.status) failures.push(`${r.key}: ${res.status} (beklenen ${want.status})`);
    // AZ-03 (Codex 3): plan verisi taşıyan başarılı yanıt hiçbir katmanda saklanmaz (hata yanıtı ölçü sayılmaz).
    else if (!/no-store/.test(res.headers.get('cache-control') ?? '')) failures.push(`${r.key}: başarılı yanıt no-store değil (${res.headers.get('cache-control')})`);
    else if (want.mediaType === 'application/json' && want.schema) {
      const errors = validate(want.schema, res.body);
      if (errors.length > 0) failures.push(`${r.key}: şema ${errors.join('; ')}`);
    } else if (!(res.headers.get('content-type') ?? '').startsWith(want.mediaType)) failures.push(`${r.key}: içerik türü`);
  }
  // Yazma: alt kaynağa dokunan ve sürüm taşıyan her uçta bayat sürümle 409.
  const subResourceWrites = list.filter((r) => r.method !== 'GET' && (/\{(?!tripId)[A-Za-z]+\}/.test(r.path) || PROBES[r.key] !== undefined));
  for (const r of subResourceWrites) {
    const probe = PROBES[r.key];
    if (probe === undefined) continue;
    const path = fillReal(r, tripId).split('?')[0] + (probe.query ?? '');
    const headers: Record<string, string> = r.op.idempotency === 'none' ? {} : { 'idempotency-key': key() };
    const res = await call(r.method, path, { client: probe.who === 'org' ? org : member, headers, ...(probe.body ? { body: probe.body } : {}), keepJar: true });
    if (res.status !== 409 || res.body.code !== probe.code) failures.push(`${r.key}: ${res.status} ${res.body.code} (beklenen 409 ${probe.code})`);
  }
  // Sürümsüz alt kaynak yazmaları (davet iptali, borç bağlantısını kapatma, oylama seçeneği, oy): sahiplik yukarıda; olumlu akış kendi testlerinde.
  const unprobed = subResourceWrites.filter((r) => PROBES[r.key] === undefined).map((r) => r.key).sort();
  assert.deepEqual(unprobed, [
    'DELETE /v1/trips/{tripId}/invites/{inviteId}',
    'DELETE /v1/trips/{tripId}/settlement-links/{linkId}',
    'POST /v1/trips/{tripId}/polls/{pollId}/options',
    'PUT /v1/trips/{tripId}/polls/{pollId}/votes/me',
  ]);
  assert.deepEqual(failures, []);
  // Yoklamalar hiçbir şey yazmadı: plan aynı sürümde ve erişilebilir.
  const after = await call('GET', `/v1/trips/${tripId}`, { client: org });
  assert.deepEqual([after.status, after.body.version], [200, trip?.version]);
});

/** Saklanabilir yanıt (paylaşılan ara katman, CDN ya da tarayıcı önbelleği): public, s-maxage, sıfırdan büyük max-age ya da ETag. */
function shareable(res: Res): boolean {
  const cc = res.headers.get('cache-control') ?? '';
  return /\bpublic\b|s-maxage/.test(cc) || /max-age=[1-9]/.test(cc) || res.headers.has('etag');
}

test('AZ-03 önbellek A/B: kimliğe bağlı her okuma no-store; paylaşılabilen yanıt yalnız kimliksiz uçta ve A, B, anonim için aynı', async () => {
  const anonymous: Client = { jar: new Map() };
  const reads = routes.filter((r) => r.method === 'GET');
  const failures: string[] = [];
  let shared = 0;
  for (const r of reads) {
    const path = fill(r, tripId, ids);
    const a = await call('GET', path, { client: org, keepJar: true });
    if (!shareable(a)) {
      // Kimliğe bağlı ya da hata yanıtı: hiçbir katman saklamaz.
      if (!/no-store/.test(a.headers.get('cache-control') ?? '')) failures.push(`${r.key}: ${a.status} Cache-Control ${a.headers.get('cache-control')}`);
      continue;
    }
    shared += 1;
    if (r.op.identity !== 'public') {
      failures.push(`${r.key}: kimliğe bağlı uç saklanabilir yanıt verdi (${a.headers.get('cache-control')})`);
      continue;
    }
    // Paylaşılabilen yanıt istekte kim olduğuna göre değişmez ve çerez yazmaz (önbellek A'nın yanıtını B'ye verebilir).
    const b = await call('GET', path, { client: outsider, keepJar: true });
    const n = await call('GET', path, { client: anonymous, keepJar: true });
    for (const [who, res] of [['A', a], ['B', b], ['anonim', n]] as const) {
      if (res.headers.getSetCookie().length > 0) failures.push(`${r.key}: ${who} yanıtı çerez yazdı`);
    }
    const sig = (x: Res) => JSON.stringify([x.status, x.headers.get('etag'), x.headers.get('cache-control'), x.body]);
    if (sig(a) !== sig(b) || sig(a) !== sig(n)) failures.push(`${r.key}: A, B ve anonim yanıtları farklı`);
    // Yanıtta isteyenin kimliği yok.
    const text = JSON.stringify(a.body);
    for (const secret of [orgSessionId, ...[...org.jar.values()]]) if (secret && text.includes(secret)) failures.push(`${r.key}: oturum değeri yanıtta`);
  }
  assert.deepEqual(failures, []);
  // Ölçüm boş geçmesin: katalog uçları (bölge, ilçe, tesis listesi ve ayrıntısı, etiket) gerçekten paylaşılabilir döndü.
  assert.ok(shared >= 5, `paylaşılabilen yanıt ${shared}`);
  // Codex 3 (AZ-03): matris paylaşım bağlantısı uçlarını uydurma token'la çağırır; orada yalnız hata yanıtının no-store
  // olduğu görülür. Her birinin gerçek ve geçerli token'la başarılı yanıtı aşağıdaki testte ölçülür (saklanabilir olanlar
  // `sameForEveryone` ile A, B ve anonim için). Yeni bir paylaşım ucu bu listeye ve bir teste eklenmeden matris geçmez.
  const CAPABILITY_READS: Record<string, string> = {
    'GET /og/invites/{inviteId}.{sig}.png': 'share-cards.int: sameForEveryone (public, no-cache + ETag)',
    'GET /og/trips/{tripId}.png': 'share-cards.int: sameForEveryone (public, no-cache + ETag)',
    'GET /r/{token}': 'outbound.int: 302, no-store',
    'GET /v1/data-exports/{exportToken}': 'data-export.int: tek kullanımlık indirme 200, no-store',
    'GET /v1/invites/{token}': 'trip-invites.int: sameForEveryone (private, no-store)',
    'GET /v1/ledger-exports/{exportToken}': 'exports.int: tek kullanımlık indirme 200, no-store',
    'GET /v1/share/plans/{shareId}': 'plan-shares.int: sameForEveryone (public, max-age=60)',
  };
  const capability = reads.filter((r) => /\{(token|exportToken|shareId|sig)\}/.test(r.path) || r.path.startsWith('/og/')).map((r) => r.key).sort();
  assert.deepEqual(capability, Object.keys(CAPABILITY_READS).sort());
});

test('AZ-03 idempotency A/B: aynı anahtar ve aynı gövdeyle organizatör, üye ve misafir birbirinin saklı yanıtını almaz; aynı kişinin tekrarı saklı yanıtı alır', async () => {
  const k = key();
  const path = `/v1/trips/${tripId}/checklist-items`;
  const body = { name: `Fener ${run}`, quantity: 1 };
  const idOf = (res: Res): string => {
    const items = res.body.items as Json[] | undefined;
    return (res.body.id ?? (res.body.item as Json | undefined)?.id ?? items?.[0]?.id) as string;
  };
  const a1 = await call('POST', path, { client: org, body, headers: { 'idempotency-key': k }, keepJar: true });
  const a2 = await call('POST', path, { client: org, body, headers: { 'idempotency-key': k }, keepJar: true });
  const m = await call('POST', path, { client: member, body, headers: { 'idempotency-key': k }, keepJar: true });
  const g = await call('POST', path, { client: guest, body, headers: { 'idempotency-key': k }, keepJar: true });
  assert.deepEqual([a1.status, a2.status, m.status, g.status], [201, 201, 201, 201], JSON.stringify([a1.body, m.body, g.body]));
  // Aynı kişi: saklı yanıt (aynı kayıt, tekrar işareti). Farklı kişiler: kendi kayıtları.
  assert.equal(idOf(a2), idOf(a1));
  assert.equal(a2.headers.get('idempotent-replayed'), 'true');
  assert.equal(m.headers.get('idempotent-replayed'), null);
  assert.equal(g.headers.get('idempotent-replayed'), null);
  assert.equal(new Set([idOf(a1), idOf(m), idOf(g)]).size, 3);
  const rows = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.checklist_item WHERE trip_id = $1 AND name = $2', [tripId, body.name]);
  assert.equal(rows[0]?.n, '3');
});

test('BOLA: plan dışı kullanıcı plan kapsamlı her uçta 404 (gerçek alt kaynak kimlikleriyle); yan etki yok', async () => {
  const list = routes.filter((r) => r.path.includes('{tripId}') && r.op.identity !== 'public');
  assert.ok(list.length >= 45, `uç sayısı ${list.length}`);
  // Olumlu kontrol bir önceki testte: meşru taraf aynı uçlarda beklenen yanıtı alır, kimlikler bu plana ait.
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fillReal(r, tripId), { ...withBody(r), client: outsider, headers: { 'idempotency-key': key() } });
    rows.push({ route: r.key, status: res.status, code: res.body.code });
  }
  assert.deepEqual(mismatches(rows, 404, 'not-found'), []);
  assert.deepEqual(changed(before, await snapshot()), []);
});

test('çapraz plan IDOR: kendi planının yolundan başka planın alt kaynağı 404; yan etki yok', async () => {
  // Saldırgan kendi planında organizatör: rol ve durum kapıları geçer, yalnız kaynağın plana bağlılığı sınanır.
  const list = routes.filter((r) => r.path.includes('{tripId}') && /\{(?!tripId)[A-Za-z]+\}/.test(r.path) && r.op.identity !== 'public');
  assert.ok(list.length >= 20, `uç sayısı ${list.length}`);
  const before = await snapshot();
  const rows = [];
  for (const r of list) {
    const res = await call(r.method, fillReal(r, outsiderTripId), { ...withBody(r), client: outsider, headers: { 'idempotency-key': key() } });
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

test('API-02 rol × alan yazma matrisi: her rol yalnız izinli alanı yazar; reddedilen yazma hiçbir satırı değiştirmez; sunucu alanları 422', async () => {
  // Ayrı plan P: organizatör, ortak organizatör, üye (Deniz), ikinci üye ve misafir. Plan T'nin durumu değişmez.
  const co = await newUser('ortak', 'Ayla');
  const m2 = await newUser('uye2', 'Selin');
  const g2: Client = { jar: new Map() };
  const p = await call('POST', '/v1/trips', { client: org, body: { title: 'Kaz Dağları' }, headers: { 'idempotency-key': key() } });
  assert.equal(p.status, 201, JSON.stringify(p.body));
  const P = p.body.id as string;
  const inv = await call('POST', `/v1/trips/${P}/invites`, { client: org, body: { maxUses: 10 }, headers: { 'idempotency-key': key() } });
  const token = inv.body.token as string;
  secrets.add(token);
  const joinAs = async (client: Client, body: Json): Promise<string> => {
    const r = await call('POST', `/v1/invites/${token}/join`, { client, body: { privacyNoticeVersion: notice, ...body }, headers: { 'idempotency-key': key() } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.memberId as string;
  };
  const coId = await joinAs(co.client, {});
  const memId = await joinAs(member, {});
  const m2Id = await joinAs(m2.client, {});
  const guestId = await joinAs(g2, { displayName: 'Mert' });
  const [own] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [P]);
  const orgId = own?.id as string;
  const promote = await call('PATCH', `/v1/trips/${P}/members/${coId}`, { client: org, body: { role: 'co_organizer', version: 1 } });
  assert.equal(promote.status, 200, JSON.stringify(promote.body));
  const exp = await call('POST', `/v1/trips/${P}/expenses`, {
    client: member,
    headers: { 'idempotency-key': key() },
    body: {
      payerMemberId: memId,
      amountKurus: 50000,
      currency: 'TRY',
      description: 'Odun',
      category: 'accommodation',
      spentOn: new Date().toISOString().slice(0, 10),
      splitType: 'equal',
      shares: [{ memberId: memId }, { memberId: m2Id }],
    },
  });
  assert.equal(exp.status, 201, JSON.stringify(exp.body));
  const expenseId = exp.body.id as string;
  const item = await call('POST', `/v1/trips/${P}/checklist-items`, { client: org, body: { name: 'Ocak', quantity: 1 } });
  const itemId = ((item.body.items as Json[] | undefined)?.[0]?.id ?? item.body.id) as string;

  // P'nin yazılabilir bütün satırları ve organizatörün hesabı: her istekten önce ve sonra karşılaştırılır.
  const state = async (): Promise<string> =>
    JSON.stringify([
      await asOwner('SELECT title, description, status, version, booking_owner_member_id, ai_enabled FROM trips.trip WHERE id = $1', [P]),
      await asOwner('SELECT id, role, display_name, user_id, version FROM trips.trip_member WHERE trip_id = $1 ORDER BY id', [P]),
      await asOwner('SELECT description, amount_kurus, payer_member_id, created_by_member_id, version FROM ledger.expense WHERE id = $1', [expenseId]),
      await asOwner('SELECT name, trip_id, version FROM trips.checklist_item WHERE id = $1', [itemId]),
      await asOwner('SELECT display_name, email_normalized, ai_enabled FROM identity.app_user WHERE id = (SELECT user_id FROM trips.trip_member WHERE id = $1)', [orgId]),
    ]);
  const version = async (table: string, id: string): Promise<number> => {
    // sast-ignore: ts-query-template — tablo adı aşağıdaki sabit listeden; kimlik parametreyle (yalnız test).
    const [r] = await asOwner<{ version: number }>(`SELECT version FROM ${table} WHERE id = $1`, [id]);
    return r?.version as number;
  };
  const actors: Record<string, Client> = { org, co: co.client, mem: member, m2: m2.client, guest: g2 };
  const members: Record<string, string> = { org: orgId, co: coId, mem: memId, m2: m2Id, guest: guestId };
  type Cell = { label: string; who: string; method: string; path: string; body: (v: number) => Json; table?: string; id?: string };
  const memberCell = (who: string, target: string, field: Json): Cell => ({
    label: `${who} → ${target} ${Object.keys(field).join(',')}`,
    who,
    method: 'PATCH',
    path: `/v1/trips/${P}/members/${members[target]}`,
    body: (v) => ({ ...field, version: v }),
    table: 'trips.trip_member',
    id: members[target],
  });
  const expenseCell = (who: string, field: Json): Cell => ({
    label: `${who} → harcama ${Object.keys(field).join(',')}`,
    who,
    method: 'PATCH',
    path: `/v1/trips/${P}/expenses/${expenseId}`,
    body: (v) => ({ ...field, version: v }),
    table: 'ledger.expense',
    id: expenseId,
  });
  const tripCell = (who: string, field: Json): Cell => ({
    label: `${who} → plan ${Object.keys(field).join(',')}`,
    who,
    method: 'PATCH',
    path: `/v1/trips/${P}`,
    body: (v) => ({ ...field, version: v }),
    table: 'trips.trip',
    id: P,
  });
  const cells: [Cell, number, string | null][] = [
    // Rol: yalnız organizatör; misafire ve kendine rol yok; kendini yükseltme yok.
    [memberCell('org', 'm2', { role: 'co_organizer' }), 200, null],
    [memberCell('org', 'm2', { role: 'member' }), 200, null],
    [memberCell('co', 'm2', { role: 'co_organizer' }), 403, 'forbidden'],
    [memberCell('mem', 'm2', { role: 'co_organizer' }), 403, 'forbidden'],
    [memberCell('mem', 'mem', { role: 'co_organizer' }), 403, 'forbidden'],
    [memberCell('co', 'co', { role: 'organizer' }), 403, 'forbidden'],
    [memberCell('guest', 'guest', { role: 'member' }), 403, 'forbidden'],
    [memberCell('org', 'guest', { role: 'member' }), 422, 'validation-failed'],
    [memberCell('org', 'org', { role: 'member' }), 422, 'validation-failed'],
    // Ad: yalnız kişinin kendisi (organizatör de başkasınınkini değiştiremez).
    [memberCell('mem', 'mem', { displayName: 'Deniz K.' }), 200, null],
    [memberCell('guest', 'guest', { displayName: 'Mert B.' }), 200, null],
    [memberCell('co', 'co', { displayName: 'Ayla T.' }), 200, null],
    [memberCell('org', 'mem', { displayName: 'Takma' }), 403, 'forbidden'],
    [memberCell('co', 'mem', { displayName: 'Takma' }), 403, 'forbidden'],
    [memberCell('m2', 'mem', { displayName: 'Takma' }), 403, 'forbidden'],
    [memberCell('guest', 'mem', { displayName: 'Takma' }), 403, 'forbidden'],
    // Harcama: oluşturan üye ya da organizatör / ortak organizatör; paydaş olmak yetmez.
    [expenseCell('mem', { description: 'Odun ve kömür' }), 200, null],
    [expenseCell('org', { description: 'Odun (fiş)' }), 200, null],
    [expenseCell('co', { description: 'Odun (düzeltme)' }), 200, null],
    [expenseCell('m2', { description: 'Benim değil' }), 403, 'forbidden'],
    [expenseCell('guest', { description: 'Benim değil' }), 403, 'forbidden'],
    [expenseCell('m2', { amountKurus: 1 }), 403, 'forbidden'],
    // Plan alanları: organizatör ve ortak organizatör.
    [tripCell('org', { title: 'Kaz Dağları kampı' }), 200, null],
    [tripCell('co', { description: 'Hafta sonu' }), 200, null],
    [tripCell('mem', { title: 'Benim planım' }), 403, 'forbidden'],
    [tripCell('guest', { title: 'Benim planım' }), 403, 'forbidden'],
    [tripCell('mem', { bookingOwnerMemberId: memId }), 403, 'forbidden'],
    // Plan için AI anahtarı (BE-A G-02): organizatör ve ortak organizatör; üye ve misafir değiştiremez.
    [tripCell('co', { settings: { aiEnabled: false } }), 200, null],
    [tripCell('mem', { settings: { aiEnabled: true } }), 403, 'forbidden'],
    [tripCell('guest', { settings: { aiEnabled: true } }), 403, 'forbidden'],
    [tripCell('org', { settings: { aiEnabled: true } }), 200, null],
    // Sunucunun yönettiği alanlar hiçbir rolde yazılamaz (şemada yok): en yetkili rolle bile 422.
    [tripCell('org', { status: 'cancelled' }), 422, 'validation-failed'],
    [tripCell('org', { createdByUserId: m2.id }), 422, 'validation-failed'],
    [memberCell('org', 'mem', { userId: m2.id }), 422, 'validation-failed'],
    [memberCell('mem', 'mem', { rsvp: 'going', role: 'member' }), 422, 'validation-failed'],
    [expenseCell('org', { createdByMemberId: orgId }), 422, 'validation-failed'],
    [expenseCell('mem', { tripId }), 422, 'validation-failed'],
    [
      { label: 'org → liste öğesi tripId', who: 'org', method: 'PATCH', path: `/v1/trips/${P}/checklist-items/${itemId}`, body: (v) => ({ tripId, version: v }), table: 'trips.checklist_item', id: itemId },
      422,
      'validation-failed',
    ],
  ];
  // Hesap güncelleme (`PATCH /v1/me`, BE-A G-01, G-02): yalnız `displayName` ve `aiEnabled` yazılır; sunucu alanı (e-posta) 422 ve hiçbir şey
  // değişmez. Organizatörün hesabı `state`'te.
  assert.ok(routes.some((r) => r.key === 'PATCH /v1/me'), 'PATCH /v1/me uygulanmalı');
  cells.push(
    [{ label: 'org → hesap e-postası', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ displayName: 'Barış', email: 'baska@example.test' }) }, 422, 'validation-failed'],
    [{ label: 'org → hesap durumu', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ status: 'active' }) }, 422, 'validation-failed'],
    [{ label: 'org → hesap adı', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ displayName: 'Barış K.' }) }, 200, null],
    // Kişisel AI anahtarı (BE-A G-02): kişinin kendisi; e-posta ile birlikte gelirse hiçbiri yazılmaz.
    [{ label: 'org → hesap AI anahtarı ve e-posta', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ aiEnabled: false, email: 'baska@example.test' }) }, 422, 'validation-failed'],
    [{ label: 'org → hesap AI anahtarı kapalı', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ aiEnabled: false }) }, 200, null],
    [{ label: 'org → hesap AI anahtarı açık', who: 'org', method: 'PATCH', path: '/v1/me', body: () => ({ aiEnabled: true }) }, 200, null],
  );
  const got: string[] = [];
  const want: string[] = [];
  for (const [cell, status, code] of cells) {
    const v = cell.table && cell.id ? await version(cell.table, cell.id) : 0;
    const before = await state();
    const res = await call(cell.method, cell.path, { client: actors[cell.who] as Client, body: cell.body(v), keepJar: true });
    const changed = (await state()) !== before;
    got.push(`${cell.label}: ${res.status} ${status === 200 ? '' : res.body.code} ${changed ? 'değişti' : 'aynı'}`);
    want.push(`${cell.label}: ${status} ${code ?? ''} ${status === 200 ? 'değişti' : 'aynı'}`);
  }
  assert.deepEqual(got, want);
});

test('SES-02 yetki değişimi: düşürülen plan rolü aynı oturumda hemen geçersiz; devirde eski organizatör yetkisini, çıkarılan üye erişimini, çıkarılan misafir oturumunu kaybeder', async () => {
  // Plan rolü oturuma yazılmaz; her istekte veritabanından okunur. Bu yüzden rol değişiminde oturum aynı kalır ve
  // ölçülen şey eski oturumun yeni (daha düşük) yetkiyle çalışmasıdır. Giriş yollarındaki oturum yenilemesi
  // identity.int (kod), guest-upgrade.int (misafir yükseltme) ve mobile-sessions.int (mobil aile) testlerinde.
  const a = await newUser('ses-a', 'Ayla');
  const b = await newUser('ses-b', 'Selin');
  const g3: Client = { jar: new Map() };
  const r = await call('POST', '/v1/trips', { client: org, body: { title: 'Ilgaz yürüyüşü' }, headers: { 'idempotency-key': key() } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const R = r.body.id as string;
  const inv = await call('POST', `/v1/trips/${R}/invites`, { client: org, body: { maxUses: 10 }, headers: { 'idempotency-key': key() } });
  const token = inv.body.token as string;
  secrets.add(token);
  const joinAs = async (client: Client, body: Json): Promise<string> => {
    const j = await call('POST', `/v1/invites/${token}/join`, { client, body: { privacyNoticeVersion: notice, ...body }, headers: { 'idempotency-key': key() } });
    assert.equal(j.status, 201, JSON.stringify(j.body));
    return j.body.memberId as string;
  };
  const aId = await joinAs(a.client, {});
  const bId = await joinAs(b.client, {});
  const gId = await joinAs(g3, { displayName: 'Mert' });
  const [own] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [R]);
  const orgId = own?.id as string;
  const version = async (id: string): Promise<number> =>
    (await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [id]))[0]?.version as number;
  const tripVersion = async (): Promise<number> => (await asOwner<{ version: number }>('SELECT version FROM trips.trip WHERE id = $1', [R]))[0]?.version as number;
  const setRole = (client: Client, id: string, role: string, v: number) =>
    call('PATCH', `/v1/trips/${R}/members/${id}`, { client, body: { role, version: v }, keepJar: true });
  const invites = async (): Promise<number> => Number((await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.trip_invite WHERE trip_id = $1', [R]))[0]?.n);
  const aSession = sessionIds.get(a.client);
  const rows: string[] = [];
  const row = (label: string, res: Res): void => {
    rows.push(`${label}: ${res.status} ${res.status < 300 ? '' : res.body.code}`);
  };

  // 1) Yükseltme: üye → ortak organizatör; aynı oturum yeni yetkiyle çalışır.
  assert.equal((await setRole(org, aId, 'co_organizer', await version(aId))).status, 200);
  row('A ortak organizatör: davet', await call('POST', `/v1/trips/${R}/invites`, { client: a.client, body: { maxUses: 2 }, headers: { 'idempotency-key': key() }, keepJar: true }));
  row('A ortak organizatör: davet listesi', await call('GET', `/v1/trips/${R}/invites`, { client: a.client, keepJar: true }));
  // 2) Düşürme: ortak organizatör → üye; aynı oturumla yönetici uçları hemen 403, hiçbir şey yazılmaz.
  assert.equal((await setRole(org, aId, 'member', await version(aId))).status, 200);
  const invitesBefore = await invites();
  const titleBefore = await tripVersion();
  row('A üye: davet', await call('POST', `/v1/trips/${R}/invites`, { client: a.client, body: { maxUses: 2 }, headers: { 'idempotency-key': key() }, keepJar: true }));
  row('A üye: davet listesi', await call('GET', `/v1/trips/${R}/invites`, { client: a.client, keepJar: true }));
  row('A üye: plan adı', await call('PATCH', `/v1/trips/${R}`, { client: a.client, body: { title: 'Benim planım', version: titleBefore }, keepJar: true }));
  assert.equal(await invites(), invitesBefore);
  assert.equal(await tripVersion(), titleBefore);
  // 3) Sahiplik devri: organizatör → A. Eski organizatör aynı oturumda rol yönetemez; A aynı oturumda yönetir.
  assert.equal((await setRole(org, aId, 'organizer', await version(aId))).status, 200);
  const [orgRole] = await asOwner<{ role: string }>('SELECT role FROM trips.trip_member WHERE id = $1', [orgId]);
  assert.equal(orgRole?.role, 'co_organizer');
  row('eski organizatör: rol verme', await setRole(org, bId, 'co_organizer', await version(bId)));
  row('yeni organizatör A: rol verme', await setRole(a.client, bId, 'co_organizer', await version(bId)));
  // 4) Çıkarma: B (kayıtlı) aynı oturumla planı hemen göremez; misafir oturumu kapanır.
  row('A: B\'yi çıkarma', await call('DELETE', `/v1/trips/${R}/members/${bId}?version=${await version(bId)}`, { client: a.client, keepJar: true }));
  row('çıkarılan B: plan', await call('GET', `/v1/trips/${R}`, { client: b.client, keepJar: true }));
  row('çıkarılan B: liste öğesi ekleme', await call('POST', `/v1/trips/${R}/checklist-items`, { client: b.client, body: { name: 'Su', quantity: 1 }, keepJar: true }));
  const list = await call('GET', '/v1/trips', { client: b.client, keepJar: true });
  assert.ok(!JSON.stringify(list.body).includes(R), 'çıkarılan üyenin listesinde plan var');
  row('A: misafiri çıkarma', await call('DELETE', `/v1/trips/${R}/members/${gId}?version=${await version(gId)}`, { client: a.client, keepJar: true }));
  row('çıkarılan misafir: plan', await call('GET', `/v1/trips/${R}`, { client: g3, keepJar: true }));
  assert.deepEqual(rows, [
    'A ortak organizatör: davet: 201 ',
    'A ortak organizatör: davet listesi: 200 ',
    'A üye: davet: 403 forbidden',
    'A üye: davet listesi: 403 forbidden',
    'A üye: plan adı: 403 forbidden',
    'eski organizatör: rol verme: 403 forbidden',
    'yeni organizatör A: rol verme: 200 ',
    "A: B'yi çıkarma: 204 ",
    'çıkarılan B: plan: 404 not-found',
    'çıkarılan B: liste öğesi ekleme: 404 not-found',
    'A: misafiri çıkarma: 204 ',
    'çıkarılan misafir: plan: 401 unauthenticated',
  ]);
  // Rol değişimleri A'nın oturumunu değiştirmedi (yetki oturumda taşınmıyor), misafir oturumu iptal edildi.
  const [aRow] = await asOwner<{ revoked_at: Date | null }>('SELECT revoked_at FROM identity.session WHERE id = $1', [aSession]);
  assert.equal(aRow?.revoked_at, null);
  const [gRow] = await asOwner<{ revoke_reason: string | null }>(
    "SELECT revoke_reason FROM identity.session WHERE kind = 'guest' AND guest_member_id = $1",
    [gId],
  );
  assert.equal(gRow?.revoke_reason, 'member_removed');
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
