// Uygulama içi bildirim uçtan uca (NOT-01; PRD §11; 43-openapi listNotifications, markNotificationsRead; olay →
// `notify-fanout` → bildirim kutusu; AZ-01, AZ-04, BUS-05). Gerçek PostgreSQL + Valkey; dağıtım işi doğrudan çağrılır
// (kuyruk aracı ayrı testte). Dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { NotificationDigestHandler } from '../src/modules/notifications/digest.handler.js';
import { NoticeMailer } from '../src/modules/notifications/notice-mailer.js';
import { NotifyFanoutHandler } from '../src/modules/notifications/notify-fanout.handler.js';
import { renderEmail } from '../src/modules/notifications/templates.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import type { EventType } from '../src/platform/events.js';
import { Outbox } from '../src/platform/outbox.js';
import { ROUTES } from '../src/platform/queues.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Poll = Schemas['Poll'];
type Note = Schemas['Notification'];
interface ProblemBody {
  code: string;
  errors?: { pointer: string; code: string }[];
}

let worker: ReturnType<typeof createDatabase>;
let fanout: NotifyFanoutHandler;
let mailer: NoticeMailer;
let digest: NotificationDigestHandler;
const processed = new Set<string>();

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
    [`note.${label}.${run}@example.test`, displayName],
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



type Inbox = { items: Note[]; page: Schemas['PageInfo'] } & ProblemBody;
const inbox = (c: Client | null, query = '') => call<Inbox>('GET', `/v1/notifications${query}`, c);

async function listed(c: Client, query = ''): Promise<Note[]> {
  const r = await inbox(c, query);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const n of r.body.items) assert.deepEqual(validate('#/components/schemas/Notification', n), [], JSON.stringify(n));
  return r.body.items;
}

/** Planın yayımlanmamış olaylarından dağıtım işine gidenleri sırayla işler (rölenin yaptığı gibi). */
async function deliver(tripId: string): Promise<number> {
  const rows = await asOwner<{ id: string; event_type: EventType; payload: Record<string, unknown> }>(
    "SELECT id, event_type, payload FROM platform.outbox WHERE payload->>'tripId' = $1 ORDER BY id",
    [tripId],
  );
  let n = 0;
  for (const r of rows) {
    if (processed.has(r.id)) continue;
    processed.add(r.id);
    for (const route of ROUTES[r.event_type] ?? []) {
      if (route.queue !== 'notify-fanout') continue;
      await fanout.handle(route.data(r.payload as never, r.id) as never);
      n++;
    }
  }
  return n;
}

const types = (notes: Note[]) => notes.map((x) => x.type).sort();

