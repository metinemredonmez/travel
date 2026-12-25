// Hesap silme uçtan uca (ACC-05 AC1–AC3; PRD §6.5; 43-openapi deleteMe, restoreMe; 41 §15.2; SES-04, AUT-05, AZ-01,
// LOG-01). Gerçek PostgreSQL + Valkey; dışarıya istek yok. Kalıcı silme ve plan silme worker işleri app_worker rolüyle.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { AccountPurgeHandler } from '../src/modules/identity/account-purge.handler.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { NoticeMailer } from '../src/modules/notifications/notice-mailer.js';
import { NotifyFanoutHandler } from '../src/modules/notifications/notify-fanout.handler.js';
import { PushDispatcher } from '../src/modules/notifications/push-dispatcher.js';
import { DisabledPushTransport } from '../src/modules/notifications/push-transport.js';
import { TripPurgeHandler } from '../src/modules/trips/trip-purge.handler.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { AuditRecorder } from '../src/platform/audit.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { ROUTES } from '../src/platform/queues.js';
import { Outbox } from '../src/platform/outbox.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type User = Schemas['User'];
interface ProblemBody {
  code: string;
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';
let notice = '';
let worker: ReturnType<typeof createDatabase>;
let purger: AccountPurgeHandler;
let tripPurger: TripPurgeHandler;
let fanout: NotifyFanoutHandler;

interface Client {
  jar: Map<string, string>;
}

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
}

const email = (label: string) => `sil.${label}.${run}@example.test`;

async function newUser(label: string, displayName: string): Promise<{ client: Client; id: string }> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [email(label), displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  return { client: await login(u.id), id: u.id };
}

/** Kodla giriş yerine doğrudan oturum (doğrulama anı şimdi). */
async function login(userId: string): Promise<Client> {
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, userId, undefined, { authenticated: true }));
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
const copy = (c: Client): Client => ({ jar: new Map(c.jar) });
const deleteMe = (c: Client | null) => call<Schemas['DeletionScheduled'] & ProblemBody>('DELETE', '/v1/me', c);
const restoreMe = (c: Client | null) => call<User & ProblemBody>('POST', '/v1/me/restore', c);
const me = (c: Client | null) => call<User & ProblemBody>('GET', '/v1/me', c);

