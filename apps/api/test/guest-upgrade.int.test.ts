// Misafiri hesaba yükseltme ve başka cihazdan e-postayla plana dönüş uçtan uca (ACC-04 AC1–AC2; ACC-03 AC2;
// GRP-03 AC4; 43-api §3 Akış 4; AUT-03, AZ-04, BUS-02, SES-02, SES-04, WEB-03).
// Gerçek PostgreSQL + Valkey; e-posta worker'ın yerel dosya taşıyıcısından okunur; dışarıya istek yok. Her istemci
// kendi çerez kavanozunu taşır: yanıttaki Set-Cookie başlıkları tarayıcı gibi işlenir (Max-Age=0 siler).
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { sessionTokenHash } from '../src/modules/identity/credentials.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { GUEST_COOKIE, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Created = Schemas['TripInviteCreated'];
type Join = Schemas['JoinResult'];
type Auth = Schemas['AuthResult'];
type Claim = Schemas['GuestClaimResult'];
interface ProblemBody {
  code: string;
  status: number;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let worker: INestApplicationContext;
let base = '';
let mailDir = '';
let notice = '';

interface Client {
  jar: Map<string, string>;
  userId?: string;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const browser = (): Client => ({ jar: new Map() });
const mail = (label: string): string => `upg.${label}.${run}@example.test`;

async function newUser(label: string, into: Client = browser()): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [mail(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  into.jar.set(SESSION_COOKIE, s.token);
  into.jar.set(CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id));
  into.userId = u.id;
  return into;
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
    if (method !== 'GET' && csrf !== undefined && extra[CSRF_HEADER] === undefined) headers[CSRF_HEADER] = csrf;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;

async function newTrip(owner: Client): Promise<Trip> {
  const r = await call<Trip>('POST', '/v1/trips', owner, { title: 'İğneada kampı' }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function invited(owner: Client, tripId: string, maxUses = 10): Promise<Created> {
  const r = await call<Created>('POST', `/v1/trips/${tripId}/invites`, owner, { maxUses }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function joinAsGuest(token: string, email?: string, client: Client = browser()): Promise<{ client: Client; join: Join }> {
  const body: Record<string, unknown> = { displayName: 'Mert', privacyNoticeVersion: notice };
  if (email !== undefined) body.email = email;
  const r = await call<Join>('POST', `/v1/invites/${token}/join`, client, body, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client, join: r.body };
}

/** Worker'ın yazdığı son, henüz okunmamış kod e-postası (alıcı ve şablon başlığına göre). */
async function readCode(email: string, label: string): Promise<string> {
  const pattern = new RegExp(`${label}: ([0-9]{6})`);
  for (let i = 0; i < 300; i++) {
    const files = (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
    for (const f of files.sort().reverse()) {
      if (seen.has(f)) continue;
      const text = await readFile(join(mailDir, f), 'utf8');
      const m = pattern.exec(text);
      if (text.includes(`To: ${email}\r\n`) && m?.[1]) {
        seen.add(f);
        return m[1];
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Kod e-postası bulunamadı: ${email}`);
}
const seen = new Set<string>();

async function mailsTo(email: string): Promise<number> {
  const files = (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
  const texts = await Promise.all(files.map((f) => readFile(join(mailDir, f), 'utf8')));
  return texts.filter((t) => t.includes(`To: ${email}\r\n`)).length;
}

const UPGRADE = 'Hesap açma ve giriş kodunuz';
const REJOIN = 'Plana dönüş kodunuz';

async function requestCode(client: Client, body: Record<string, unknown>): Promise<Res<Schemas['OtpChallenge'] & ProblemBody>> {
  return call('POST', '/v1/auth/otp/request', client, body);
}

async function verify(client: Client, challengeId: string, code: string, extra: Record<string, unknown> = {}) {
  return call<Auth & ProblemBody>('POST', '/v1/auth/otp/verify', client, { challengeId, code, client: 'web', ...extra });
}

const claim = (client: Client, body: Record<string, unknown>, idemKey = key()) =>
  call<Claim & ProblemBody>('POST', '/v1/me/guest-memberships/claim', client, body, { 'idempotency-key': idemKey });

async function sessionRow(id: string): Promise<{ revoked: boolean; reason: string | null }> {
  const [row] = await asOwner<{ revoked: boolean; reason: string | null }>(
    'SELECT revoked_at IS NOT NULL AS revoked, revoke_reason AS reason FROM identity.session WHERE id = $1',
    [id],
  );
  if (!row) throw new Error('oturum yok');
  return row;
}

async function sessionIdOf(token: string): Promise<string> {
  const [row] = await asOwner<{ id: string }>(
    'SELECT id FROM identity.session WHERE token_hash = $1',
    [sessionTokenHash(token)],
  );
  if (!row) throw new Error('oturum yok');
  return row.id;
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-mail-'));
  useTestEnv({
    MAIL_FILE_DIR: mailDir,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      'auth-otp-request': [{ limit: 1000, windowSeconds: 3600 }],
      'auth-otp-verify': [{ limit: 1000, windowSeconds: 600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  await app.close();
  await worker.close();
  await asOwner(
    `DELETE FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`,
    [`upg.%.${run}@example.test`],
  );
});

test('yükseltme: misafir beta kodsuz hesap açar; bağlama onayla ayrı uçta; rol member, oturum yenilenir, misafir oturumları kapanır', async () => {
  const ece = await newUser('org1');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const { client: mert, join: joined } = await joinAsGuest(inv.token, mail('mert-guest'));
  const guestToken = mert.jar.get(GUEST_COOKIE) as string;
  const guestSession = await sessionIdOf(guestToken);

  // ACC-04: kod misafir çerezindeki üyeye bağlanır; e-posta amaç şablonuyla gider.
  const email = mail('mert-new');
  const req = await requestCode(mert, { email, purpose: 'guest_upgrade' });
  assert.equal(req.status, 202, JSON.stringify(req.body));
  assert.deepEqual(validate('#/components/schemas/OtpChallenge', req.body), []);
  const [ch] = await asOwner<{ purpose: string; trip_member_id: string }>(
    'SELECT purpose, trip_member_id FROM identity.otp_challenge WHERE id = $1',
    [req.body.challengeId],
  );
  assert.deepEqual(ch, { purpose: 'guest_upgrade', trip_member_id: joined.memberId });
  const code = await readCode(email, UPGRADE);

  // ACC-03 AC2: beta kodu yok; misafir üyelik yerine geçer. Doğrulama bağlamaz, bağlanabilir üyeliği bildirir.
  const v = await verify(mert, req.body.challengeId, code);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', v.body), []);
  assert.equal(v.body.isNewUser, true);
  assert.equal(v.body.session.type, 'user');
  assert.deepEqual(v.body.claimableGuestMembership, { tripId: trip.id, memberId: joined.memberId });
  assert.ok(mert.jar.has(SESSION_COOKIE) && mert.jar.get(GUEST_COOKIE) === guestToken, 'iki çerez birlikte');
  const [account] = await asOwner<{ id: string; signup_via: string; redemptions: number }>(
    `SELECT u.id, u.signup_via, (SELECT count(*)::int FROM identity.beta_invite_redemption r WHERE r.user_id = u.id) AS redemptions
       FROM identity.app_user u WHERE u.email_normalized = $1`,
    [email],
  );
  assert.equal(account?.signup_via, 'guest_upgrade');
  assert.equal(account?.redemptions, 0);
  const [member] = await asOwner<{ role: string; user_id: string | null }>('SELECT role, user_id FROM trips.trip_member WHERE id = $1', [
    joined.memberId,
  ]);
  assert.deepEqual(member, { role: 'guest', user_id: null }, 'doğrulama üyeliği bağlamaz');
  const userSessionBefore = await sessionIdOf(mert.jar.get(SESSION_COOKIE) as string);

  // Gövdedeki üye kimliği çerezdekiyle eşleşmeli (AZ-04); CSRF zorunlu.
  const mismatch = await claim(mert, { memberId: ece.userId });
  assert.equal(mismatch.status, 422);
  assert.deepEqual(mismatch.body.errors?.map((e) => [e.pointer, e.code]), [['/memberId', 'invariant']]);
  const noCsrf = await call<ProblemBody>(
    'POST',
    '/v1/me/guest-memberships/claim',
    mert,
    { memberId: joined.memberId },
    { 'idempotency-key': key(), [CSRF_HEADER]: 'yanlis' },
  );
  assert.equal(noCsrf.status, 403);

  const idem = key();
  const ok = await claim(mert, { memberId: joined.memberId }, idem);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/GuestClaimResult', ok.body), []);
  assert.equal(ok.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(
    { outcome: ok.body.outcome, tripId: ok.body.tripId, memberId: ok.body.memberId, role: ok.body.role, merged: ok.body.mergedFromMemberId },
    { outcome: 'linked', tripId: trip.id, memberId: joined.memberId, role: 'member', merged: null },
  );
  assert.equal(mert.jar.has(GUEST_COOKIE), false, 'misafir çerezi silindi');
  assert.equal(mert.jar.get(CSRF_COOKIE), ok.body.csrfToken);
  // SES-02 / SES-04: eski kullanıcı oturumu ve misafir oturumu kapandı.
  assert.deepEqual(await sessionRow(userSessionBefore), { revoked: true, reason: 'rotated' });
  assert.deepEqual(await sessionRow(guestSession), { revoked: true, reason: 'rotated' });
  const [linked] = await asOwner<{ role: string; user_id: string; email: string | null }>(
    'SELECT role, user_id, guest_email_normalized AS email FROM trips.trip_member WHERE id = $1',
    [joined.memberId],
  );
  assert.deepEqual(linked, { role: 'member', user_id: account?.id, email: null });
  const detail = await call<Trip>('GET', `/v1/trips/${trip.id}`, mert);
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.me ? { memberId: detail.body.me.memberId, role: detail.body.me.role } : null, {
    memberId: joined.memberId,
    role: 'member',
  });
  const [audit] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'trips.member.claim' AND object_id = $1",
    [joined.memberId],
  );
  assert.equal(audit?.n, 1);

  // Aynı anahtarla tekrar: misafir çerezi olmasa da saklanan yanıt; CSRF o anki oturuma bağlanır.
  const replay = await claim(mert, { memberId: joined.memberId }, idem);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.body.memberId, joined.memberId);
  assert.equal(mert.jar.get(CSRF_COOKIE), replay.body.csrfToken);
  // Yeni anahtarla: bu tarayıcıda artık misafir oturumu yok.
  const again = await claim(mert, { memberId: joined.memberId });
  assert.equal(again.status, 422);
  // Eski misafir çerezi geçersiz: misafir olarak istek 401.
  const oldGuest: Client = { jar: new Map([[GUEST_COOKIE, guestToken]]) };
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, oldGuest)).status, 401);
});

test('yükseltme kuralları: misafir çerezi gerekli; başka tarayıcıdan ya da bayrak kapalıyken beta kodu; mevcut hesap girer; zaten üye 409', async () => {
  const ece = await newUser('org2');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id);
  const { client: guest, join: joined } = await joinAsGuest(inv.token);

  // Misafir çerezi olmadan yükseltme kodu istenemez; dönüş alanı yalnız guest_rejoin'de.
  const anon = await requestCode(browser(), { email: mail('anon'), purpose: 'guest_upgrade' });
  assert.equal(anon.status, 422);
  const stray = await requestCode(guest, { email: mail('stray'), purpose: 'guest_upgrade', inviteToken: inv.token });
  assert.deepEqual(stray.body.errors?.map((e) => [e.pointer, e.code]), [['/inviteToken', 'unsupported_combination']]);
  // Birleştirme kodu (GRP-14): adres planda başka bir kayda ait değilse yanıt aynı, kod üretilmez ve e-posta gitmez.
  const merge = await requestCode(guest, { email: mail('merge'), purpose: 'guest_merge' });
  assert.equal(merge.status, 202, JSON.stringify(merge.body));
  assert.deepEqual(await asOwner('SELECT 1 FROM identity.otp_challenge WHERE id = $1', [merge.body.challengeId]), []);
  const anonMerge = await requestCode(browser(), { email: mail('merge'), purpose: 'guest_merge' });
  assert.deepEqual(anonMerge.body.errors?.map((e) => [e.pointer, e.code]), [['/purpose', 'unsupported_combination']]);

  // Kod misafir tarayıcısında istendi ama başka tarayıcıda doğrulanıyor: beta kodu yerine geçmez.
  const email = mail('elsewhere');
  const req = await requestCode(guest, { email, purpose: 'guest_upgrade' });
  const code = await readCode(email, UPGRADE);
  const other = await verify(browser(), req.body.challengeId, code);
  assert.equal(other.status, 403);
  assert.equal(other.body.code, 'beta-invite-required');

  // Bayrak kapalıysa (ADM-09) misafir tarayıcısında da beta kodu gerekir.
  await asOwner("UPDATE platform.feature_flag SET enabled = false WHERE key = 'trips.guest_upgrade_bypasses_invite'");
  app.get(FeatureFlags).invalidate();
  try {
    const off = await verify(guest, req.body.challengeId, code);
    assert.equal(off.status, 403);
    assert.equal(off.body.code, 'beta-invite-required');
  } finally {
    await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'trips.guest_upgrade_bypasses_invite'");
    app.get(FeatureFlags).invalidate();
  }

  // Mevcut hesap: aynı akışla giriş yapar, misafir oturumu sürer.
  const existing = mail('existing');
  const [acc] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [existing],
  );
  const req2 = await requestCode(guest, { email: existing, purpose: 'guest_upgrade' });
  const v = await verify(guest, req2.body.challengeId, await readCode(existing, UPGRADE));
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(v.body.isNewUser, false);
  assert.equal(v.body.user?.id, acc?.id);
  assert.deepEqual(v.body.claimableGuestMembership, { tripId: trip.id, memberId: joined.memberId });

  // Hesap bu planda zaten üyeyse misafir kaydı bağlanmaz; onayla (`allowMerge`) mevcut üyeliğe birleşir (GRP-14).
  const asUser: Client = { jar: new Map([...guest.jar].filter(([k]) => k !== GUEST_COOKIE)) };
  const userJoin = await call<Join>(
    'POST',
    `/v1/invites/${inv.token}/join`,
    asUser,
    { privacyNoticeVersion: notice },
    { 'idempotency-key': key() },
  );
  assert.equal(userJoin.status, 201, JSON.stringify(userJoin.body));
  const dup = await claim(guest, { memberId: joined.memberId });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.code, 'already-member');
  assert.deepEqual(validate('#/components/schemas/Problem', dup.body), []);
  const [still] = await asOwner<{ role: string }>('SELECT role FROM trips.trip_member WHERE id = $1', [joined.memberId]);
  assert.equal(still?.role, 'guest');
  const guestSession = await sessionIdOf(guest.jar.get(GUEST_COOKIE) as string);
  await asOwner("UPDATE trips.trip_member SET rsvp = 'going', car_seats = 2 WHERE id = $1", [joined.memberId]);
  const merged = await claim(guest, { memberId: joined.memberId, allowMerge: true });
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  assert.deepEqual(validate('#/components/schemas/GuestClaimResult', merged.body), []);
  assert.deepEqual(
    [merged.body.outcome, merged.body.tripId, merged.body.memberId, merged.body.role, merged.body.mergedFromMemberId],
    ['merged', trip.id, userJoin.body.memberId, 'member', joined.memberId],
  );
  assert.equal(guest.jar.has(GUEST_COOKIE), false, 'misafir çerezi silindi');
  assert.deepEqual(await sessionRow(guestSession), { revoked: true, reason: 'member_removed' });
  const [gone] = await asOwner<{ kind: string; into: string }>(
    'SELECT removal_kind AS kind, merged_into_member_id AS into FROM trips.trip_member WHERE id = $1',
    [joined.memberId],
  );
  assert.deepEqual(gone, { kind: 'merged', into: userJoin.body.memberId });
  const [kept] = await asOwner<{ rsvp: string; seats: number }>('SELECT rsvp, car_seats AS seats FROM trips.trip_member WHERE id = $1', [
    userJoin.body.memberId,
  ]);
  assert.deepEqual(kept, { rsvp: 'going', seats: 2 }, 'hesap üyeliği yanıt vermemişti: misafirin RSVP\'si geçti');
  const me = await call<Trip>('GET', `/v1/trips/${trip.id}`, guest);
  assert.equal(me.status, 200, 'yenilenen kullanıcı oturumu geçerli');
  const [audit] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.audit_log WHERE trip_id = $1 AND action = 'trips.member.merge'",
    [trip.id],
  );
  assert.equal(audit?.n, 1);

  // Yalnız misafir oturumuyla bağlama yok (kimlik: kullanıcı).
  const guestOnly: Client = { jar: new Map([...guest.jar].filter(([k]) => k !== SESSION_COOKIE)) };
  const unauth = await claim(guestOnly, { memberId: joined.memberId });
  assert.equal(unauth.status, 401);
});

test('dönüş: başka cihazdan davet + adresle; ilk doğrulama önceki oturumları kapatır; sonra cihazlar birlikte; yanıt tek tip', async () => {
  const ece = await newUser('org3');
  const trip = await newTrip(ece);
  const inv = await invited(ece, trip.id, 1);
  const email = mail('rejoin');
  const { client: phone, join: joined } = await joinAsGuest(inv.token, email.toUpperCase());

  // Alan kuralları: davet linki zorunlu; giriş koduyla davet linki gönderilemez; kayıtlı kullanıcı dönüş yapmaz.
  const missing = await requestCode(browser(), { email, purpose: 'guest_rejoin' });
  assert.deepEqual(missing.body.errors?.map((e) => [e.pointer, e.code]), [['/inviteToken', 'required']]);
  const loginWithToken = await requestCode(browser(), { email, purpose: 'login', inviteToken: inv.token });
  assert.deepEqual(loginWithToken.body.errors?.map((e) => [e.pointer, e.code]), [['/inviteToken', 'unsupported_combination']]);
  const user = await newUser('rejoin-user');
  const asUser = await requestCode(user, { email, purpose: 'guest_rejoin', inviteToken: inv.token });
  assert.deepEqual(asUser.body.errors?.map((e) => [e.pointer, e.code]), [['/purpose', 'unsupported_combination']]);

  // Bilinmeyen adres ya da geçersiz davet: aynı 202, ama kod üretilmez ve e-posta gitmez.
  const unknownEmail = mail('nobody');
  for (const body of [
    { email: unknownEmail, purpose: 'guest_rejoin', inviteToken: inv.token },
    { email, purpose: 'guest_rejoin', inviteToken: `${inv.token.slice(0, -2)}xx` },
  ]) {
    const r = await requestCode(browser(), body);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual(validate('#/components/schemas/OtpChallenge', r.body), []);
    const rows = await asOwner('SELECT 1 FROM identity.otp_challenge WHERE id = $1', [r.body.challengeId]);
    assert.equal(rows.length, 0);
    const bad = await verify(browser(), r.body.challengeId, '123456');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'otp-invalid');
  }
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await mailsTo(unknownEmail), 0);

  // Laptop: kullanım hakkı dolu davetle de dönülür. İlk doğrulama telefonun oturumunu kapatır.
  const laptop = browser();
  const r1 = await requestCode(laptop, { email, purpose: 'guest_rejoin', inviteToken: inv.token });
  assert.equal(r1.status, 202);
  const v1 = await verify(laptop, r1.body.challengeId, await readCode(email, REJOIN));
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', v1.body), []);
  assert.equal(v1.body.session.type, 'guest');
  assert.equal(v1.body.user, null);
  assert.deepEqual(v1.body.guestMembership, { tripId: trip.id, memberId: joined.memberId });
  assert.equal(laptop.jar.get(CSRF_COOKIE), v1.body.csrfToken);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, laptop)).status, 200);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, phone)).status, 401, 'doğrulama öncesi oturum kapandı');
  const [verified] = await asOwner<{ ok: boolean }>(
    'SELECT guest_email_verified_at IS NOT NULL AS ok FROM trips.trip_member WHERE id = $1',
    [joined.memberId],
  );
  assert.equal(verified?.ok, true);

  // Telefon da adresle döner; artık doğrulanmış adres: laptop açık kalır.
  const r2 = await requestCode(phone, { email, purpose: 'guest_rejoin', inviteToken: inv.token });
  const v2 = await verify(phone, r2.body.challengeId, await readCode(email, REJOIN));
  assert.equal(v2.status, 200, JSON.stringify(v2.body));
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, phone)).status, 200);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, laptop)).status, 200);
  const [audits] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'identity.guest.rejoin' AND object_id = $1",
    [joined.memberId],
  );
  assert.equal(audits?.n, 2);

  // Çıkarılan misafir dönemez: kod doğru olsa da tek tip geçersiz yanıt.
  const r3 = await requestCode(browser(), { email, purpose: 'guest_rejoin', inviteToken: inv.token });
  const code3 = await readCode(email, REJOIN);
  await asOwner("UPDATE trips.trip_member SET removed_at = now(), removal_kind = 'removed' WHERE id = $1", [joined.memberId]);
  const v3 = await verify(browser(), r3.body.challengeId, code3);
  assert.equal(v3.status, 400);
  assert.equal(v3.body.code, 'otp-invalid');
});
