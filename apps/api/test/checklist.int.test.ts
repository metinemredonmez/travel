// "Kim ne getiriyor" listesi uçtan uca (GRP-11 AC1; PRD §6.2; 43-openapi listChecklistItems, createChecklistItem,
// updateChecklistItem, deleteChecklistItem; AZ-01, AZ-04, BUS-02, INP-01, RES-01, WEB-01). Gerçek PostgreSQL + Valkey;
// dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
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

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Item = Schemas['ChecklistItem'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Item;
  limit?: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

async function newUser(label: string, displayName: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`checklist.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) };
}

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else client.jar.set(name, value);
  }
}

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;
const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const codeOf = (b: unknown) => (b as ProblemBody).code;

interface Party {
  trip: Trip;
  org: Client;
  deniz: Client;
  guest: Client;
  outsider: Client;
  orgId: string;
  denizId: string;
  guestId: string;
}

/** Plan (`planning`), organizatör, kayıtlı üye, misafir ve plana üye olmayan bir kullanıcı. */
async function party(tag: string): Promise<Party> {
  const org = await newUser(`${tag}-org`, 'Barış');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
  const outsider = await newUser(`${tag}-out`, 'Can');
  const t = await call<Trip>('POST', '/v1/trips', org, { title: 'İğneada kampı' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${t.body.id}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const guest: Client = { jar: new Map() };
  const g = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, guest, { displayName: 'Mert', privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  const d = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, deniz, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const [o] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [t.body.id]);
  return { trip: t.body, org, deniz, guest, outsider, orgId: o?.id ?? '', denizId: d.body.memberId, guestId: g.body.memberId };
}

const items = (client: Client | null, tripId: string) => call<{ items: Item[] } & ProblemBody>('GET', `/v1/trips/${tripId}/checklist-items`, client);
const add = (client: Client, tripId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<{ items: Item[] } & ProblemBody>('POST', `/v1/trips/${tripId}/checklist-items`, client, body, extra);
const edit = (client: Client, tripId: string, itemId: string, body: unknown) =>
  call<Item & ProblemBody>('PATCH', `/v1/trips/${tripId}/checklist-items/${itemId}`, client, body);
const drop = (client: Client, tripId: string, itemId: string, version: number) =>
  call<ProblemBody>('DELETE', `/v1/trips/${tripId}/checklist-items/${itemId}?version=${version}`, client);

function added(r: Res<{ items: Item[] } & ProblemBody>): Item[] {
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const i of r.body.items) assert.deepEqual(validate('#/components/schemas/ChecklistItem', i), []);
  return r.body.items;
}

async function listed(client: Client, tripId: string): Promise<Item[]> {
  const r = await items(client, tripId);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const i of r.body.items) assert.deepEqual(validate('#/components/schemas/ChecklistItem', i), []);
  return r.body.items;
}

function edited(r: Res<Item & ProblemBody>): Item {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/ChecklistItem', r.body), []);
  return r.body;
}

test('tek öğe (AC1): misafir dahil her üye ekler ve üstlenir; doğrulama; eşzamanlı üstlenmede 409; silme kuralı', async () => {
  const p = await party('items');
  const tripId = p.trip.id;

  // Kapılar: plana üye olmayan 404, kimliksiz 401.
  assert.equal((await items(p.outsider, tripId)).status, 404);
  assert.equal((await items(null, tripId)).status, 401);
  assert.equal((await add(p.outsider, tripId, { name: 'Çadır' })).status, 404);

  // Misafir ekler (anahtarsız): ad kırpılır, adet verilmezse 1, üstlenen yok.
  const [coal] = added(await add(p.guest, tripId, { name: '  Mangal kömürü ' }));
  assert.ok(coal);
  assert.deepEqual(
    [coal.name, coal.quantity, coal.assigneeMemberId ?? null, coal.done, coal.createdByMemberId, coal.version],
    ['Mangal kömürü', 1, null, false, p.guestId, 1],
  );

  // Deniz kendine 2 mat ekler; aynı anahtar aynı yanıtı döner, ikinci öğe oluşmaz.
  const k = key();
  const body = { name: 'Mat', quantity: 2, assigneeMemberId: p.denizId };
  const [mat] = added(await add(p.deniz, tripId, body, { 'idempotency-key': k }));
  const again = await add(p.deniz, tripId, body, { 'idempotency-key': k });
  assert.deepEqual([again.status, again.headers.get('idempotent-replayed'), again.body.items[0]?.id], [201, 'true', mat?.id]);
  assert.deepEqual([mat?.quantity, mat?.assigneeMemberId], [2, p.denizId]);

  // Doğrulama: boş ad, satır sonu, yön karakteri, adet sınırı, üye olmayan üstlenen, fazladan alan.
  const cases: [unknown, string | null][] = [
    [{ name: '   ' }, '/name min_length'],
    [{ name: 'bir\niki' }, '/name format'],
    [{ name: 'Su‮bidonu' }, '/name format'],
    [{ name: 'x'.repeat(81) }, null],
    [{ name: 'Su', quantity: 0 }, null],
    [{ name: 'Su', quantity: 100 }, null],
    [{ name: 'Su', assigneeMemberId: uuidv7() }, '/assigneeMemberId reference_not_found'],
    [{ name: 'Su', done: true }, null],
  ];
  for (const [input, expected] of cases) {
    const r = await add(p.org, tripId, input);
    assert.equal(r.status, 422, `${JSON.stringify(input)} → ${JSON.stringify(r.body)}`);
    if (expected !== null) assert.ok(errorsOf(r.body).includes(expected), `${expected} ← ${JSON.stringify(r.body)}`);
  }

  // Ekleme sırası.
  assert.deepEqual((await listed(p.guest, tripId)).map((i) => i.name), ['Mangal kömürü', 'Mat']);

  // Deniz ve Mert kömürü aynı anda üstlenir: ilk yazan kazanır, ikincisi 409 ve güncel hali görür (BUS-02).
  const mine = edited(await edit(p.deniz, tripId, coal.id, { assigneeMemberId: p.denizId, version: 1 }));
  assert.deepEqual([mine.assigneeMemberId, mine.name, mine.quantity, mine.version], [p.denizId, 'Mangal kömürü', 1, 2]);
  const late = await edit(p.guest, tripId, coal.id, { assigneeMemberId: p.guestId, version: 1 });
  assert.deepEqual([late.status, codeOf(late.body), late.body.currentVersion, late.body.current?.assigneeMemberId], [409, 'version-conflict', 2, p.denizId]);

  // Tamamlandı işareti ve adet herkese açık; üstlenen kaldırılabilir. Üye olmayan üstlenen 422.
  const done = edited(await edit(p.guest, tripId, coal.id, { done: true, quantity: 3, version: 2 }));
  assert.deepEqual([done.done, done.quantity, done.assigneeMemberId, done.version], [true, 3, p.denizId, 3]);
  const freed = edited(await edit(p.org, tripId, coal.id, { assigneeMemberId: null, version: 3 }));
  assert.deepEqual([freed.assigneeMemberId, freed.done, freed.version], [null, true, 4]);
  const bad = await edit(p.org, tripId, coal.id, { assigneeMemberId: uuidv7(), version: 4 });
  assert.deepEqual([bad.status, errorsOf(bad.body)], [422, ['/assigneeMemberId reference_not_found']]);
  assert.equal((await edit(p.org, tripId, coal.id, { name: 'x', version: 4, extra: 1 })).status, 422);
  assert.equal((await edit(p.outsider, tripId, coal.id, { done: false, version: 4 })).status, 404);
  assert.equal((await edit(p.guest, tripId, uuidv7(), { done: false, version: 1 })).status, 404);
  assert.equal((await edit(p.guest, tripId, 'yok', { done: false, version: 1 })).status, 404);

  // Plandan ayrılan üyenin üstlendiği öğe başka alan düzenlenirken engel olmaz; ayrılan üyeye yeniden atanamaz.
  const [dv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.denizId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${p.denizId}?version=${dv?.version}`, p.deniz)).status, 204);
  const kept = edited(await edit(p.org, tripId, mat?.id ?? '', { done: true, version: 1 }));
  assert.deepEqual([kept.assigneeMemberId, kept.done], [p.denizId, true]);
  const gone = await edit(p.org, tripId, coal.id, { assigneeMemberId: p.denizId, version: 4 });
  assert.deepEqual([gone.status, errorsOf(gone.body)], [422, ['/assigneeMemberId reference_not_found']]);

  // Silme: misafir başkasının öğesini silemez (403, öğe kalır); kendi öğesini eski sürümle silemez; organizatör siler.
  const denied = await drop(p.guest, tripId, mat?.id ?? '', 2);
  assert.deepEqual([denied.status, codeOf(denied.body)], [403, 'forbidden']);
  assert.equal((await drop(p.guest, tripId, coal.id, 3)).status, 409);
  assert.equal((await drop(p.guest, tripId, coal.id, 4)).status, 204);
  assert.equal((await drop(p.org, tripId, mat?.id ?? '', 2)).status, 204);
  assert.equal((await drop(p.org, tripId, mat?.id ?? '', 3)).status, 404);
  assert.deepEqual(await listed(p.guest, tripId), []);
  const [row] = await asOwner<{ deleted: boolean; version: number }>(
    'SELECT deleted_at IS NOT NULL AS deleted, version FROM trips.checklist_item WHERE id = $1',
    [coal.id],
  );
  assert.deepEqual(row, { deleted: true, version: 5 });
});

