// Misafir birleştirme ve cihaz bağlama uçtan uca (GRP-14 ikinci parça; PRD §6.5; 43-api Akış 5; 43-openapi
// proposeMemberMerge, acceptMemberMerge, createDeviceLinkCode, linkDeviceWithCode; AUT-02, AUT-03, AZ-01, AZ-04,
// BUS-02, SES-02, SES-04, WEB-03).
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
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type MergeRequest = Schemas['MergeRequest'];
type MergeResult = Schemas['MergeAcceptResult'];
type LinkCode = Schemas['DeviceLinkCode'];
type LinkResult = Schemas['DeviceLinkResult'];
interface ProblemBody {
  code: string;
  status: number;
  errors?: { pointer: string; code: string }[];
  currentVersion?: number;
  current?: MergeRequest;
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
const copy = (c: Client): Client => ({ jar: new Map(c.jar) });
const mail = (label: string): string => `merge.${label}.${run}@example.test`;
const key = (): string => `k-${uuidv7()}`;

async function newUser(label: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [mail(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  return { userId: u.id, jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id)]]) };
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

async function newTrip(owner: Client): Promise<Trip> {
  const r = await call<Trip>('POST', '/v1/trips', owner, { title: 'İğneada kampı' }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function inviteToken(owner: Client, tripId: string): Promise<string> {
  const r = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, owner, { maxUses: 20 }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.token;
}

async function joinGuest(token: string, name: string, email?: string): Promise<{ client: Client; id: string }> {
  const client = browser();
  const body: Record<string, unknown> = { displayName: name, privacyNoticeVersion: notice };
  if (email !== undefined) body.email = email;
  const r = await call<Join>('POST', `/v1/invites/${token}/join`, client, body, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { client, id: r.body.memberId };
}

async function joinUser(token: string, user: Client): Promise<string> {
  const r = await call<Join>('POST', `/v1/invites/${token}/join`, user, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.memberId;
}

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
const MERGE_CODE = 'Kayıt birleştirme kodunuz';

type ProblemFields = Omit<ProblemBody, 'status'>;
/** 202 öneri (`organizer_proposal`). */
const propose = (client: Client, tripId: string, body: unknown) =>
  call<MergeRequest & ProblemFields>('POST', `/v1/trips/${tripId}/members/merge`, client, body);
/** 200 birleştirildi (`self_email`). */
const selfMerge = (client: Client, tripId: string, body: unknown) =>
  call<MergeResult & ProblemBody>('POST', `/v1/trips/${tripId}/members/merge`, client, body);
const accept = (client: Client, tripId: string, requestId: string, body: unknown) =>
  call<MergeResult & ProblemBody>('POST', `/v1/trips/${tripId}/members/merge-requests/${requestId}/accept`, client, body);
const newCode = (client: Client, tripId: string) => call<LinkCode & ProblemBody>('POST', `/v1/trips/${tripId}/members/me/device-link-codes`, client);
const link = (client: Client | null, tripId: string, code: string, extra: Record<string, string> = {}) =>
  call<LinkResult & ProblemBody>('POST', `/v1/trips/${tripId}/device-links`, client, { code }, extra);
const meIn = async (client: Client, tripId: string): Promise<{ status: number; memberId?: string }> => {
  const r = await call<Trip>('GET', `/v1/trips/${tripId}`, client);
  return { status: r.status, memberId: r.status === 200 ? r.body.me.memberId : undefined };
};
const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);

async function sessionOf(client: Client): Promise<{ id: string; revoked: boolean; reason: string | null }> {
  const [row] = await asOwner<{ id: string; revoked: boolean; reason: string | null }>(
    'SELECT id, revoked_at IS NOT NULL AS revoked, revoke_reason AS reason FROM identity.session WHERE token_hash = $1',
    [sessionTokenHash(client.jar.get(GUEST_COOKIE) as string)],
  );
  if (!row) throw new Error('oturum yok');
  return row;
}

async function auditCount(tripId: string, action: string): Promise<number> {
  const [row] = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM platform.audit_log WHERE trip_id = $1 AND action = $2', [tripId, action]);
  return row?.n ?? 0;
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
      'auth-otp-email': [{ limit: 1000, windowSeconds: 3600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-trip': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
      'device-link': [{ limit: 500, windowSeconds: 600 }],
      'device-link-code': [{ limit: 100, windowSeconds: 3_600 }],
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
    [`merge.%.${run}@example.test`],
  );
});

test('öneri ve onay: yalnız organizatörler önerir; yalnız birleşen kişi onaylar; kaynak cihaz hedefe bağlanır', async () => {
  const org = await newUser('p-org');
  const deniz = await newUser('p-deniz');
  const trip = await newTrip(org);
  const token = await inviteToken(org, trip.id);
  const denizId = await joinUser(token, deniz);
  const phone = await joinGuest(token, 'Mert');
  const laptop = await joinGuest(token, 'Mert Laptop');
  const other = await newTrip(org);
  const outsider = await joinGuest(await inviteToken(org, other.id), 'Başka');
  const laptopBefore = copy(laptop.client);

  // Yetki ve hedefler: üye ve misafir öneremez; kaynak misafir olmalı; başka planın üyesi 404 (AZ-04).
  const body = { method: 'organizer_proposal', sourceMemberId: laptop.id, targetMemberId: phone.id };
  assert.equal((await propose(deniz, trip.id, body)).status, 403);
  assert.equal((await propose(phone.client, trip.id, body)).status, 403);
  const notGuest = await propose(org, trip.id, { ...body, sourceMemberId: denizId });
  assert.deepEqual([notGuest.status, errorsOf(notGuest.body)], [422, ['/sourceMemberId invariant']]);
  const same = await propose(org, trip.id, { ...body, targetMemberId: laptop.id });
  assert.deepEqual([same.status, errorsOf(same.body)], [422, ['/targetMemberId invariant']]);
  for (const id of [outsider.id, uuidv7(), 'bozuk']) {
    assert.equal((await propose(org, trip.id, { ...body, targetMemberId: id })).status, id === 'bozuk' ? 422 : 404, id);
  }
  assert.equal((await propose(org, trip.id, { ...body, code: '123456' })).status, 422, 'kapalı gövde');

  const created = await propose(org, trip.id, body);
  assert.equal(created.status, 202, JSON.stringify(created.body));
  assert.equal(created.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/MergeRequest', created.body), []);
  const req = created.body as MergeRequest;
  assert.deepEqual([req.status, req.method, req.sourceMemberId, req.targetMemberId, req.acceptedByMemberId, req.version], [
    'pending',
    'organizer_proposal',
    laptop.id,
    phone.id,
    null,
    1,
  ]);
  const hours = (Date.parse(req.expiresAt) - Date.parse(req.createdAt)) / 3_600_000;
  assert.ok(Math.abs(hours - 48) < 0.01, `48 saat: ${hours}`);
  const again = await propose(org, trip.id, body);
  assert.deepEqual([again.status, again.body.code], [409, 'invalid-state'], 'kaynak başına tek açık öneri');
  assert.equal(await auditCount(trip.id, 'trips.member.merge_propose'), 1);

  // Onay: öneren, başka üye ve plan dışı 403/404; sürüm; gövde.
  assert.equal((await accept(org, trip.id, req.id, { version: 1 })).status, 403, 'organizatör onaylayamaz');
  assert.equal((await accept(deniz, trip.id, req.id, { version: 1 })).status, 404, 'öneriyi göremeyen üye (AZ-04)');
  assert.equal((await accept(outsider.client, other.id, req.id, { version: 1 })).status, 404, 'başka planın önerisi');
  assert.equal((await accept(phone.client, trip.id, uuidv7(), { version: 1 })).status, 404);
  assert.deepEqual(errorsOf((await accept(phone.client, trip.id, req.id, {})).body), ['/version required']);
  const stale = await accept(phone.client, trip.id, req.id, { version: 3 });
  assert.deepEqual([stale.status, stale.body.code, stale.body.currentVersion, stale.body.current?.id], [409, 'version-conflict', 1, req.id]);

  // Kaynak cihaz onaylar: kaynak kayıt kapanır, bu cihaz hedefe bağlanır (yeni oturum), hedefin cihazı sürer.
  const done = await accept(laptop.client, trip.id, req.id, { version: 1 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(validate('#/components/schemas/MergeAcceptResult', done.body), []);
  assert.deepEqual(
    [done.body.mergeRequest.status, done.body.mergeRequest.acceptedByMemberId, done.body.mergeRequest.version, done.body.targetMemberId],
    ['accepted', laptop.id, 2, phone.id],
  );
  assert.equal(done.body.session?.type, 'guest');
  assert.equal(typeof done.body.csrfToken, 'string');
  assert.deepEqual(await meIn(laptop.client, trip.id), { status: 200, memberId: phone.id }, 'bu cihaz artık hedef üye');
  assert.deepEqual(await meIn(phone.client, trip.id), { status: 200, memberId: phone.id });
  assert.equal((await meIn(laptopBefore, trip.id)).status, 401, 'kaynağın eski oturumu kapandı (SES-04)');
  const list = await call<{ items: Schemas['TripMember'][] }>('GET', `/v1/trips/${trip.id}/members`, org);
  assert.ok(!list.body.items.some((m) => m.id === laptop.id), 'kaynak listede yok');
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  const c = t.body.rsvpCounts;
  assert.equal(c.going + c.maybe + c.notGoing + c.pending, 3, 'etkin üye sayısı düştü');
  assert.equal(await auditCount(trip.id, 'trips.member.merge'), 1);
  const closed = await accept(phone.client, trip.id, req.id, { version: 2 });
  assert.deepEqual([closed.status, closed.body.code], [409, 'invalid-state']);
});

test('hedef cihaz onaylar, diğer cihaz kodla bağlanır; kayıtlı hedefe birleşen cihaz çıkış yapar; organizatör hedefse kaynak onaylar', async () => {
  const org = await newUser('d-org');
  const deniz = await newUser('d-deniz');
  const trip = await newTrip(org);
  const token = await inviteToken(org, trip.id);
  const denizId = await joinUser(token, deniz);
  const phone = await joinGuest(token, 'Selin');
  const laptop = await joinGuest(token, 'Selin İki');

  const p = await propose(org, trip.id, { method: 'organizer_proposal', sourceMemberId: laptop.id, targetMemberId: phone.id });
  const phoneSession = await sessionOf(phone.client);
  const done = await accept(phone.client, trip.id, p.body.id, { version: 1 });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(await sessionOf(phone.client).then((s) => s.revoked), false, 'hedef cihaza yeni oturum');
  const [old] = await asOwner<{ reason: string }>('SELECT revoke_reason AS reason FROM identity.session WHERE id = $1', [phoneSession.id]);
  assert.equal(old?.reason, 'rotated', 'hedefin oturum kimliği yenilendi (SES-02)');
  assert.equal((await meIn(laptop.client, trip.id)).status, 401, 'kaynak cihaz çıktı');

  // Diğer cihaz: hedefin cihazında kod üretilir, kaynak cihazda girilir.
  const code = await newCode(phone.client, trip.id);
  assert.equal(code.status, 201, JSON.stringify(code.body));
  assert.equal(code.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/DeviceLinkCode', code.body), []);
  const minutes = (Date.parse(code.body.expiresAt) - Date.parse(code.body.createdAt)) / 60_000;
  assert.ok(Math.abs(minutes - 10) < 0.01, `10 dakika: ${minutes}`);
  const typed = `${code.body.code.slice(0, 4).toLowerCase()}-${code.body.code.slice(4)}`;
  const linked = await link(laptop.client, trip.id, typed);
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.deepEqual(validate('#/components/schemas/DeviceLinkResult', linked.body), []);
  assert.deepEqual([linked.body.tripId, linked.body.memberId, linked.body.role, linked.body.sessionType], [trip.id, phone.id, 'guest', 'guest']);
  assert.equal(linked.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await meIn(laptop.client, trip.id), { status: 200, memberId: phone.id });
  assert.equal((await link(browser(), trip.id, code.body.code)).body.code, 'device-link-code-invalid', 'tek kullanım');
  assert.equal(await auditCount(trip.id, 'trips.device_link.consume'), 1);

  // Yeni kod öncekini iptal eder; kayıtlı üye kod üretemez; yanlış plan, bozuk kimlik ve yabancı Origin.
  const first = await newCode(phone.client, trip.id);
  const second = await newCode(phone.client, trip.id);
  assert.equal((await link(browser(), trip.id, first.body.code)).status, 400, 'önceki kod iptal');
  assert.equal((await newCode(deniz, trip.id)).status, 403, 'kayıtlı üye hesabıyla girer');
  for (const tripId of [uuidv7(), 'bozuk']) {
    const r = await link(browser(), tripId, second.body.code);
    assert.deepEqual([r.status, r.body.code], [400, 'device-link-code-invalid'], tripId);
  }
  const cross = await link(browser(), trip.id, second.body.code, { origin: 'https://baska.example' });
  assert.equal(cross.status, 403, 'Origin denetimi (WEB-03)');
  const short = await link(browser(), trip.id, 'kisa');
  assert.equal(short.status, 422);
  assert.ok(errorsOf(short.body).includes('/code min_length'), JSON.stringify(short.body));
  // Kodu üreten oturum kapanırsa kod geçmez (SES-04).
  await asOwner("UPDATE identity.session SET revoked_at = now(), revoke_reason = 'logout' WHERE id = $1", [(await sessionOf(phone.client)).id]);
  assert.equal((await link(browser(), trip.id, second.body.code)).status, 400);

  // Kayıtlı hedef: kaynak cihaz onaylar, misafir çerezi silinir; oturum yok.
  const g = await joinGuest(token, 'Deniz Misafir');
  const p2 = await propose(org, trip.id, { method: 'organizer_proposal', sourceMemberId: g.id, targetMemberId: denizId });
  const intoUser = await accept(g.client, trip.id, p2.body.id, { version: 1 });
  assert.equal(intoUser.status, 200, JSON.stringify(intoUser.body));
  assert.deepEqual([intoUser.body.session, intoUser.body.csrfToken, intoUser.body.targetMemberId], [null, null, denizId]);
  assert.equal(g.client.jar.has(GUEST_COOKIE), false, 'misafir çerezi silindi');
  assert.deepEqual(await meIn(deniz, trip.id), { status: 200, memberId: denizId });

  // Organizatör hedefse yalnız kaynak onaylar (31 J-15).
  const h = await joinGuest(token, 'Ece Misafir');
  const orgMember = (await meIn(org, trip.id)).memberId as string;
  const p3 = await propose(org, trip.id, { method: 'organizer_proposal', sourceMemberId: h.id, targetMemberId: orgMember });
  assert.equal((await accept(org, trip.id, p3.body.id, { version: 1 })).status, 403);
  assert.equal((await accept(h.client, trip.id, p3.body.id, { version: 1 })).status, 200);
  assert.equal(await auditCount(trip.id, 'trips.member.merge'), 3);

  // Süresi dolan öneri: onay 409 ve öneri kapanır.
  const k = await joinGuest(token, 'Kaan');
  const l = await joinGuest(token, 'Kaan İki');
  const p4 = await propose(org, trip.id, { method: 'organizer_proposal', sourceMemberId: l.id, targetMemberId: k.id });
  await asOwner(
    "UPDATE trips.member_merge_request SET created_at = now() - interval '50 hours', expires_at = now() - interval '1 hour' WHERE id = $1",
    [p4.body.id],
  );
  const expired = await accept(k.client, trip.id, p4.body.id, { version: 1 });
  assert.deepEqual([expired.status, expired.body.code], [409, 'invalid-state']);
  const [state] = await asOwner<{ status: string }>('SELECT status FROM trips.member_merge_request WHERE id = $1', [p4.body.id]);
  assert.equal(state?.status, 'expired', 'kapanış kalıcı');
});

test('e-postayla kendi birleştirme: kod yalnız eşleşen adrese; giriş ucunda geçmez; yanlış kod ve adres aynı 400; doğru kodla birleşir', async () => {
  const org = await newUser('e-org');
  const deniz = await newUser('e-deniz');
  const trip = await newTrip(org);
  const token = await inviteToken(org, trip.id);
  const denizId = await joinUser(token, deniz);
  const target = await joinGuest(token, 'Ali', mail('ali-guest'));
  await asOwner('UPDATE trips.trip_member SET guest_email_verified_at = now() WHERE id = $1', [target.id]);
  const source = await joinGuest(token, 'Ali Tablet');

  const ask = (client: Client, email: string) =>
    call<Schemas['OtpChallenge'] & ProblemBody>('POST', '/v1/auth/otp/request', client, { email, purpose: 'guest_merge' });
  const req = await ask(source.client, mail('ali-guest'));
  assert.equal(req.status, 202, JSON.stringify(req.body));
  const code = await readCode(mail('ali-guest'), MERGE_CODE);
  // Giriş ucu bu kodu kabul etmez (AUT-03); challenge yanmaz.
  const login = await call<ProblemBody>('POST', '/v1/auth/otp/verify', source.client, { challengeId: req.body.challengeId, code, client: 'web' });
  assert.deepEqual([login.status, login.body.code], [400, 'otp-invalid']);

  const self = (client: Client, body: Record<string, unknown>) =>
    selfMerge(client, trip.id, { method: 'self_email', targetMemberId: target.id, challengeId: req.body.challengeId, code, ...body });
  assert.equal((await self(deniz, {})).status, 403, 'yalnız kaynak misafirin oturumu');
  assert.deepEqual(errorsOf((await self(source.client, { targetMemberId: source.id })).body), ['/targetMemberId invariant']);
  const wrong = await self(source.client, { code: code === '000000' ? '111111' : '000000' });
  assert.deepEqual([wrong.status, wrong.body.code], [400, 'otp-invalid']);
  const [attempts] = await asOwner<{ n: number }>('SELECT attempts AS n FROM identity.otp_challenge WHERE id = $1', [req.body.challengeId]);
  assert.equal(attempts?.n, 1, 'yanlış deneme kalıcı sayıldı');

  const sourceBefore = copy(source.client);
  const merged = await self(source.client, {});
  assert.equal(merged.status, 200, JSON.stringify(merged.body));
  assert.deepEqual(validate('#/components/schemas/MergeAcceptResult', merged.body), []);
  assert.deepEqual([merged.body.mergeRequest.method, merged.body.mergeRequest.status, merged.body.targetMemberId], [
    'self_email',
    'accepted',
    target.id,
  ]);
  assert.deepEqual(await meIn(source.client, trip.id), { status: 200, memberId: target.id }, 'bu cihaz hedefe bağlandı');
  assert.equal((await meIn(sourceBefore, trip.id)).status, 401);
  assert.equal((await self(sourceBefore, {})).status, 401, 'kaynağın eski oturumu kapandı');
  const [consumed] = await asOwner<{ used: boolean }>('SELECT consumed_at IS NOT NULL AS used FROM identity.otp_challenge WHERE id = $1', [
    req.body.challengeId,
  ]);
  assert.equal(consumed?.used, true, 'kod birleştirmeyle tüketildi');

  // Adres eşleşmezse (kod başka hedefin adresine) aynı yanıt; kod tüketilir. Eşleşen adres yoksa kod gönderilmez.
  const third = await joinGuest(token, 'Can');
  const req2 = await ask(third.client, mail('ali-guest'));
  const code2 = await readCode(mail('ali-guest'), MERGE_CODE);
  const mismatch = await selfMerge(third.client, trip.id, { method: 'self_email', targetMemberId: denizId, challengeId: req2.body.challengeId, code: code2 });
  assert.deepEqual([mismatch.status, mismatch.body.code], [400, 'otp-invalid']);
  const [used] = await asOwner<{ used: boolean }>('SELECT consumed_at IS NOT NULL AS used FROM identity.otp_challenge WHERE id = $1', [
    req2.body.challengeId,
  ]);
  assert.equal(used?.used, true);
  const none = await ask(third.client, mail('kimse'));
  assert.equal(none.status, 202);
  assert.deepEqual(await asOwner('SELECT 1 FROM identity.otp_challenge WHERE id = $1', [none.body.challengeId]), []);

  // Hedef kayıtlı hesap: hesabın adresiyle birleşir; misafir çerezi silinir.
  const req3 = await ask(third.client, mail('e-deniz'));
  const intoAccount = await selfMerge(third.client, trip.id, {
    method: 'self_email',
    targetMemberId: denizId,
    challengeId: req3.body.challengeId,
    code: await readCode(mail('e-deniz'), MERGE_CODE),
  });
  assert.equal(intoAccount.status, 200, JSON.stringify(intoAccount.body));
  assert.equal(intoAccount.body.session, null);
  assert.equal(third.client.jar.has(GUEST_COOKIE), false);
});

test('cihaz bağlama kaba kuvvet: plan + IP başına 5. başarısızlıkta plandaki açık kodlar iptal; güvenlik olayı', async () => {
  const org = await newUser('b-org');
  const trip = await newTrip(org);
  const token = await inviteToken(org, trip.id);
  const guest = await joinGuest(token, 'Banu');
  const code = await newCode(guest.client, trip.id);
  assert.equal(code.status, 201);
  const wrongCode = code.body.code.startsWith('0') ? '11111111' : '00000000';
  for (let i = 0; i < 5; i++) assert.equal((await link(browser(), trip.id, wrongCode)).status, 400);
  const [row] = await asOwner<{ revoked: boolean }>(
    'SELECT revoked_at IS NOT NULL AS revoked FROM identity.device_link_code WHERE trip_id = $1 ORDER BY created_at DESC LIMIT 1',
    [trip.id],
  );
  assert.equal(row?.revoked, true, 'açık kodlar iptal (AUT-02)');
  assert.equal((await link(browser(), trip.id, code.body.code)).status, 400, 'doğru kod da artık geçmez');
  const [event] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.security_event WHERE event_type = 'device_link.bruteforce' AND details->>'tripId' = $1",
    [trip.id],
  );
  assert.equal(event?.n, 1);
});
