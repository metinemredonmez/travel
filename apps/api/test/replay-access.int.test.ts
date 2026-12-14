// Idempotent tekrarda güncel erişim (denetim D-01; 41 §9.2; AZ-01, AZ-03, AZ-04, BUS-03): saklı yanıt, aktörün plandaki
// güncel üyeliği ve uçun rol kapısı denetlenmeden dönmez. Gerçek PostgreSQL + Valkey; dışarıya istek yok.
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

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Item = Schemas['ChecklistItem'];
type Invite = Schemas['TripInviteCreated'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Item;
  limit?: string;
  errors?: { pointer: string; code: string }[];
}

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
    [`replay.${label}.${run}@example.test`, displayName],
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

const errorFree = (b: unknown) => JSON.stringify(b);

async function memberVersion(memberId: string): Promise<number> {
  const [m] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [memberId]);
  if (!m) throw new Error('üye yok');
  return m.version;
}

const setRole = async (org: Client, tripId: string, memberId: string, role: string) => {
  const r = await call('PATCH', `/v1/trips/${tripId}/members/${memberId}`, org, { role, version: await memberVersion(memberId) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};
const remove = async (org: Client, tripId: string, memberId: string) => {
  const r = await call('DELETE', `/v1/trips/${tripId}/members/${memberId}?version=${await memberVersion(memberId)}`, org);
  assert.equal(r.status, 204, JSON.stringify(r.body));
};
const invite = (client: Client, tripId: string, k: string) =>
  call<Invite & ProblemBody>('POST', `/v1/trips/${tripId}/invites`, client, { maxUses: 5 }, { 'idempotency-key': k });
const addItem = (client: Client, tripId: string, k: string) =>
  call<{ items: Item[] } & ProblemBody>('POST', `/v1/trips/${tripId}/checklist-items`, client, { name: 'Çadır' }, { 'idempotency-key': k });

test('rolü düşen ortak organizatör saklı davet yanıtını (token) alamaz; plandan çıkarılınca tekrarlar 404', async () => {
  const p = await party('role');
  const tripId = p.trip.id;
  await setRole(p.org, tripId, p.denizId, 'co_organizer');

  // Yetkiliyken: ilk yanıt ve meşru tekrar aynı token'ı döner.
  const k = key();
  const first = await invite(p.deniz, tripId, k);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const again = await invite(p.deniz, tripId, k);
  assert.deepEqual([again.status, again.headers.get('idempotent-replayed'), again.body.token], [201, 'true', first.body.token]);
  const itemKey = key();
  const [item] = (await addItem(p.deniz, tripId, itemKey)).body.items;
  assert.ok(item);

  // Rol düşünce aynı anahtar 403; yanıtta token yok, yeni davet oluşmaz.
  await setRole(p.org, tripId, p.denizId, 'member');
  const demoted = await invite(p.deniz, tripId, k);
  assert.equal(demoted.status, 403, errorFree(demoted.body));
  assert.equal(codeOf(demoted.body), 'forbidden');
  assert.ok(!errorFree(demoted.body).includes(first.body.token));
  assert.equal(demoted.headers.get('idempotent-replayed'), null);
  // Üye olarak eklediği öğenin tekrarı hâlâ geçerli (öğe ekleme üye yetkisi).
  const stillMember = await addItem(p.deniz, tripId, itemKey);
  assert.deepEqual([stillMember.status, stillMember.headers.get('idempotent-replayed'), stillMember.body.items[0]?.id], [201, 'true', item.id]);

  // Plandan çıkarılınca iki tekrar da tek tip 404.
  await remove(p.org, tripId, p.denizId);
  const removedInvite = await invite(p.deniz, tripId, k);
  assert.equal(removedInvite.status, 404, errorFree(removedInvite.body));
  assert.ok(!errorFree(removedInvite.body).includes(first.body.token));
  const removedItem = await addItem(p.deniz, tripId, itemKey);
  assert.equal(removedItem.status, 404, errorFree(removedItem.body));
  assert.equal(removedItem.headers.get('idempotent-replayed'), null);

  const [n] = await asOwner<{ n: string }>('SELECT count(*) AS n FROM trips.trip_invite WHERE trip_id = $1', [tripId]);
  assert.equal(Number(n?.n), 2); // party() daveti + Deniz'in tek daveti
});

test('hesapla katılımın tekrarı: üyelik bitince saklı yanıt yerine 404; plan oluşturmanın tekrarı yalnız üyeye', async () => {
  const p = await party('join');
  const tripId = p.trip.id;
  const inv = await invite(p.org, tripId, key());
  assert.equal(inv.status, 201, JSON.stringify(inv.body));

  const k = key();
  const body = { privacyNoticeVersion: notice };
  const joined = await call<Join & ProblemBody>('POST', `/v1/invites/${inv.body.token}/join`, p.outsider, body, { 'idempotency-key': k });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const replay = await call<Join & ProblemBody>('POST', `/v1/invites/${inv.body.token}/join`, p.outsider, body, { 'idempotency-key': k });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.memberId], [201, 'true', joined.body.memberId]);

  await remove(p.org, tripId, joined.body.memberId);
  const gone = await call<Join & ProblemBody>('POST', `/v1/invites/${inv.body.token}/join`, p.outsider, body, { 'idempotency-key': k });
  assert.equal(gone.status, 404, errorFree(gone.body));
  assert.equal(codeOf(gone.body), 'invite-unavailable');

  // Plan oluşturma: organizatör tekrarında aynı plan; plan iptal edilip silinince (deleted_at) tekrar 404.
  const tk = key();
  const created = await call<Trip>('POST', '/v1/trips', p.deniz, { title: 'Sapanca' }, { 'idempotency-key': tk });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const createdAgain = await call<Trip>('POST', '/v1/trips', p.deniz, { title: 'Sapanca' }, { 'idempotency-key': tk });
  assert.deepEqual([createdAgain.status, createdAgain.body.id], [201, created.body.id]);
  await asOwner('UPDATE trips.trip SET deleted_at = now() WHERE id = $1', [created.body.id]);
  const deleted = await call<Trip & ProblemBody>('POST', '/v1/trips', p.deniz, { title: 'Sapanca' }, { 'idempotency-key': tk });
  assert.equal(deleted.status, 404, errorFree(deleted.body));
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
    [`replay.%.${run}@example.test`],
  );
});