test('kamp şablonu (AC1): sabit sırayla 12 öğe; aynı adlı öğe atlanır (Türkçe harf); ikinci şablon 409; plan kapanınca yazılamaz', async () => {
  const p = await party('template');
  const tripId = p.trip.id;

  // Listede elle eklenmiş "ÇADIR" ve "KAFA LAMBASI" var: şablon onları atlar (I → ı, Türkçe küçük harf).
  const manual = added(await add(p.guest, tripId, { name: 'ÇADIR', quantity: 2 }));
  const lamp = added(await add(p.guest, tripId, { name: 'KAFA LAMBASI' }));
  const k = key();
  const template = added(await add(p.deniz, tripId, { template: 'camping' }, { 'idempotency-key': k }));
  assert.deepEqual(
    template.map((i) => i.name),
    ['Uyku tulumu', 'Mat', 'Kamp ocağı', 'Gaz tüpü', 'Su bidonu', 'Mangal kömürü', 'İlk yardım çantası', 'Sinek kovucu', 'Çöp poşeti', 'Powerbank'],
  );
  assert.ok(template.every((i) => i.quantity === 1 && (i.assigneeMemberId ?? null) === null && !i.done && i.createdByMemberId === p.denizId && i.version === 1));
  const all = await listed(p.org, tripId);
  assert.deepEqual(all.map((i) => i.id), [manual[0]?.id, lamp[0]?.id, ...template.map((i) => i.id)]);

  // Aynı anahtar aynı yanıtı döner; yeni anahtarla ikinci şablon 409; bir şablon öğesi silinse de diğerleri etkin.
  const replay = await add(p.deniz, tripId, { template: 'camping' }, { 'idempotency-key': k });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.items.map((i) => i.id)], [201, 'true', template.map((i) => i.id)]);
  const twice = await add(p.org, tripId, { template: 'camping' });
  assert.deepEqual([twice.status, codeOf(twice.body)], [409, 'invalid-state']);
  const first = template[0];
  assert.ok(first);
  assert.equal((await drop(p.deniz, tripId, first.id, 1)).status, 204);
  assert.equal((await add(p.org, tripId, { template: 'camping' })).status, 409);
  // Şablon öğesi düzenlenebilir; bilinmeyen şablon ve karışık gövde 422.
  const claimed = edited(await edit(p.guest, tripId, template[1]?.id ?? '', { name: 'Mat (2 adet)', quantity: 2, assigneeMemberId: p.guestId, version: 1 }));
  assert.deepEqual([claimed.name, claimed.quantity, claimed.assigneeMemberId], ['Mat (2 adet)', 2, p.guestId]);
  assert.equal((await add(p.org, tripId, { template: 'beach' })).status, 422);
  assert.equal((await add(p.org, tripId, { template: 'camping', name: 'Su' })).status, 422);

  // Plan iptal edilince liste okunur ama yazılamaz.
  const version = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  assert.equal((await call<Trip>('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version })).status, 200);
  assert.equal((await listed(p.guest, tripId)).length, all.length - 1);
  const closed = await add(p.guest, tripId, { name: 'Su' });
  assert.deepEqual([closed.status, codeOf(closed.body)], [409, 'invalid-state']);
  assert.equal((await edit(p.guest, tripId, claimed.id, { done: true, version: 2 })).status, 409);
  assert.equal((await drop(p.guest, tripId, claimed.id, 2)).status, 409);
});

test('sınır (RES-01): plan başına 100 etkin öğe; silinen sayılmaz; şablon sığmazsa 409; tüm adlar varsa 409', async () => {
  const p = await party('limit');
  const tripId = p.trip.id;
  await asOwner(
    `INSERT INTO trips.checklist_item (trip_id, name, created_by_member_id)
       SELECT $1, 'Öğe ' || g, $2 FROM generate_series(1, 90) g`,
    [tripId, p.orgId],
  );
  // 90 + 12 > 100: şablon sığmaz.
  const tooMany = await add(p.guest, tripId, { template: 'camping' });
  assert.deepEqual([tooMany.status, codeOf(tooMany.body), tooMany.body.limit], [409, 'resource-limit-reached', 'checklist_items']);
  await asOwner(
    `INSERT INTO trips.checklist_item (trip_id, name, created_by_member_id)
       SELECT $1, 'Öğe ' || g, $2 FROM generate_series(91, 99) g`,
    [tripId, p.orgId],
  );
  const [last] = added(await add(p.guest, tripId, { name: 'Yüzüncü' }));
  const over = await add(p.guest, tripId, { name: 'Fazla' });
  assert.deepEqual([over.status, codeOf(over.body), over.body.limit], [409, 'resource-limit-reached', 'checklist_items']);
  assert.equal((await drop(p.guest, tripId, last?.id ?? '', 1)).status, 204);
  added(await add(p.guest, tripId, { name: 'Yeniden' }));

  // Şablondaki bütün adlar listede varsa eklenecek öğe kalmaz: 409.
  const q = await party('names');
  for (const name of ['çadır', 'uyku tulumu', 'mat', 'kamp ocağı', 'gaz tüpü', 'su bidonu', 'mangal kömürü', 'kafa lambası', 'ilk yardım çantası', 'sinek kovucu', 'çöp poşeti', 'POWERBANK']) {
    added(await add(q.org, q.trip.id, { name }));
  }
  const none = await add(q.org, q.trip.id, { template: 'camping' });
  assert.deepEqual([none.status, codeOf(none.body)], [409, 'invalid-state']);
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      'invite-preview': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  await app.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`checklist.%.${run}@example.test`],
  );
});