async function newTrip(org: Client, title: string): Promise<{ trip: Trip; token: string }> {
  const t = await call<Trip>('POST', '/v1/trips', org, { title }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${t.body.id}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  return { trip: t.body, token: inv.body.token };
}

async function join(token: string, c: Client, displayName?: string): Promise<string> {
  const body = displayName === undefined ? { privacyNoticeVersion: notice } : { displayName, privacyNoticeVersion: notice };
  const r = await call<Join>('POST', `/v1/invites/${token}/join`, c, body, { 'idempotency-key': key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.memberId;
}

const countOf = async (sqlText: string, params: unknown[]): Promise<number> =>
  Number((await asOwner<{ n: string }>(`SELECT count(*)::text AS n FROM (${sqlText}) x`, params))[0]?.n);

test('silme talebi (AC1, AC3; SES-04, AUT-05): yeniden doğrulama; 202 ve tarih; oturumlar ve çerezler biter; e-posta ve denetim; bekleme süresinde yalnız profil, geri alma ve çıkış; geri alma', async () => {
  const org = await newUser('req-org', 'Barış');
  const other = await newUser('req-other', 'Deniz');
  const { trip, token } = await newTrip(org.client, 'Sapanca hafta sonu');
  const guest: Client = { jar: new Map() };
  await join(token, guest, 'Mert');

  // Misafir ve kimliksiz 401; son 10 dakikada kodla giriş yoksa 401 `reauth-required`.
  assert.equal((await deleteMe(guest)).status, 401);
  assert.equal((await deleteMe(null)).status, 401);
  await asOwner("UPDATE identity.session SET authenticated_at = now() - interval '11 minutes' WHERE user_id = $1", [org.id]);
  const stale = await deleteMe(org.client);
  assert.deepEqual([stale.status, stale.body.code], [401, 'reauth-required']);
  await asOwner('UPDATE identity.session SET authenticated_at = now() WHERE user_id = $1', [org.id]);
  const second = await login(org.id);

  const before = copy(org.client);
  const r = await deleteMe(org.client);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/DeletionScheduled', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.body.status, 'pending_deletion');
  const days = (Date.parse(r.body.deletionScheduledAt) - Date.now()) / 86_400_000;
  assert.ok(days > 13.99 && days <= 14, String(days));
  // Çerezler silindi; eski çerezle ve öbür cihazın oturumuyla istek kimliksiz. Başka kullanıcının oturumu sürer.
  assert.equal(org.client.jar.has(SESSION_COOKIE), false);
  assert.equal((await me(before)).status, 401);
  assert.equal((await me(second)).status, 401);
  assert.equal((await me(other.client)).status, 200);
  // Hesap sahibine güvenlik iletisi (tarih ve geri alma yolu), olay ve denetim; kimlik log'a değil denetime.
  const mails = await asOwner<{ category: string; payload: { effectiveAt: string; requestId: string } }>(
    "SELECT category, payload FROM notifications.email_outbox WHERE to_address = $1 AND template_code = 'account_deletion_scheduled'",
    [email('req-org')],
  );
  assert.deepEqual(mails.map((m) => [m.category, m.payload.effectiveAt]), [['security', r.body.deletionScheduledAt]]);
  // İleti talebe bağlıdır: talep geri alınınca bekleyen ileti gönderilmez (ACC-05, BUS-05).
  const live = () => countOf('SELECT 1 WHERE identity.deletion_notice_is_live($1::uuid)', [mails[0]?.payload.requestId]);
  assert.equal(await live(), 1);
  assert.equal(
    await countOf("SELECT 1 FROM platform.audit_log WHERE action = 'identity.user.delete_request' AND actor_id = $1 AND outcome = 'success'", [org.id]),
    1,
  );

  // 14 gün içinde yeniden giriş: profil durumu gösterir; diğer uçlar (okuma dahil) 403 `account-pending-deletion`.
  const back = await login(org.id);
  const profile = await me(back);
  assert.equal(profile.status, 200);
  assert.deepEqual(validate('#/components/schemas/User', profile.body), []);
  assert.deepEqual([profile.body.status, profile.body.deletionScheduledAt], ['pending_deletion', r.body.deletionScheduledAt]);
  for (const [method, path, body] of [
    ['GET', '/v1/trips', undefined],
    ['GET', `/v1/trips/${trip.id}`, undefined],
    ['GET', '/v1/notifications', undefined],
    ['POST', '/v1/trips', { title: 'Yeni plan' }],
  ] as const) {
    const blocked = await call<ProblemBody>(method, path, back, body, { 'idempotency-key': key() });
    assert.deepEqual([blocked.status, blocked.body.code], [403, 'account-pending-deletion'], `${method} ${path}`);
  }
  // Tekrar silme: aynı tarih, ikinci e-posta yok; oturum yine biter.
  const again = await deleteMe(back);
  assert.deepEqual([again.status, again.body.deletionScheduledAt], [202, r.body.deletionScheduledAt]);
  assert.equal((await me(back)).status, 401);
  assert.equal(await countOf("SELECT 1 FROM notifications.email_outbox WHERE to_address = $1 AND template_code = 'account_deletion_scheduled'", [email('req-org')]), 1);

  // Geri alma: hesap etkin, uçlar açık; ikinci geri alma 409. Çıkış bekleme sırasında da açık.
  const third = await login(org.id);
  const restored = await restoreMe(third);
  assert.equal(restored.status, 200, JSON.stringify(restored.body));
  assert.deepEqual(validate('#/components/schemas/User', restored.body), []);
  assert.deepEqual([restored.body.status, restored.body.deletionScheduledAt], ['active', null]);
  assert.equal(await live(), 0);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, third)).status, 200);
  const twice = await restoreMe(third);
  assert.deepEqual([twice.status, twice.body.code], [409, 'invalid-state']);
  assert.equal(await countOf("SELECT 1 FROM platform.audit_log WHERE action = 'identity.user.restore' AND actor_id = $1", [org.id]), 1);
  assert.equal(await countOf("SELECT 1 FROM platform.security_event WHERE event_type = 'account.deletion.requested' AND actor_id = $1", [org.id]), 1);

  // Süre dolduysa geri alma yok (409); çıkış çalışır.
  assert.equal((await deleteMe(third)).status, 202);
  const late = await login(org.id);
  await asOwner(
    "UPDATE identity.app_user SET deletion_requested_at = now() - interval '14 days', deletion_effective_at = now() - interval '1 second' WHERE id = $1",
    [org.id],
  );
  const expired = await restoreMe(late);
  assert.deepEqual([expired.status, expired.body.code], [409, 'invalid-state']);
  assert.equal((await call('POST', '/v1/auth/logout', late, {})).status, 204);
  // Bu hesabı sonraki testler silmesin: yeniden etkin.
  await asOwner(
    "UPDATE identity.app_user SET status = 'active', deletion_requested_at = NULL, deletion_effective_at = NULL WHERE id = $1",
    [org.id],
  );
  await asOwner("UPDATE identity.deletion_request SET status = 'cancelled', cancelled_at = now() WHERE subject_id = $1 AND status = 'scheduled'", [org.id]);
});