test('olaydan bildirime (PRD §11): katılım organizatöre, oylama ve karar üyelere, teyit isteği ilgili üyeye; harcama ve transfer ilgililere; işlemi yapana yok; tekrar yok', async () => {
  const p = await party('flow');
  const tripId = p.trip.id;
  await deliver(tripId);
  // Katılım: yalnız organizatöre, katılan iki kişi için.
  const orgJoins = await listed(p.org);
  assert.deepEqual(types(orgJoins), ['member_joined', 'member_joined']);
  assert.ok(orgJoins.every((x) => x.tripId === tripId && x.title === 'İğneada kampı' && x.readAt === null));
  assert.deepEqual(orgJoins.map((x) => x.body).sort(), ['Deniz plana katıldı.', 'Mert plana katıldı.']);
  assert.deepEqual(await listed(p.deniz), []);
  assert.deepEqual(await listed(p.guest), []);

  // Oylama açıldı: açan hariç herkese. Deniz seçilen tarihe "Olabilir" der, misafir "Uygun".
  const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(12), endDate: localDay(13) }] });
  assert.equal(date.status, 201, JSON.stringify(date.body));
  const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  const optionId = date.body.options[0]?.id ?? '';
  assert.equal((await call('PUT', `/v1/trips/${tripId}/polls/${date.body.id}/votes/me`, p.deniz, { votes: [{ optionId, value: 'maybe' }] })).status, 200);
  assert.equal((await call('PUT', `/v1/trips/${tripId}/polls/${date.body.id}/votes/me`, p.guest, { votes: [{ optionId, value: 'yes' }] })).status, 200);
  await deliver(tripId);
  assert.deepEqual(types(await listed(p.deniz)), ['poll_opened', 'poll_opened']);
  assert.equal((await listed(p.org)).filter((x) => x.type === 'poll_opened').length, 0, 'açan bildirim almaz');

  // Karar: kilitleyen hariç herkese; "Olabilir" diyen Deniz'e ayrıca teyit isteği. Kararın kapattığı oylama ayrı bildirim üretmez.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const lock = await call('POST', `/v1/trips/${tripId}/decision`, p.org, { dateOptionId: optionId, planOptionId: plan.body.options[0]?.id, tripVersion: v });
  assert.equal(lock.status, 201, JSON.stringify(lock.body));
  await deliver(tripId);
  const deniz = await listed(p.deniz);
  assert.deepEqual(types(deniz), ['decision_locked', 'poll_opened', 'poll_opened', 'rsvp_confirmation_requested']);
  assert.match(deniz.find((x) => x.type === 'decision_locked')?.body ?? '', /^Karar kilitlendi: .+, \[TEST\] Göl Kenarı Bungalov\.$/);
  assert.deepEqual(types(await listed(p.guest)), ['decision_locked', 'poll_opened', 'poll_opened']);
  assert.equal((await listed(p.org)).filter((x) => x.type === 'decision_locked' || x.type === 'poll_closed').length, 0);

  // Harcama: bölüşümdeki üyelere, ekleyen hariç. Transfer: "Gönderdim" alacaklıya, "Aldım" borçluya.
  const e = await call<Schemas['Expense']>('POST', `/v1/trips/${tripId}/expenses`, p.deniz, {
    payerMemberId: p.denizId, amountKurus: 90000, description: 'Market', category: 'groceries', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  const t = await call<Schemas['Transfer']>('POST', `/v1/trips/${tripId}/transfers`, p.guest, { toMemberId: p.denizId, amountKurus: 30000 }, { 'idempotency-key': key() });
  assert.equal(t.status, 201);
  await deliver(tripId);
  assert.ok((await listed(p.org)).some((x) => x.type === 'expense_added' && x.body === 'Deniz harcama ekledi: Market (900,00 TL).' && x.subjectId === e.body.id));
  assert.ok((await listed(p.guest)).some((x) => x.type === 'expense_added'));
  assert.equal((await listed(p.deniz)).filter((x) => x.type === 'expense_added').length, 0, 'ekleyen bildirim almaz');
  assert.ok((await listed(p.deniz)).some((x) => x.type === 'transfer_marked_sent' && x.body === 'Mert sana 300,00 TL gönderdiğini işaretledi. Aldıysan onayla.'));
  assert.equal((await call('POST', `/v1/trips/${tripId}/transfers/${t.body.id}/confirm`, p.deniz, { version: 1 }, { 'idempotency-key': key() })).status, 200);
  await deliver(tripId);
  assert.ok((await listed(p.guest)).some((x) => x.type === 'transfer_confirmed' && x.body === 'Deniz 300,00 TL aldığını onayladı.'));

  // Tekrar teslim (yeniden deneme) ikinci bildirim üretmez.
  const before = (await listed(p.org, '?limit=100')).length;
  processed.clear();
  await deliver(tripId);
  assert.equal((await listed(p.org, '?limit=100')).length, before);

  // Plandan çıkarılan üye sonraki olaylarda alıcı olmaz.
  const [gv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${p.guestId}?version=${gv?.version ?? 0}`, p.org)).status, 204);
  assert.equal((await call('PATCH', `/v1/trips/${tripId}/expenses/${e.body.id}`, p.deniz, { description: 'Market (güncel)', version: 1 })).status, 200);
  await deliver(tripId);
  assert.deepEqual((await listed(p.org)).filter((x) => x.type === 'expense_updated').length, 1);
  const [guestUpdates] = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM notifications.notification WHERE recipient_member_id = $1 AND type = 'expense_updated'",
    [p.guestId],
  );
  assert.equal(guestUpdates?.n, '0');
});

type Mail = { to_address: string; template_code: string; category: string; payload: Record<string, unknown>; dedupe_key: string };
const mails = (tripId: string) =>
  asOwner<Mail>(
    "SELECT to_address, template_code, category, payload, dedupe_key FROM notifications.email_outbox WHERE payload->>'tripId' = $1 OR payload::text LIKE '%' || $1 || '%' ORDER BY created_at, id",
    [tripId],
  );

test('e-posta (NOT-02): anlık bildirimler doğrulanmış adrese; özet türleri ve transfer anlık gitmez; günlük özet alıcı başına bir; okunmuş özet dışı; tekrar yok', async () => {
  const p = await party('mail');
  const tripId = p.trip.id;
  // Organizatör ve Deniz'in adresi doğrulanmış; misafir doğrulanmış adres verdi. Plan dışı kullanıcı alıcı değil.
  await asOwner(
    "UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized IN ($1, $2)",
    [`note.mail-org.${run}@example.test`, `note.mail-deniz.${run}@example.test`],
  );
  await asOwner("UPDATE trips.trip_member SET guest_email_normalized = $2, guest_email_verified_at = now() WHERE id = $1", [p.guestId, `mert.${run}@example.test`]);
  await deliver(tripId);
  assert.deepEqual(await mails(tripId), [], 'katılım özet türü: anlık e-posta yok');

  // Oylama açıldı: açan dışındaki üyelerin doğrulanmış adresine, işlem iletisi olarak.
  const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(12), endDate: localDay(13) }] });
  assert.equal(date.status, 201);
  await deliver(tripId);
  const opened = (await mails(tripId)).filter((m) => m.template_code === 'trip_notice');
  assert.deepEqual(opened.map((m) => m.to_address).sort(), [`mert.${run}@example.test`, `note.mail-deniz.${run}@example.test`].sort());
  assert.ok(opened.every((m) => m.category === 'transactional' && m.payload.kind === 'poll_opened' && m.payload.tripId === tripId));
  const rendered = renderEmail('trip_notice', '1', opened[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' });
  assert.equal(rendered.subject, 'Oylama açıldı: İğneada kampı');
  assert.ok(rendered.text.includes('Tarih oylaması açıldı. Oyunu ver.') && rendered.text.includes(`https://ornek.app/planlar/${tripId}`));
  assert.ok(rendered.text.includes('pazarlama iletisi değildir'));
  const queued = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.outbox WHERE event_type = 'email.queued' AND payload->>'category' = 'transactional' AND aggregate_id IN (SELECT id FROM notifications.email_outbox WHERE payload->>'tripId' = $1)",
    [tripId],
  );
  assert.equal(queued[0]?.n, '2');
  // Tekrar teslim ikinci e-posta yazmaz.
  processed.clear();
  await deliver(tripId);
  assert.equal((await mails(tripId)).length, 2);

  // Harcama ve transfer anlık e-posta üretmez; günlük özet: alıcı başına bir; okunmuş bildirim özete girmez.
  const e = await call<Schemas['Expense']>('POST', `/v1/trips/${tripId}/expenses`, p.deniz, {
    payerMemberId: p.denizId, amountKurus: 90000, description: 'Market', category: 'groceries', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201);
  assert.equal((await call('POST', `/v1/trips/${tripId}/transfers`, p.guest, { toMemberId: p.denizId, amountKurus: 30000 }, { 'idempotency-key': key() })).status, 201);
  await deliver(tripId);
  assert.equal((await mails(tripId)).length, 2, 'harcama ve transfer anlık e-posta yok');
  const guestNotes = await listed(p.guest);
  const expenseNote = guestNotes.find((x) => x.type === 'expense_added');
  assert.ok(expenseNote);
  assert.equal((await call('POST', '/v1/notifications/read', p.guest, { ids: [expenseNote.id] })).status, 204);
  await digest.handle();
  await digest.handle();
  const digests = (await mails(tripId)).filter((m) => m.template_code === 'daily_digest');
  // Organizatör: iki katılım + harcama; misafir harcamayı okudu (özet yok); Deniz ekleyen (bildirim yok).
  assert.deepEqual(digests.map((m) => m.to_address), [`note.mail-org.${run}@example.test`]);
  const groups = digests[0]?.payload.groups as { tripTitle: string; lines: string[] }[];
  assert.deepEqual(groups.map((g) => g.tripTitle), ['İğneada kampı']);
  assert.deepEqual(groups[0]?.lines, ['Mert plana katıldı.', 'Deniz plana katıldı.', 'Deniz harcama ekledi: Market (900,00 TL).']);
  const summary = renderEmail('daily_digest', '1', digests[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' });
  assert.ok(summary.subject.startsWith('Günlük özet') && summary.text.includes('- Deniz harcama ekledi: Market (900,00 TL).'));
});

test('kutu (AC; AZ-01, AZ-04): yalnız kendi bildirimleri; okunmamış filtresi; imleçli sayfa; kimlikle ve ana kadar okundu; başkasınınki yok sayılır', async () => {
  const p = await party('box');
  const tripId = p.trip.id;
  await deliver(tripId);
  const all = await listed(p.org);
  assert.equal(all.length, 2);
  // Sayfa: yeni önce; imleç isteyene ve filtreye bağlı.
  const first = await inbox(p.org, '?limit=1');
  assert.equal(first.body.items[0]?.id, all[0]?.id);
  const cursor = encodeURIComponent(first.body.page.nextCursor ?? '');
  assert.deepEqual((await listed(p.org, `?limit=1&cursor=${cursor}`)).map((x) => x.id), [all[1]?.id]);
  assert.equal((await inbox(p.org, `?limit=1&unreadOnly=true&cursor=${cursor}`)).status, 422);
  assert.equal((await inbox(p.deniz, `?limit=1&cursor=${cursor}`)).status, 422);
  assert.equal((await inbox(p.org, '?unreadOnly=evet')).status, 422);
  assert.equal((await inbox(null)).status, 401);
  assert.deepEqual(await listed(p.outsider), []);

  // Başkası okundu işaretleyemez (sessizce yok sayılır); sahibi kimlikle işaretler; okunmamış filtresi.
  assert.equal((await call('POST', '/v1/notifications/read', p.deniz, { ids: [all[0]?.id] })).status, 204);
  assert.equal((await listed(p.org, '?unreadOnly=true')).length, 2);
  assert.equal((await call('POST', '/v1/notifications/read', p.org, { ids: [all[0]?.id, uuidv7()] })).status, 204);
  const unread = await listed(p.org, '?unreadOnly=true');
  assert.deepEqual(unread.map((x) => x.id), [all[1]?.id]);
  const marked = (await listed(p.org)).find((x) => x.id === all[0]?.id);
  assert.ok(marked?.readAt !== null);
  // Bir ana kadar hepsi; gövde kuralları.
  assert.equal((await call('POST', '/v1/notifications/read', p.org, { all: true, before: new Date().toISOString() })).status, 204);
  assert.deepEqual(await listed(p.org, '?unreadOnly=true'), []);
  for (const bad of [{}, { ids: [] }, { all: true }, { all: true, before: 'dün' }, { ids: [all[0]?.id], all: true }]) {
    assert.equal((await call('POST', '/v1/notifications/read', p.org, bad)).status, 422, JSON.stringify(bad));
  }
});

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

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
  mailer = new NoticeMailer(
    {
      secretKek: process.env.EMAIL_SECRET_KEK as string,
      secretKekVersion: 1,
      addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string,
    },
    new Outbox(),
  );
  fanout = new NotifyFanoutHandler(worker.db, registry, mailer);
  digest = new NotificationDigestHandler(worker.db, registry, mailer);
});

after(async () => {
  await app.close();
  await worker.db.destroy();
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`;
  await asOwner(`DELETE FROM notifications.notification WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner('DELETE FROM notifications.email_outbox WHERE to_address LIKE $1', [`%${run}%`]);
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`note.%.${run}@example.test`]);
});
