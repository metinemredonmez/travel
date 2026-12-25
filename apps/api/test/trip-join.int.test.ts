// Davete katılım ve plana bağlı misafir oturumu uçtan uca (GRP-03 AC1–AC5; GRP-02 AC4–AC6; 41 §3.2, §9.1;
// AUT-02, AUT-03, AZ-02, AZ-04, SES-01, SES-02, SES-04, BUS-02, WEB-03, LOG-02).
// Gerçek PostgreSQL + Valkey, sentetik katalog; dışarıya istek yok. Her istemci kendi çerez kavanozunu taşır:
// yanıttaki Set-Cookie başlıkları tarayıcı gibi işlenir (Max-Age=0 siler).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { GUEST_COOKIE, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { type CaptchaStub, startCaptchaStub } from './support/captcha-stub.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

type Trip = Schemas['Trip'];
type Created = Schemas['TripInviteCreated'];
type Preview = Schemas['InvitePreview'];
type Join = Schemas['JoinResult'];
interface ProblemBody {
  code: string;
  status: number;
  errors?: { pointer: string; code: string }[];
  limit?: string;
  limitClass?: string;
  instance?: string;
  requestId?: string;
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';

/** Tarayıcı benzeri istemci: çerez kavanozu ve (kullanıcıysa) hesap kimliği. */
interface Client {
  jar: Map<string, string>;
  userId?: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
  setCookies: string[];
}

const browser = (): Client => ({ jar: new Map() });

async function newUser(label: string, displayName: string | null = null): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`join.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, csrf]]) };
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

async function call<T>(
  method: string,
  path: string,
  client: Client | null,
  body?: unknown,
  extra: Record<string, string> = {},
  opts: { csrf?: boolean } = {},
): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined && opts.csrf !== false) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const setCookies = res.headers.getSetCookie();
  if (client) absorb(client, setCookies);
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers, setCookies };
}

const key = (): string => `k-${uuidv7()}`;
const join = (client: Client | null, token: string, body: Record<string, unknown>, idemKey = key()) =>
  call<Join>('POST', `/v1/invites/${token}/join`, client, body, { 'idempotency-key': idemKey });
const guestBody = (displayName = 'Mert', extra: Record<string, unknown> = {}) => ({ displayName, privacyNoticeVersion: notice, ...extra });

async function newTrip(owner: Client, title = 'İğneada kampı'): Promise<Trip> {
  const r = await call<Trip>('POST', '/v1/trips', owner, { title }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function invited(owner: Client, tripId: string, body: unknown = {}): Promise<Created> {
  const r = await call<Created>('POST', `/v1/trips/${tripId}/invites`, owner, body, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  tokensSeen.push(r.body.token);
  return r.body;
}

async function joinedAsGuest(token: string, name = 'Mert'): Promise<{ client: Client; result: Join }> {
  const client = browser();
  const r = await join(client, token, guestBody(name));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client, result: r.body };
}

async function counts(tripId: string): Promise<{ use_count: number; active: number }> {
  const [row] = await asOwner<{ use_count: number; active: number }>(
    `SELECT coalesce(sum(i.use_count), 0)::int AS use_count, t.active_member_count AS active
       FROM trips.trip t LEFT JOIN trips.trip_invite i ON i.trip_id = t.id WHERE t.id = $1 GROUP BY t.id`,
    [tripId],
  );
  if (!row) throw new Error('plan yok');
  return row;
}

async function eventually<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 40 && !ok(v); i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    v = await read();
  }
  return v;
}

const strip = (b: ProblemBody) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'instance' && k !== 'requestId'));
const sha256 = (t: string): Buffer => createHash('sha256').update(t, 'utf8').digest();
const tokensSeen: string[] = [];
let captcha: CaptchaStub;

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  // Bütün istekler aynı IP'den: kapı ve token sınıfı yüksek; IP + plan sınıfı PRD değerinde (10/saat), her test
  // kendi planını kullanır ve sınırın altında kalır. CAPTCHA yerel taklitle açık (AC5 aşımı; captcha-stub.ts).
  const captchaSecret = `yerel-${uuidv7()}`;
  captcha = await startCaptchaStub({ secret: captchaSecret, hostname: '127.0.0.1', action: 'trip_join' });
  useTestEnv({
    CAPTCHA_PROVIDER: 'turnstile',
    CAPTCHA_SECRET: captchaSecret,
    CAPTCHA_STUB_BASE_URL: captcha.url,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      'report-place': [{ limit: 100, windowSeconds: 3_600 }],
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
  await captcha.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`join.%.${run}@example.test`],
  );
});

test('misafir katılımı: 201, plana bağlı oturum çerezi, aydınlatma kaydı, sayaçlar birer artar (AC1–AC3)', async () => {
  const ece = await newUser('guest-org', 'Ece');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id, { maxUses: 5 });
  const pre = await call<Preview>('GET', `/v1/invites/${inv.token}`, null);
  assert.equal(pre.body.privacyNotice.version, notice, 'katılım ekranı aydınlatma sürümünü önizlemeden alır');

  const guest = browser();
  const r = await join(guest, inv.token, guestBody('  Mert  ', { email: 'Mert@Example.TEST' }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/JoinResult', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.body.tripId, trip.id);
  assert.equal(r.body.role, 'guest');
  assert.equal(r.body.sessionType, 'guest');
  assert.equal(r.body.alreadyMember, false);
  assert.ok(typeof r.body.csrfToken === 'string' && r.body.csrfToken.length > 20);
  const gsid = r.setCookies.find((c) => c.startsWith(`${GUEST_COOKIE}=`)) ?? '';
  assert.match(gsid, /; Path=\/; Secure; SameSite=Lax; Max-Age=\d+; HttpOnly$/);
  const maxAge = Number(/Max-Age=(\d+)/.exec(gsid)?.[1]);
  assert.ok(maxAge > 179 * 86_400 && maxAge <= 180 * 86_400, `mutlak tavan 180 gün: ${maxAge}`);
  assert.equal(guest.jar.get(CSRF_COOKIE), r.body.csrfToken);
  assert.ok(!r.setCookies.some((c) => c.startsWith(`${SESSION_COOKIE}=`)), 'misafire kullanıcı çerezi kurulmaz');

  const [member] = await asOwner<{ display_name: string; email: string; role: string; user_id: string | null; via: boolean }>(
    `SELECT m.display_name, m.guest_email_normalized AS email, m.role, m.user_id, m.joined_via_invite_id = $2 AS via
       FROM trips.trip_member m WHERE m.id = $1`,
    [r.body.memberId, inv.id],
  );
  assert.deepEqual(member, { display_name: 'Mert', email: 'mert@example.test', role: 'guest', user_id: null, via: true });
  assert.deepEqual(await counts(trip.id), { use_count: 1, active: 2 });
  const consent = await asOwner<{ purpose: string; version: string }>(
    "SELECT purpose, document_version AS version FROM identity.consent_record WHERE subject_type = 'guest_member' AND subject_id = $1",
    [r.body.memberId],
  );
  assert.deepEqual(consent, [{ purpose: 'privacy_notice', version: notice }]);
  const audit = await asOwner<{ actor_kind: string; trip_id: string }>(
    "SELECT actor_kind, trip_id FROM platform.audit_log WHERE action = 'trips.member.join' AND object_id = $1",
    [r.body.memberId],
  );
  assert.deepEqual(audit, [{ actor_kind: 'guest', trip_id: trip.id }]);
  const [session] = await asOwner<{ kind: string; trip: string; idle_days: number }>(
    `SELECT kind, guest_trip_id AS trip, round(extract(epoch FROM idle_expires_at - created_at) / 86400)::int AS idle_days
       FROM identity.session WHERE guest_member_id = $1`,
    [r.body.memberId],
  );
  assert.deepEqual(session, { kind: 'guest', trip: trip.id, idle_days: 30 });

  // AC3: misafir yalnız bu planı görür; başka plan, var olmayan planla aynı 404.
  const get = await call<Trip>('GET', `/v1/trips/${trip.id}`, guest);
  assert.equal(get.status, 200, JSON.stringify(get.body));
  assert.deepEqual(validate('#/components/schemas/Trip', get.body), []);
  const list = await call<{ items: Schemas['TripSummary'][] }>('GET', '/v1/trips', guest);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items.map((t) => [t.id, t.role]), [[trip.id, 'guest']]);
  const other = await newTrip(ece, 'Başka plan');
  const missing = await call<ProblemBody>('GET', `/v1/trips/${other.id}`, guest);
  const never = await call<ProblemBody>('GET', `/v1/trips/${uuidv7()}`, guest);
  assert.equal(missing.status, 404);
  assert.deepEqual(strip(missing.body), strip(never.body));

  // Misafir davet yönetemez (GRP-02 AC1): üyelik var, rol yetmez → 403.
  const inviteList = await call<ProblemBody>('GET', `/v1/trips/${trip.id}/invites`, guest);
  const inviteCreate = await call<ProblemBody>('POST', `/v1/trips/${trip.id}/invites`, guest, {}, { 'idempotency-key': key() });
  const inviteRevoke = await call<ProblemBody>('DELETE', `/v1/trips/${trip.id}/invites/${inv.id}`, guest);
  assert.deepEqual([inviteList.status, inviteCreate.status, inviteRevoke.status], [403, 403, 403]);
  assert.equal(inviteCreate.body.code, 'forbidden');
  // Hesap gerektiren uç misafire kapalı.
  assert.equal((await call<ProblemBody>('GET', '/v1/me', guest)).status, 401);
  assert.equal((await call<ProblemBody>('POST', '/v1/trips', guest, { title: 'Misafir planı' }, { 'idempotency-key': key() })).status, 401);
  // Önizleme misafiri tanır.
  const again = await call<Preview>('GET', `/v1/invites/${inv.token}`, guest);
  assert.equal(again.body.alreadyMember, true);
});

test('misafir CSRF ve yer bildirimi: çift çerez misafir oturumuna bağlı; bildirim kaynağı misafir (WEB-03, PLC-04)', async () => {
  const ece = await newUser('csrf-org', 'Ece');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const { client: guest, result } = await joinedAsGuest(inv.token, 'Deniz');
  const body = { reason: 'closed' };
  const noCsrf = await call<ProblemBody>('POST', `/v1/places/${S.placeCamp}/reports`, guest, body, {}, { csrf: false });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.code, 'csrf-failed');
  // Kullanıcı oturumuna bağlı CSRF değeri misafir oturumunda geçmez.
  const foreign = await call<ProblemBody>('POST', `/v1/places/${S.placeCamp}/reports`, guest, body, {
    [CSRF_HEADER]: ece.jar.get(CSRF_COOKIE) as string,
  }, { csrf: false });
  assert.equal(foreign.status, 403);
  const ok = await call<Schemas['ReportReceipt']>('POST', `/v1/places/${S.placeCamp}/reports`, guest, body, { 'idempotency-key': key() });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const [row] = await asOwner<{ source: string; member: string; user: string | null }>(
    'SELECT source, reporter_member_id AS member, reporter_user_id AS "user" FROM catalog.report WHERE id = $1',
    [ok.body.id],
  );
  assert.deepEqual(row, { source: 'guest', member: result.memberId, user: null });
});

test('aynı tarayıcı aynı plana döner; başka plan çakışma, isteyince değiştirir (AC4; guest-session-conflict)', async () => {
  const ece = await newUser('conflict-org', 'Ece');
  const tripA = await newTrip(ece, 'Plan A');
  const tripB = await newTrip(ece, 'Plan B');
  const invA = await invited(ece, tripA.id);
  const invB = await invited(ece, tripB.id);
  const { client: guest, result: first } = await joinedAsGuest(invA.token);
  const oldCookie = guest.jar.get(GUEST_COOKIE) as string;

  const back = await join(guest, invA.token, guestBody('Başka ad'));
  assert.equal(back.status, 201, JSON.stringify(back.body));
  assert.deepEqual(validate('#/components/schemas/JoinResult', back.body), []);
  assert.deepEqual([back.body.memberId, back.body.alreadyMember, back.body.csrfToken], [first.memberId, true, null]);
  assert.ok(!back.setCookies.some((c) => c.startsWith(`${GUEST_COOKIE}=`)), 'aynı plana dönüşte yeni oturum açılmaz');
  assert.deepEqual(await counts(tripA.id), { use_count: 1, active: 2 });

  const conflict = await join(guest, invB.token, guestBody());
  assert.equal(conflict.status, 409);
  assert.equal((conflict.body as unknown as ProblemBody).code, 'guest-session-conflict');
  assert.deepEqual(await counts(tripB.id), { use_count: 0, active: 1 });

  const replaced = await join(guest, invB.token, guestBody('Mert', { replaceGuestSession: true }));
  assert.equal(replaced.status, 201, JSON.stringify(replaced.body));
  assert.equal(replaced.body.tripId, tripB.id);
  assert.notEqual(replaced.body.memberId, first.memberId);
  assert.notEqual(guest.jar.get(GUEST_COOKIE), oldCookie);
  const [old] = await asOwner<{ reason: string }>(
    "SELECT revoke_reason AS reason FROM identity.session WHERE guest_member_id = $1 AND revoked_at IS NOT NULL",
    [first.memberId],
  );
  assert.equal(old?.reason, 'rotated');
  assert.equal((await call('GET', `/v1/trips/${tripB.id}`, guest)).status, 200);
  assert.equal((await call('GET', `/v1/trips/${tripA.id}`, guest)).status, 404);
  // Eski çerez artık oturum değildir; A planındaki üyelik kalır (sayaç düşmez).
  const stale: Client = { jar: new Map([[GUEST_COOKIE, oldCookie]]) };
  assert.equal((await call<ProblemBody>('GET', `/v1/trips/${tripA.id}`, stale)).status, 401);
  assert.deepEqual(await counts(tripA.id), { use_count: 1, active: 2 });
});

test('kullanıcı katılımı: üye olur, misafir oturumu açılmaz; tekrar ve organizatör "zaten üye" (AC4)', async () => {
  const ece = await newUser('user-org', 'Ece');
  const banu = await newUser('user-banu', 'Banu');
  const nameless = await newUser('user-nameless');
  const bare = await newUser('user-bare');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);

  const r = await join(banu, inv.token, { privacyNoticeVersion: notice, displayName: 'Yok sayılır', email: 'banu@example.test' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/JoinResult', r.body), []);
  assert.deepEqual([r.body.role, r.body.sessionType, r.body.alreadyMember, r.body.csrfToken], ['member', 'user', false, null]);
  assert.deepEqual(r.setCookies, [], 'kullanıcı katılımında çerez değişmez');
  const [m] = await asOwner<{ display_name: string; user_id: string; email: string | null }>(
    'SELECT display_name, user_id, guest_email_normalized AS email FROM trips.trip_member WHERE id = $1',
    [r.body.memberId],
  );
  assert.deepEqual(m, { display_name: 'Banu', user_id: banu.userId, email: null });
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, banu)).status, 200);

  const again = await join(banu, inv.token, { privacyNoticeVersion: notice });
  assert.deepEqual([again.status, again.body.memberId, again.body.alreadyMember], [201, r.body.memberId, true]);
  const org = await join(ece, inv.token, { privacyNoticeVersion: notice });
  assert.equal(org.status, 201, JSON.stringify(org.body));
  assert.deepEqual(validate('#/components/schemas/JoinResult', org.body), []);
  assert.deepEqual([org.body.role, org.body.alreadyMember], ['organizer', true]);
  assert.deepEqual(await counts(trip.id), { use_count: 1, active: 2 });

  // Hesapta ad yoksa gövdedeki ad, o da yoksa varsayılan.
  const n1 = await join(nameless, inv.token, { privacyNoticeVersion: notice, displayName: 'Can' });
  const n2 = await join(bare, inv.token, { privacyNoticeVersion: notice });
  const names = await asOwner<{ display_name: string }>(
    'SELECT display_name FROM trips.trip_member WHERE id = ANY($1::uuid[]) ORDER BY display_name',
    [[n1.body.memberId, n2.body.memberId]],
  );
  assert.deepEqual(names.map((x) => x.display_name), ['Can', 'Katılımcı']);
});

test('geçersiz davet tek tip 404; kullanım sınırı ve dolu plan; reddedilen katılım sayaç tüketmez; olayda token yok', async () => {
  const ece = await newUser('deny-org', 'Ece');
  const trip = await newTrip(ece);
  const once = await invited(ece, trip.id, { maxUses: 1 });
  await joinedAsGuest(once.token, 'Ali');
  const used = await join(browser(), once.token, guestBody('Veli'));
  const revokedInv = await invited(ece, trip.id);
  assert.equal((await call('DELETE', `/v1/trips/${trip.id}/invites/${revokedInv.id}`, ece)).status, 204);
  const revoked = await join(browser(), revokedInv.token, guestBody());
  const malformed = await join(browser(), 'kisa', guestBody());
  const unknown = await join(browser(), 'A'.repeat(43), guestBody());
  for (const r of [used, revoked, malformed, unknown]) {
    assert.equal(r.status, 404, JSON.stringify(r.body));
    assert.deepEqual(strip(r.body as unknown as ProblemBody), strip(used.body as unknown as ProblemBody));
    assert.equal((r.body as unknown as ProblemBody).code, 'invite-unavailable');
  }

  // Dolu plan: organizatör + 1 kişilik plan.
  const small = await newTrip(ece, 'İki kişilik');
  const smallInv = await invited(ece, small.id);
  await asOwner('UPDATE trips.trip SET max_members = 2 WHERE id = $1', [small.id]);
  await joinedAsGuest(smallInv.token, 'Birinci');
  const full = await join(browser(), smallInv.token, guestBody('İkinci'));
  assert.equal(full.status, 409, JSON.stringify(full.body));
  assert.equal((full.body as unknown as ProblemBody).code, 'resource-limit-reached');
  assert.equal((full.body as unknown as ProblemBody).limit, 'trip_members');
  assert.deepEqual(await counts(small.id), { use_count: 1, active: 2 });

  // Kapanmış plan önizlemeyle aynı 404.
  const closed = await newTrip(ece, 'Kapanacak');
  const closedInv = await invited(ece, closed.id);
  await asOwner("UPDATE trips.trip SET status = 'cancelled', cancel_reason = 'test' WHERE id = $1", [closed.id]);
  const late = await join(browser(), closedInv.token, guestBody());
  assert.equal(late.status, 404);
  assert.deepEqual(await counts(closed.id), { use_count: 0, active: 1 });

  const events = await eventually(
    () => asOwner<{ reason_code: string; route: string | null }>(
      "SELECT reason_code, route FROM platform.security_event WHERE event_type = 'invite.join.denied'",
    ),
    (rows) => rows.some((x) => x.reason_code === 'format') && rows.filter((x) => x.reason_code === 'unavailable').length >= 2,
  );
  assert.ok(events.some((e) => e.reason_code === 'format'));
  assert.ok(events.every((e) => e.route === null || e.route === '/v1/invites/:token/join' || e.route === '/v1/invites/{token}/join'));
});

test('alan kuralları: misafir adı zorunlu, aydınlatma sürümü güncel, e-posta biçimi; hiçbiri sayaç tüketmez (AC1)', async () => {
  const ece = await newUser('fields-org', 'Ece');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const cases: [Record<string, unknown>, string, string][] = [
    [{ privacyNoticeVersion: notice }, '/displayName', 'required'],
    [{ displayName: '   ', privacyNoticeVersion: notice }, '/displayName', 'min_length'],
    [{ displayName: 'Mert‮', privacyNoticeVersion: notice }, '/displayName', 'format'],
    [{ displayName: 'Mert', privacyNoticeVersion: 'eski-surum' }, '/privacyNoticeVersion', 'invariant'],
    [{ displayName: 'Mert', privacyNoticeVersion: notice, email: 'mert@ornek.x' }, '/email', 'format'],
  ];
  for (const [body, pointer, code] of cases) {
    const r = await join(browser(), inv.token, body);
    assert.equal(r.status, 422, JSON.stringify(body));
    const errors = (r.body as unknown as ProblemBody).errors ?? [];
    assert.ok(errors.some((e) => e.pointer === pointer && e.code === code), `${pointer} ${code}: ${JSON.stringify(errors)}`);
    assert.deepEqual(r.setCookies, []);
  }
  assert.deepEqual(await counts(trip.id), { use_count: 0, active: 1 });
});

test('idempotency: tekrar aynı üyeye yeni oturum açar, en çok 3 etkin; farklı gövde ya da aktör 422 (41 §9.1)', async () => {
  const ece = await newUser('idem-org', 'Ece');
  const banu = await newUser('idem-banu', 'Banu');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const k = key();
  const first = browser();
  const r1 = await join(first, inv.token, guestBody('Selin'), k);
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  const cookies = [first.jar.get(GUEST_COOKIE)];
  for (let i = 0; i < 3; i += 1) {
    const lost = browser();
    const rr = await join(lost, inv.token, guestBody('Selin'), k);
    assert.equal(rr.status, 201, JSON.stringify(rr.body));
    assert.equal(rr.headers.get('idempotent-replayed'), 'true');
    assert.deepEqual([rr.body.memberId, rr.body.alreadyMember], [r1.body.memberId, false]);
    assert.ok(typeof rr.body.csrfToken === 'string' && rr.body.csrfToken !== r1.body.csrfToken);
    cookies.push(lost.jar.get(GUEST_COOKIE));
  }
  assert.equal(new Set(cookies).size, 4);
  assert.deepEqual(await counts(trip.id), { use_count: 1, active: 2 });
  const sessions = await asOwner<{ active: boolean }>(
    'SELECT revoked_at IS NULL AS active FROM identity.session WHERE guest_member_id = $1 ORDER BY created_at, id',
    [r1.body.memberId],
  );
  assert.deepEqual(sessions.map((x) => x.active), [false, true, true, true], 'en eski oturum kapanır');
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, first)).status, 401);

  const otherBody = await join(browser(), inv.token, guestBody('Başka'), k);
  assert.equal(otherBody.status, 422);
  assert.equal((otherBody.body as unknown as ProblemBody).code, 'idempotency-key-reused');
  const otherActor = await join(banu, inv.token, guestBody('Selin'), k);
  assert.equal(otherActor.status, 422, 'aynı anahtarla başka aktör saklanan yanıtı alamaz');
  const missing = await call<ProblemBody>('POST', `/v1/invites/${inv.token}/join`, browser(), guestBody());
  assert.equal(missing.status, 400);
  assert.equal(missing.body.code, 'idempotency-key-missing');
});

test('çıkış ve çıkarılma: misafir oturumu kapanır, üyelik kalır; kullanıcı çıkışında misafir CSRF ile sürer (SES-04)', async () => {
  const ece = await newUser('logout-org', 'Ece');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const k = key();
  const { client: guest, result } = await joinedAsGuest(inv.token, 'Ayşe');

  const out = await call<Record<string, never>>('POST', '/v1/auth/logout', guest, {});
  assert.equal(out.status, 204);
  assert.ok(out.setCookies.some((c) => c.startsWith(`${GUEST_COOKIE}=;`) && /Max-Age=0/.test(c)));
  assert.equal(guest.jar.has(GUEST_COOKIE), false);
  const [member] = await asOwner<{ removed: boolean }>('SELECT removed_at IS NOT NULL AS removed FROM trips.trip_member WHERE id = $1', [
    result.memberId,
  ]);
  assert.equal(member?.removed, false, 'çıkış üyeliği bitirmez');

  // scope=all: aynı üyenin bütün oturumları (iki tarayıcı, idempotent tekrarla).
  const a = browser();
  const ra = await join(a, inv.token, guestBody('Oya'), k);
  const b = browser();
  await join(b, inv.token, guestBody('Oya'), k);
  const all = await call('POST', '/v1/auth/logout', a, { scope: 'all' });
  assert.equal(all.status, 204);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, b)).status, 401);
  const reasons = await asOwner<{ reason: string }>(
    'SELECT DISTINCT revoke_reason AS reason FROM identity.session WHERE guest_member_id = $1',
    [ra.body.memberId],
  );
  assert.deepEqual(reasons, [{ reason: 'logout' }]);

  // Aynı tarayıcıda hesap ve misafir: kullanıcı kazanır; kullanıcı çıkınca CSRF misafire bağlanır.
  const { client: both } = await joinedAsGuest(inv.token, 'Ezgi');
  const user = await newUser('logout-both', 'Ezgi');
  both.jar.set(SESSION_COOKIE, user.jar.get(SESSION_COOKIE) as string);
  both.jar.set(CSRF_COOKIE, user.jar.get(CSRF_COOKIE) as string);
  assert.equal((await call('GET', '/v1/me', both)).status, 200, 'iki çerezde kullanıcı oturumu kazanır');
  const userOut = await call('POST', '/v1/auth/logout', both, {});
  assert.equal(userOut.status, 204);
  assert.equal(both.jar.has(SESSION_COOKIE), false);
  assert.equal(both.jar.has(GUEST_COOKIE), true);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, both)).status, 200);
  assert.equal((await call('POST', '/v1/auth/logout', both, {})).status, 204, 'yeni CSRF misafir oturumunda geçer');

  // Çıkarılan misafir: çerez bir sonraki istekte geçersiz; aynı anahtarla tekrar da yeni oturum açamaz.
  const c = browser();
  const k2 = key();
  const rc = await join(c, inv.token, guestBody('Nil'), k2);
  await asOwner("UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed' WHERE id = $1", [rc.body.memberId]);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, c)).status, 401);
  const replay = await join(browser(), inv.token, guestBody('Nil'), k2);
  assert.equal(replay.status, 404);
  assert.equal((replay.body as unknown as ProblemBody).code, 'invite-unavailable');
});

test('IP + plan başına saatte 10 deneme; aşımda captcha-required, sayaç tüketilmez; geçerli CAPTCHA geçirir (AC5, AUT-02, AUT-05)', async () => {
  await roomInWindow();
  const ece = await newUser('limit-org', 'Ece');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const other = await newTrip(ece, 'Başka plan');
  const otherInv = await invited(ece, other.id);
  for (let i = 0; i < 10; i += 1) {
    const r = await join(browser(), inv.token, i % 2 === 0 ? guestBody(`Kişi ${i}`) : { privacyNoticeVersion: notice });
    assert.ok(r.status === 201 || r.status === 422, `${i}: ${r.status}`);
  }
  const blocked = await join(browser(), inv.token, guestBody('On birinci'));
  assert.equal(blocked.status, 429);
  const body = blocked.body as unknown as ProblemBody;
  assert.deepEqual([body.code, body.limitClass], ['captcha-required', 'invite-join-trip']);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.deepEqual(await counts(trip.id), { use_count: 5, active: 6 });

  // AUT-02: ortak NAT'taki meşru katılımcı geçerli CAPTCHA ile katılır; token bir kez değerlendirilir (AUT-05).
  const natKey = key();
  const passed = await join(browser(), inv.token, { ...guestBody('On ikinci'), captchaToken: 'ok-join' }, natKey);
  assert.equal(passed.status, 201, JSON.stringify(passed.body));
  assert.deepEqual(await counts(trip.id), { use_count: 6, active: 7 });
  const reused = await join(browser(), inv.token, { ...guestBody('On üçüncü'), captchaToken: 'ok-join' });
  assert.deepEqual([reused.status, (reused.body as unknown as ProblemBody).code], [429, 'captcha-required']);
  assert.equal(captcha.callsFor('ok-join'), 1);
  // Token parmak izine girmez: aynı anahtarla yeni token'lı tekrar (çerezini kaybetmiş tarayıcı) saklı yanıtı alır,
  // ikinci üye açılmaz.
  const replay = await join(browser(), inv.token, { ...guestBody('On ikinci'), captchaToken: 'ok-join-2' }, natKey);
  assert.equal(replay.status, 201, JSON.stringify(replay.body));
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(await counts(trip.id), { use_count: 6, active: 7 });
  // Başka plan ayrı sayılır.
  assert.equal((await join(browser(), otherInv.token, guestBody())).status, 201);
});

test('kayıtlarda token yok: güvenlik olayı, denetim ve idempotency satırları (LOG-02)', async () => {
  assert.ok(tokensSeen.length > 5);
  const rows = await asOwner<{ blob: string }>(
    `SELECT coalesce(details::text, '') || ' ' || coalesce(route, '') || ' ' || coalesce(reason_code, '') AS blob
       FROM platform.security_event WHERE event_type LIKE 'invite.%'
     UNION ALL
     SELECT coalesce(before::text, '') || coalesce(after::text, '') || coalesce(reason, '') FROM platform.audit_log WHERE action = 'trips.member.join'
     UNION ALL
     SELECT coalesce(response_body::text, '') || route_template FROM platform.idempotency_key WHERE actor_kind = 'invite'`,
  );
  assert.ok(rows.length > 0);
  for (const t of tokensSeen) {
    const forms = [t, sha256(t).toString('hex'), sha256(t).toString('base64url')];
    for (const r of rows) for (const f of forms) assert.ok(!r.blob.includes(f), 'token ya da hash kayda yazıldı');
  }
  const stored = await asOwner<{ body: { csrfToken: unknown } | null }>(
    "SELECT response_body AS body FROM platform.idempotency_key WHERE actor_kind = 'invite' AND response_body IS NOT NULL",
  );
  assert.ok(stored.length > 0);
  assert.ok(stored.every((s) => s.body?.csrfToken === null), 'saklanan yanıtta CSRF değeri yok');
});