test('kalıcı silme (AC2; PRD §6.5): organizatörlük ortak organizatöre geçer; harcama "Silinmiş üye" adıyla kalır; kayıtlı üyesi kalmayan plan bildirimle 30 gün sonra silinir', async () => {
  const org = await newUser('purge-org', 'Barış');
  const deniz = await newUser('purge-deniz', 'Deniz');
  const can = await newUser('purge-can', 'Can');
  // P1: org + Deniz (ortak organizatör) + Can + misafir; org'un ödediği harcama.
  const p1 = await newTrip(org.client, 'İğneada kampı');
  const denizId = await join(p1.token, deniz.client);
  await join(p1.token, can.client);
  const guest1: Client = { jar: new Map() };
  const guestId = await join(p1.token, guest1, 'Mert');
  const listed = await call<{ items: Schemas['TripMember'][] }>('GET', `/v1/trips/${p1.trip.id}/members`, org.client);
  const denizVersion = listed.body.items.find((m) => m.id === denizId)?.version;
  const role = await call('PATCH', `/v1/trips/${p1.trip.id}/members/${denizId}`, org.client, { role: 'co_organizer', version: denizVersion });
  assert.equal(role.status, 200, JSON.stringify(role.body));
  const [orgMember] = await asOwner<{ id: string }>("SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = 'organizer'", [p1.trip.id]);
  const orgId = orgMember?.id ?? '';
  const e = await call('POST', `/v1/trips/${p1.trip.id}/expenses`, org.client, {
    payerMemberId: orgId, amountKurus: 900, description: 'Odun', category: 'other', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: orgId }, { memberId: denizId }, { memberId: guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  // P2: org + yalnız misafir.
  const p2 = await newTrip(org.client, 'Kartepe kaçamağı');
  const guest2: Client = { jar: new Map() };
  await join(p2.token, guest2, 'Ece');

  // Önceki yarıda kalmış çalıştırmalardan zamanı gelmiş hesap kalmasın.
  await purger.run();
  assert.equal((await deleteMe(org.client)).status, 202);
  // Zamanı gelmeden worker dokunmaz.
  assert.deepEqual(await purger.run(), { purged: 0, failed: 0, transferred: 0, orphaned: 0 });
  assert.equal(await countOf('SELECT 1 FROM identity.app_user WHERE id = $1', [org.id]), 1);
  await asOwner(
    "UPDATE identity.app_user SET deletion_requested_at = now() - interval '14 days', deletion_effective_at = now() - interval '1 second' WHERE id = $1",
    [org.id],
  );
  assert.deepEqual(await purger.run(), { purged: 1, failed: 0, transferred: 1, orphaned: 1 });
  assert.deepEqual(await purger.run(), { purged: 0, failed: 0, transferred: 0, orphaned: 0 });

  // Hesap ve kişisel veri yok; silme kaydı ve kimliksiz denetim var.
  assert.equal(await countOf('SELECT 1 FROM identity.app_user WHERE id = $1', [org.id]), 0);
  assert.equal(await countOf('SELECT 1 FROM trips.trip_member WHERE user_id = $1', [org.id]), 0);
  const [req] = await asOwner<{ id: string; status: string }>(
    "SELECT id, status FROM identity.deletion_request WHERE subject_type = 'user' AND subject_id = $1",
    [org.id],
  );
  assert.equal(req?.status, 'purged');
  const audits = await asOwner<{ actor_kind: string; actor_id: string | null; object_type: string }>(
    "SELECT actor_kind, actor_id, object_type FROM platform.audit_log WHERE action = 'identity.user.purge' AND object_id = $1",
    [req?.id],
  );
  assert.deepEqual(audits, [{ actor_kind: 'worker', actor_id: null, object_type: 'deletion_request' }]);

  // P1: Deniz organizatör; üye listesinde silinen hesap yok; defterde "Silinmiş üye" ve tutarlar korunur.
  const members = await call<{ items: Schemas['TripMember'][] }>('GET', `/v1/trips/${p1.trip.id}/members`, deniz.client);
  assert.equal(members.status, 200);
  assert.deepEqual(
    members.body.items.map((m) => [m.displayName, m.role]),
    [['Deniz', 'organizer'], ['Can', 'member'], ['Mert', 'guest']],
  );
  const s = await call<Schemas['Settlement']>('GET', `/v1/trips/${p1.trip.id}/settlement`, deniz.client);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const gone = s.body.balances.find((b) => b.memberId === orgId);
  assert.deepEqual([gone?.displayName, gone?.paidKurus], ['Silinmiş üye', 900]);
  // Yeni organizatör yönetebilir.
  assert.equal((await call('PATCH', `/v1/trips/${p1.trip.id}`, deniz.client, { title: 'İğneada kampı 2', version: (await call<Trip>('GET', `/v1/trips/${p1.trip.id}`, deniz.client)).body.version })).status, 200);

  // P2: kayıtlı üye yok → misafire bildirim (silinme günüyle), 30 gün sonra plan silinir.
  const events = await asOwner<{ id: string; payload: { tripId: string; purgeOn: string } }>(
    "SELECT id, payload FROM platform.outbox WHERE event_type = 'trip.orphaned' AND aggregate_id = $1",
    [p2.trip.id],
  );
  assert.equal(events.length, 1);
  const purgeOn = events[0]?.payload.purgeOn ?? '';
  assert.match(purgeOn, /^\d{4}-\d{2}-\d{2}$/);
  for (const route of ROUTES['trip.orphaned']) await fanout.handle(route.data(events[0]?.payload as never, events[0]?.id ?? '') as never);
  const inbox = await call<{ items: Schemas['Notification'][] }>('GET', '/v1/notifications', guest2);
  assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
  assert.equal(inbox.body.items.length, 1);
  assert.match(inbox.body.items[0]?.body ?? '', /Organizatör hesabını sildi/);
  assert.equal((await call('GET', `/v1/trips/${p2.trip.id}`, guest2)).status, 200);

  assert.equal(await tripPurger.run(), 0);
  await asOwner("UPDATE trips.trip SET purge_after = now() - interval '1 second' WHERE id = $1", [p2.trip.id]);
  assert.equal(await tripPurger.run(), 1);
  assert.equal(await countOf('SELECT 1 FROM trips.trip WHERE id = $1', [p2.trip.id]), 0);
  // Misafir oturumu planla gitti.
  assert.equal((await call('GET', `/v1/trips/${p2.trip.id}`, guest2)).status, 401);
  assert.equal(await countOf("SELECT 1 FROM identity.deletion_request WHERE subject_type = 'trip' AND subject_id = $1 AND status = 'purged'", [p2.trip.id]), 1);
  // P1 silinmedi.
  assert.equal(await countOf('SELECT 1 FROM trips.trip WHERE id = $1 AND purge_after IS NULL', [p1.trip.id]), 1);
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
      expense: [{ limit: 1000, windowSeconds: 60 }],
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
  const workerUrl = process.env.DATABASE_URL_WORKER_TEST;
  if (!workerUrl) throw new Error('DATABASE_URL_WORKER_TEST gerekli');
  worker = createDatabase(workerUrl, 'worker');
  const registry = { register: () => undefined } as unknown as JobRegistry;
  purger = new AccountPurgeHandler(worker.db, new Outbox(), new AuditRecorder(), registry);
  tripPurger = new TripPurgeHandler(worker.db, registry);
  const mailer = new NoticeMailer(
    {
      secretKek: process.env.EMAIL_SECRET_KEK as string,
      secretKekVersion: 1,
      addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string,
    },
    new Outbox(),
  );
  fanout = new NotifyFanoutHandler(worker.db, registry, mailer, new PushDispatcher(new DisabledPushTransport(), new Outbox()));
});

after(async () => {
  await app.close();
  await worker.db.destroy();
  const users = 'SELECT id FROM identity.app_user WHERE email_normalized LIKE $1';
  const pattern = [`sil.%.${run}@example.test`];
  const trips = `SELECT trip_id FROM trips.trip_member WHERE user_id IN (${users})`;
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, pattern);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, pattern);
  await asOwner(`DELETE FROM notifications.notification WHERE trip_id IN (${trips})`, pattern);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, pattern);
});
