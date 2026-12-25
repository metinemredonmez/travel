// Davet linki uçtan uca (GRP-02 AC1–AC6; PRD §6.2–6.3; AUT-03, AZ-01, AZ-02, AZ-04, RES-01, LOG-01, LOG-02; 41 §9.2).
// Gerçek PostgreSQL + Valkey, sentetik katalog; dışarıya istek yok. Katılım (GRP-03) gelene kadar ikinci üye sahip
// bağlantısıyla eklenir. Süresi dolmuş ve kullanım sınırı dolmuş davetler de sahip bağlantısıyla kurulur.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { hashInviteToken, issueInviteToken } from '../src/modules/trips/invite-token.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { sameForEveryone } from './support/cache-ab.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

type Trip = Schemas['Trip'];
type Created = Schemas['TripInviteCreated'];
type Invite = Schemas['TripInvite'];
type Preview = Schemas['InvitePreview'];
interface ProblemBody {
  code: string;
  status: number;
  detail?: string;
  errors?: { pointer: string; code: string }[];
  limit?: string;
  limitClass?: string;
  instance?: string;
  requestId?: string;
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const DAY_MS = 86_400_000;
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

async function newActor(label: string, displayName: string | null = null): Promise<Actor> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`invite.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call<T>(
  method: string,
  path: string,
  actor: Actor | null,
  body?: unknown,
  extra: Record<string, string> = {},
): Promise<Res<T>> {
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

const key = (): string => `k-${uuidv7()}`;
const createInvite = (actor: Actor | null, tripId: string, body: unknown = {}, idemKey = key()) =>
  call<Created>('POST', `/v1/trips/${tripId}/invites`, actor, body, { 'idempotency-key': idemKey });
const listInvites = (actor: Actor | null, tripId: string) => call<{ items: Invite[] }>('GET', `/v1/trips/${tripId}/invites`, actor);
const revoke = (actor: Actor | null, tripId: string, inviteId: string) =>
  call<Record<string, never>>('DELETE', `/v1/trips/${tripId}/invites/${inviteId}`, actor);
const preview = (actor: Actor | null, token: string) => call<Preview>('GET', `/v1/invites/${token}`, actor);

async function newTrip(actor: Actor, title = 'İğneada kampı'): Promise<Trip> {
  const r = await call<Trip>('POST', '/v1/trips', actor, { title }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function invited(actor: Actor, tripId: string, body: unknown = {}): Promise<Created> {
  const r = await createInvite(actor, tripId, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/TripInviteCreated', r.body), []);
  return r.body;
}

async function addMember(tripId: string, actor: Actor, role: 'co_organizer' | 'member'): Promise<string> {
  const id = uuidv7();
  await asOwner(`INSERT INTO trips.trip_member (id, trip_id, user_id, display_name, role) VALUES ($1, $2, $3, 'Üye', $4)`, [
    id,
    tripId,
    actor.userId,
    role,
  ]);
  await asOwner('UPDATE trips.trip SET active_member_count = active_member_count + 1 WHERE id = $1', [tripId]);
  return id;
}

/** Güvenlik olayı ve denetim kaydı istekten sonra yazılabilir (olay yazımı yanıtı bekletmez). */
async function eventually<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 40 && !ok(v); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    v = await read();
  }
  return v;
}

const sha256 = (t: string): Buffer => createHash('sha256').update(t, 'utf8').digest();
const tokensSeen: string[] = [];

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
      read: [{ limit: 500, windowSeconds: 60 }],
      write: [{ limit: 500, windowSeconds: 60 }],
      'invite-preview': [{ limit: 200, windowSeconds: 3_600 }],
      'invite-preview-token': [{ limit: 5, windowSeconds: 3_600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`invite.%.${run}@example.test`],
  );
});

test('üretme: tek seferlik token, yalnız hash saklanır, ilk davet taslağı planlamaya geçirir (AC1, AC2; PRD §6.3)', async () => {
  const ece = await newActor('create', 'Ece');
  const trip = await newTrip(ece);
  assert.equal(trip.status, 'draft');
  const idemKey = key();
  const r = await createInvite(ece, trip.id, {}, idemKey);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/TripInviteCreated', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  const inv = r.body;
  tokensSeen.push(inv.token);
  assert.equal(inv.token.length, 43);
  assert.equal(inv.url, `${ORIGIN}/j/${inv.token}`);
  assert.equal(inv.maxUses, null);
  assert.equal(inv.useCount, 0);
  assert.equal(inv.revokedAt, null);
  assert.equal(inv.createdByMemberId, trip.me.memberId);
  assert.equal(Date.parse(inv.expiresAt) - Date.parse(inv.createdAt), 14 * DAY_MS, 'varsayılan 14 gün');

  const [row] = await asOwner<{ token_hash: Buffer; purpose: string }>(
    'SELECT token_hash, purpose FROM trips.trip_invite WHERE id = $1',
    [inv.id],
  );
  assert.deepEqual(row?.token_hash, sha256(inv.token), 'veritabanında yalnız SHA-256');
  assert.equal(row?.purpose, 'trip_join');

  // PRD §6.3: taslak → planlama, organizatör adına geçiş kaydı; sürüm bir artar.
  const after1 = await call<Trip>('GET', `/v1/trips/${trip.id}`, ece);
  assert.equal(after1.body.status, 'planning');
  assert.equal(after1.body.version, trip.version + 1);
  const transitions = await asOwner<{ from_status: string; to_status: string; actor_kind: string; actor_member_id: string }>(
    'SELECT from_status, to_status, actor_kind, actor_member_id FROM trips.trip_status_transition WHERE trip_id = $1',
    [trip.id],
  );
  assert.deepEqual(transitions, [
    { from_status: 'draft', to_status: 'planning', actor_kind: 'member', actor_member_id: trip.me.memberId },
  ]);

  // Aynı anahtar + aynı gövde: aynı yanıt (aynı token). Kayıtta yanıt yalnız zarf şifreli (41 §9.2).
  const replay = await createInvite(ece, trip.id, {}, idemKey);
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(replay.body, inv);
  const [idem] = await asOwner<{ response_body: unknown; response_body_ciphertext: Buffer | null }>(
    `SELECT response_body, response_body_ciphertext FROM platform.idempotency_key
      WHERE actor_kind = 'user' AND actor_id = $1 AND key = $2`,
    [ece.userId, idemKey],
  );
  assert.equal(idem?.response_body, null);
  assert.ok(idem?.response_body_ciphertext && idem.response_body_ciphertext.length > 64);
  assert.equal(idem.response_body_ciphertext.includes(Buffer.from(inv.token)), false, 'düz token saklanmaz');
  const reused = await createInvite(ece, trip.id, { maxUses: 3 }, idemKey);
  assert.equal(reused.status, 422);
  assert.equal((reused.body as unknown as ProblemBody).code, 'idempotency-key-reused');
  const count = await asOwner('SELECT 1 FROM trips.trip_invite WHERE trip_id = $1', [trip.id]);
  assert.equal(count.length, 1);

  // İkinci davet: en uzun süre ve en yüksek sınır; durum ve sürüm artık değişmez.
  const second = await invited(ece, trip.id, { expiresInDays: 60, maxUses: 30 });
  tokensSeen.push(second.token);
  assert.notEqual(second.token, inv.token);
  assert.equal(second.maxUses, 30);
  assert.equal(Date.parse(second.expiresAt) - Date.parse(second.createdAt), 60 * DAY_MS);
  const after2 = await call<Trip>('GET', `/v1/trips/${trip.id}`, ece);
  assert.equal(after2.body.status, 'planning');
  assert.equal(after2.body.version, after1.body.version);

  // LOG-01: üretim olayı yazılır; olayda token yok (LOG-02).
  const events = await eventually(
    () =>
      asOwner<{ details: unknown }>(
        "SELECT details FROM platform.security_event WHERE event_type = 'invite.created' AND actor_id = $1",
        [ece.userId],
      ),
    (rows) => rows.length >= 2,
  );
  assert.equal(events.length, 2, 'tekrar oynatma ikinci olay yazmaz');
  for (const e of events) assert.equal(JSON.stringify(e.details).includes(inv.token), false);
});

test('girdi: süre 1–60, sınır 1–30, kapalı şema, anahtar zorunlu (AC2; 43-openapi InviteCreateInput)', async () => {
  const ali = await newActor('input', 'Ali');
  const trip = await newTrip(ali);
  for (const body of [{ expiresInDays: 0 }, { expiresInDays: 61 }, { expiresInDays: 1.5 }, { expiresInDays: '14' }, { maxUses: 0 }, { maxUses: 31 }, { token: 'x' }]) {
    const r = await createInvite(ali, trip.id, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    assert.equal((r.body as unknown as ProblemBody).code, 'validation-failed');
  }
  const noKey = await call<ProblemBody>('POST', `/v1/trips/${trip.id}/invites`, ali, {});
  assert.equal(noKey.status, 400);
  assert.equal(noKey.body.code, 'idempotency-key-missing');
  const one = await invited(ali, trip.id, { expiresInDays: 1, maxUses: 1 });
  tokensSeen.push(one.token);
  assert.equal(Date.parse(one.expiresAt) - Date.parse(one.createdAt), DAY_MS);
  const unlimited = await invited(ali, trip.id, { maxUses: null });
  tokensSeen.push(unlimited.token);
  assert.equal(unlimited.maxUses, null);
  const none = await asOwner('SELECT 1 FROM trips.trip_invite WHERE trip_id = $1', [trip.id]);
  assert.equal(none.length, 2, 'reddedilen istek kayıt bırakmaz');
});

test('yetki ve durum: üye olmayan 404, üye 403, oturumsuz 401; kapanmış planda üretim 409, liste ve iptal açık', async () => {
  const owner = await newActor('gate-owner', 'Org');
  const member = await newActor('gate-member', 'Üye');
  const co = await newActor('gate-co', 'Ortak');
  const stranger = await newActor('gate-stranger', 'Yabancı');
  const trip = await newTrip(owner);
  const inv = await invited(owner, trip.id);
  tokensSeen.push(inv.token);
  await addMember(trip.id, member, 'member');
  await addMember(trip.id, co, 'co_organizer');

  for (const r of [await createInvite(stranger, trip.id), await listInvites(stranger, trip.id), await revoke(stranger, trip.id, inv.id)]) {
    assert.equal(r.status, 404);
    assert.equal((r.body as unknown as ProblemBody).code, 'not-found');
  }
  for (const r of [await createInvite(member, trip.id), await listInvites(member, trip.id), await revoke(member, trip.id, inv.id)]) {
    assert.equal(r.status, 403);
    assert.equal((r.body as unknown as ProblemBody).code, 'forbidden');
  }
  for (const r of [await createInvite(null, trip.id), await listInvites(null, trip.id), await revoke(null, trip.id, inv.id)]) {
    assert.equal(r.status, 401);
  }
  for (const bad of ['not-a-uuid', '00000000-0000-4000-8000-000000000000', uuidv7()]) {
    assert.equal((await createInvite(owner, bad)).status, 404);
    assert.equal((await listInvites(owner, bad)).status, 404);
  }
  const [still] = await asOwner<{ revoked_at: Date | null }>('SELECT revoked_at FROM trips.trip_invite WHERE id = $1', [inv.id]);
  assert.equal(still?.revoked_at, null, 'reddedilen iptal etkisiz');

  // Ortak organizatör üretir ve listeler (PRD §6.2).
  const byCo = await invited(co, trip.id);
  tokensSeen.push(byCo.token);
  assert.notEqual(byCo.createdByMemberId, trip.me.memberId);
  assert.equal((await listInvites(co, trip.id)).status, 200);

  // Kapanmış planda yeni davet yok; liste ve iptal açık (43-openapi x-trip-states).
  const current = await call<Trip>('GET', `/v1/trips/${trip.id}`, owner);
  const cancelled = await call<Trip>('POST', `/v1/trips/${trip.id}/status`, owner, { to: 'cancelled', version: current.body.version });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  const closed = await createInvite(owner, trip.id);
  assert.equal(closed.status, 409);
  assert.equal((closed.body as unknown as ProblemBody).code, 'invalid-state');
  assert.equal((await listInvites(owner, trip.id)).status, 200);
  assert.equal((await revoke(owner, trip.id, inv.id)).status, 204);
});

test('etkin davet sınırı 10; iptal edilen sayılmaz; eşzamanlı üretimde de aşılmaz (RES-01)', async () => {
  const deniz = await newActor('limit', 'Deniz');
  const trip = await newTrip(deniz);
  const made: Created[] = [];
  for (let i = 0; i < 10; i += 1) made.push(await invited(deniz, trip.id));
  const over = await createInvite(deniz, trip.id);
  assert.equal(over.status, 409);
  assert.equal((over.body as unknown as ProblemBody).code, 'resource-limit-reached');
  assert.equal((over.body as unknown as ProblemBody).limit, 'trip_invites');
  assert.equal((await revoke(deniz, trip.id, (made[0] as Created).id)).status, 204);
  await invited(deniz, trip.id);

  const race = await newTrip(deniz, 'Yarış planı');
  for (let i = 0; i < 9; i += 1) await invited(deniz, race.id);
  const results = await Promise.all([createInvite(deniz, race.id), createInvite(deniz, race.id), createInvite(deniz, race.id)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
  const active = await asOwner('SELECT 1 FROM trips.trip_invite WHERE trip_id = $1 AND revoked_at IS NULL', [race.id]);
  assert.equal(active.length, 10);
});

test('liste ve iptal: token yok, en yeni önce; iptal anında geçersiz, tekrar 204, başka planın daveti 404 (AC2)', async () => {
  const banu = await newActor('list', 'Banu');
  const trip = await newTrip(banu);
  const other = await newTrip(banu, 'Başka plan');
  const a = await invited(banu, trip.id);
  const b = await invited(banu, trip.id, { maxUses: 5 });
  const foreign = await invited(banu, other.id);
  tokensSeen.push(a.token, b.token, foreign.token);

  const before1 = await preview(null, a.token);
  assert.equal(before1.status, 200);
  assert.equal((await revoke(banu, trip.id, a.id)).status, 204);
  const gone = await preview(null, a.token);
  assert.equal(gone.status, 404);
  assert.equal((gone.body as unknown as ProblemBody).code, 'invite-unavailable');
  assert.equal((await revoke(banu, trip.id, a.id)).status, 204, 'tekrar iptal güvenli');
  assert.equal((await revoke(banu, trip.id, foreign.id)).status, 404, 'başka planın daveti');
  assert.equal((await revoke(banu, trip.id, uuidv7())).status, 404);
  assert.equal((await revoke(banu, trip.id, 'not-a-uuid')).status, 404);
  assert.equal((await preview(null, foreign.token)).status, 200, 'başka plandaki davet etkilenmez');

  const [row] = await asOwner<{ revoked_at: Date | null; revoked_by_member_id: string | null }>(
    'SELECT revoked_at, revoked_by_member_id FROM trips.trip_invite WHERE id = $1',
    [a.id],
  );
  assert.ok(row?.revoked_at);
  assert.equal(row.revoked_by_member_id, trip.me.memberId);
  const audits = await asOwner<{ actor_id: string; trip_id: string; outcome: string }>(
    "SELECT actor_id, trip_id, outcome FROM platform.audit_log WHERE action = 'trips.invite.revoke' AND object_id = $1",
    [a.id],
  );
  assert.deepEqual(audits, [{ actor_id: banu.userId, trip_id: trip.id, outcome: 'success' }], 'denetim kaydı bir kez');

  const list = await listInvites(banu, trip.id);
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Object.keys(list.body), ['items']);
  for (const item of list.body.items) assert.deepEqual(validate('#/components/schemas/TripInvite', item), []);
  assert.deepEqual(
    list.body.items.map((i) => i.id),
    [b.id, a.id],
  );
  for (const item of list.body.items) {
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'createdByMemberId', 'expiresAt', 'id', 'maxUses', 'revokedAt', 'useCount']);
  }
  assert.ok(list.body.items[1]?.revokedAt);
  assert.equal(list.body.items[0]?.maxUses, 5);
  assert.equal(JSON.stringify(list.body).includes(b.token), false);
});

test('önizleme: plan adı, bölge, tarih; üye adı ve sayısı yok; anonim; zaten üye; dolu (AC4, AC5)', async () => {
  const ece = await newActor('preview', 'Ece Yılmaz');
  const other = await newActor('preview-other', 'Başkası');
  const trip = await newTrip(ece, 'Sapanca hafta sonu');
  await asOwner(`UPDATE trips.trip SET region_hint_id = $2, date_window = '[2027-05-15,2027-05-17)' WHERE id = $1`, [
    trip.id,
    S.regionSapancaKartepe,
  ]);
  const inv = await invited(ece, trip.id);
  tokensSeen.push(inv.token);
  const r = await preview(null, inv.token);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/InvitePreview', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  // AZ-03 (Codex 3): geçerli token'la başarılı önizleme A, B ve anonim için saklanmaz; çerez yazılmaz. Ayrı davetle
  // (token başına saatlik önizleme sınırı 5; bu testin geri kalanı aynı token'la 4 istek daha yapar).
  const cacheInv = await invited(ece, trip.id);
  tokensSeen.push(cacheInv.token);
  const stranger = await newActor('preview-b', 'Can');
  assert.deepEqual(await sameForEveryone(`${base}/v1/invites/${cacheInv.token}`, { a: ece.cookie, b: stranger.cookie }), { status: 200, shareable: false });
  assert.deepEqual(Object.keys(r.body).sort(), ['alreadyMember', 'full', 'ogImageUrl', 'privacyNotice', 'trip']);
  assert.deepEqual(r.body.trip, {
    title: 'Sapanca hafta sonu',
    regionName: 'Sapanca–Kartepe',
    dateRange: { start: '2027-05-15', end: '2027-05-16' },
    status: 'planning',
  });
  assert.equal(r.body.full, false);
  assert.equal(r.body.alreadyMember, false);
  assert.deepEqual(r.body.privacyNotice, { version: 'test-1', url: `${ORIGIN}/aydinlatma` });
  assert.equal(JSON.stringify(r.body).includes('Ece'), false, 'üye adı yok');
  // İmza veritabanında (denetim D-02): davet kimliği ve plan sürümüne bağlı, 16 bayt base64url.
  const [og] = await asOwner<{ sig: string }>('SELECT trips.invite_card_sig($1) AS sig', [hashInviteToken(inv.token)]);
  assert.match(og?.sig ?? '', /^[A-Za-z0-9_-]{22}$/);
  assert.equal(r.body.ogImageUrl, `${ORIGIN}/og/invites/${inv.id}.${og?.sig}.png`);
  assert.equal(r.body.ogImageUrl.includes(inv.token), false, 'OG adresinde token yok');

  assert.equal((await preview(ece, inv.token)).body.alreadyMember, true);
  assert.equal((await preview(other, inv.token)).body.alreadyMember, false);

  // Önizleme durum değiştirmez (botlar linki tüketemez).
  const [counts] = await asOwner<{ use_count: number; active_member_count: number }>(
    'SELECT i.use_count, t.active_member_count FROM trips.trip_invite i JOIN trips.trip t ON t.id = i.trip_id WHERE i.id = $1',
    [inv.id],
  );
  assert.deepEqual(counts, { use_count: 0, active_member_count: 1 });

  // Plan dolu: önizleme açılır, `full` (AC4). Sayaç geri alınır.
  await asOwner('UPDATE trips.trip SET active_member_count = max_members WHERE id = $1', [trip.id]);
  const full = await preview(null, inv.token);
  assert.equal(full.status, 200);
  assert.equal(full.body.full, true);
  await asOwner('UPDATE trips.trip SET active_member_count = 1 WHERE id = $1', [trip.id]);
});

test('tek tip 404: yanlış, biçimsiz, iptal, süresi ya da kullanım sınırı dolmuş, kapanmış ve silinmiş plan (AC6, AZ-04)', async () => {
  const org = await newActor('uniform', 'Org');
  const trip = await newTrip(org);
  const revoked = await invited(org, trip.id);
  await revoke(org, trip.id, revoked.id);
  const memberId = trip.me.memberId;
  const expired = issueInviteToken();
  await asOwner(
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, created_at, expires_at)
     VALUES ($1, $2, $3, $4, now() - interval '20 days', now() - interval '6 days')`,
    [uuidv7(), trip.id, expired.hash, memberId],
  );
  const usedUp = issueInviteToken();
  await asOwner(
    `INSERT INTO trips.trip_invite (id, trip_id, token_hash, created_by_member_id, expires_at, max_uses, use_count)
     VALUES ($1, $2, $3, $4, now() + interval '1 day', 1, 1)`,
    [uuidv7(), trip.id, usedUp.hash, memberId],
  );
  const closedTrip = await newTrip(org, 'Kapanan plan');
  const closedInvite = await invited(org, closedTrip.id);
  const v = await call<Trip>('GET', `/v1/trips/${closedTrip.id}`, org);
  assert.equal((await call('POST', `/v1/trips/${closedTrip.id}/status`, org, { to: 'cancelled', version: v.body.version })).status, 200);
  const deletedTrip = await newTrip(org, 'Silinen plan');
  const deletedInvite = await invited(org, deletedTrip.id);
  await asOwner('UPDATE trips.trip SET deleted_at = now() WHERE id = $1', [deletedTrip.id]);
  const valid = await invited(org, trip.id);
  tokensSeen.push(revoked.token, expired.token, usedUp.token, closedInvite.token, deletedInvite.token, valid.token);

  const cases: [string, string][] = [
    ['yanlış', issueInviteToken().token],
    ['kısa', 'abc'],
    ['uzun', 'a'.repeat(65)],
    ['karakter', `${'a'.repeat(30)}.${'b'.repeat(10)}`],
    ['iptal', revoked.token],
    ['süresi dolmuş', expired.token],
    ['kullanım dolu', usedUp.token],
    ['kapanmış plan', closedInvite.token],
    ['silinmiş plan', deletedInvite.token],
  ];
  // İstek kimliği ve yol her yanıtta farklıdır; geri kalan her alan aynı olmalı.
  const strip = (b: ProblemBody): Omit<ProblemBody, 'instance' | 'requestId'> =>
    Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'instance' && k !== 'requestId')) as Omit<ProblemBody, 'instance' | 'requestId'>;
  const names = (h: Headers): string[] => [...h.keys()].filter((k) => k !== 'date').sort();
  let baseline: { body: Omit<ProblemBody, 'instance' | 'requestId'>; headers: string[]; cache: string | null } | undefined;
  for (const [label, token] of cases) {
    const r = await preview(null, token);
    assert.equal(r.status, 404, label);
    const body = r.body as unknown as ProblemBody;
    assert.equal(body.code, 'invite-unavailable', label);
    assert.equal(body.detail, 'Bu davet geçerli değil; organizatörden yeni link isteyin.');
    const shape = { body: strip(body), headers: names(r.headers), cache: r.headers.get('cache-control') };
    if (!baseline) baseline = shape;
    else assert.deepEqual(shape, baseline, `${label} yanıtı diğerlerinden ayırt edilebiliyor`);
  }
  assert.equal((await preview(null, valid.token)).status, 200, 'geçerli davet aynı planda açılır');

  // LOG-02: hiçbir olay kaydında token ya da hash yok.
  const rows = await eventually(
    () =>
      asOwner<{ route: string | null; reason_code: string | null; details: unknown }>(
        "SELECT route, reason_code, details FROM platform.security_event WHERE event_type = 'invite.preview.denied'",
      ),
    (r) => r.length >= cases.length,
  );
  assert.ok(rows.length >= cases.length);
  const dump = JSON.stringify(rows);
  for (const t of [...tokensSeen, ...cases.map(([, t]) => t)]) {
    if (t.length >= 22) assert.equal(dump.includes(t), false);
  }
  assert.ok(rows.every((e) => e.route === '/v1/invites/{token}'), 'olayda rota şablonu, gerçek yol değil');
});

test('hız sınırı: token başına sınır ayrı sayılır, başlıklara yazılmaz (RES-01; 43-api §7)', async () => {
  await roomInWindow();
  const org = await newActor('rate', 'Org');
  const trip = await newTrip(org);
  const inv = await invited(org, trip.id);
  tokensSeen.push(inv.token);
  for (let i = 0; i < 5; i += 1) {
    const r = await preview(null, inv.token);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('ratelimit-limit'), '200', 'başlıklar IP sınıfının; token boyutu sızmaz');
  }
  const limited = await preview(null, inv.token);
  assert.equal(limited.status, 429);
  assert.equal((limited.body as unknown as ProblemBody).limitClass, 'invite-preview-token');
  // Başka token aynı IP'den açılır.
  const other = await invited(org, trip.id);
  tokensSeen.push(other.token);
  assert.equal((await preview(null, other.token)).status, 200);
});
