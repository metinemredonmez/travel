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
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import type { MailTransport, OutgoingEmail } from '../src/modules/notifications/mail-transport.js';
import { NoticeMailer } from '../src/modules/notifications/notice-mailer.js';
import { NotifyFanoutHandler } from '../src/modules/notifications/notify-fanout.handler.js';
import { PushDispatcher } from '../src/modules/notifications/push-dispatcher.js';
import { type PushResult, PushSendHandler } from '../src/modules/notifications/push-send.handler.js';
import type { PushMessage, PushTransport } from '../src/modules/notifications/push-transport.js';
import { dateLabel } from '../src/modules/notifications/notice-text.js';
import { renderEmail } from '../src/modules/notifications/templates.js';
import { BookingReminderHandler } from '../src/modules/trips/booking-reminder.handler.js';
import { PollReminderHandler } from '../src/modules/trips/poll-reminder.handler.js';
import { TripLifecycleHandler } from '../src/modules/trips/trip-lifecycle.handler.js';
import { TripNatureAlertHandler } from '../src/modules/trips/nature-alert.handler.js';
import { TripWeatherAlertHandler } from '../src/modules/trips/weather-alert.handler.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { WorkerConfig } from '../src/platform/config.js';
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
import { testMonitor } from './support/integrations.js';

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
let reminder: PollReminderHandler;
let bookingReminder: BookingReminderHandler;
let lifecycle: TripLifecycleHandler;
let weatherAlert: TripWeatherAlertHandler;
let natureAlert: TripNatureAlertHandler;
let pushSend: PushSendHandler;
let emailSend: EmailSendHandler;
const sentMail: OutgoingEmail[] = [];
const recordingMail: MailTransport = {
  send: (mail) => {
    sentMail.push(mail);
    return Promise.resolve({ providerMessageId: `t-${mail.id}`, duplicate: false });
  },
};
/** Sahte push sağlayıcısı: gönderilenleri toplar; listedeki token için "cihaz kayıtlı değil" döner. Dışarıya istek yok. */
const pushes: PushMessage[] = [];
const unregistered = new Set<string>();
const fakePush: PushTransport = {
  enabled: true,
  send: (m) => {
    if (unregistered.has(m.token)) return Promise.resolve({ outcome: 'invalid_token', duplicate: false });
    pushes.push(m);
    return Promise.resolve({ outcome: 'sent', duplicate: false });
  },
};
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

  // BUS-05: olay üretildikten sonra, teslimden önce plandan çıkarılan üye alıcı olmaz (alıcılar teslimde yeniden okunur).
  assert.equal((await call('PATCH', `/v1/trips/${tripId}/expenses/${e.body.id}`, p.deniz, { description: 'Market (güncel)', version: 1 })).status, 200);
  const [gv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${p.guestId}?version=${gv?.version ?? 0}`, p.org)).status, 204);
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

const events = async (tripId: string, type: string): Promise<number> =>
  Number((await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM platform.outbox WHERE event_type = $1 AND payload->>\'tripId\' = $2', [type, tripId]))[0]?.n);

/** Bungalov hücresine (407, 303) taze tahmin: `[gün, saat, rüzgâr km/sa, yağış olasılığı %]`. */
async function forecast(points: [number, number, number, number][]): Promise<void> {
  const hours = points.map(([day, hour, wind, prob]) => ({
    t: new Date(`${localDay(day)}T${String(hour).padStart(2, '0')}:00:00+03:00`).toISOString(),
    tempC: 20, precipMm: 0, precipProb: prob, windKmh: wind, gustKmh: wind, code: 3,
  }));
  await asOwner(
    `INSERT INTO weather.forecast_cache (lat_e1, lon_e1, provider, model, fetched_at, expires_at, forecast_start, forecast_end, hourly, status, attribution)
     VALUES (407, 303, 'open_meteo', 'best_match', now(), now() + interval '3 hours', now() - interval '1 day', now() + interval '10 days', $1, 'ok', 'Open-Meteo')
     ON CONFLICT (lat_e1, lon_e1, provider) DO UPDATE SET fetched_at = now(), expires_at = now() + interval '3 hours', hourly = EXCLUDED.hourly, status = 'ok'`,
    [JSON.stringify(hours)],
  );
}

test('zamanlanmış bildirimler (NOT-J): son 24 saat yalnız oy vermemişlere ve bir kez; hava uyarısı bütün üyelere e-postayla, aynı küme bir kez, değişen küme yeniden', async () => {
  const p = await party('soon');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized IN ($1, $2)', [
    `note.soon-org.${run}@example.test`,
    `note.soon-deniz.${run}@example.test`,
  ]);
  try {
    const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, {
      type: 'date', closesAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), options: [{ startDate: localDay(1), endDate: localDay(2) }],
    });
    assert.equal(date.status, 201, JSON.stringify(date.body));
    const optionId = date.body.options[0]?.id ?? '';
    assert.equal((await call('PUT', `/v1/trips/${tripId}/polls/${date.body.id}/votes/me`, p.deniz, { votes: [{ optionId, value: 'yes' }] })).status, 200);
    await deliver(tripId);
    // Açılıştan 3 gün sonra, kapanışa 20 saat kala.
    await asOwner("UPDATE trips.poll SET created_at = now() - interval '3 days', closes_at = now() + interval '20 hours' WHERE id = $1", [date.body.id]);
    assert.ok((await reminder.run()) >= 1);
    assert.equal(await reminder.run(), 0, 'bir kez');
    assert.equal(await events(tripId, 'poll.closing_soon'), 1);
    await deliver(tripId);
    const closing = (c: Client) => listed(c).then((n) => n.filter((x) => x.type === 'poll_closing_soon'));
    const [orgNote] = await closing(p.org);
    assert.match(orgNote?.body ?? '', /^Tarih oylaması kapanmak üzere \(son: \d{1,2} \S+ \d{2}:\d{2}\)\. Oyunu ver\.$/);
    assert.equal((await closing(p.guest)).length, 1);
    assert.deepEqual(await closing(p.deniz), [], 'oy veren hatırlatma almaz');
    const soonMails = (await mails(tripId)).filter((m) => m.payload.kind === 'poll_closing_soon');
    assert.deepEqual(soonMails.map((m) => m.to_address), [`note.soon-org.${run}@example.test`], 'yalnız doğrulanmış adres');
    assert.equal(renderEmail('trip_notice', '1', soonMails[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' }).subject, 'Oylamanın son 24 saati: İğneada kampı');

    // Karar 1–2 gün sonrası için; tahminde 1. gün rüzgâr 55, 2. gün yağış olasılığı %80; bugünkü fırtına plan dışında.
    const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
    assert.equal(plan.status, 201, JSON.stringify(plan.body));
    const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
    const lock = await call('POST', `/v1/trips/${tripId}/decision`, p.org, { dateOptionId: optionId, planOptionId: plan.body.options[0]?.id, tripVersion: v });
    assert.equal(lock.status, 201, JSON.stringify(lock.body));
    await deliver(tripId);
    await forecast([[0, 12, 95, 99], [1, 12, 55, 20], [1, 13, 20, 30], [2, 15, 10, 80]]);
    assert.ok((await weatherAlert.run()) >= 1);
    assert.equal(await events(tripId, 'trip.weather_alert'), 1);
    await weatherAlert.run();
    assert.equal(await events(tripId, 'trip.weather_alert'), 1, 'aynı küme bir kez');
    await deliver(tripId);
    const d1 = dateLabel(localDay(1), localDay(1));
    const d2 = dateLabel(localDay(2), localDay(2));
    const expected = `Hava uyarısı — ${d1}: rüzgâr 55 km/sa; ${d2}: yağış olasılığı %80. Hazırlığını buna göre yap.`;
    for (const c of [p.org, p.deniz, p.guest]) {
      assert.deepEqual((await listed(c)).filter((x) => x.type === 'weather_alert').map((x) => x.body), [expected]);
    }
    const wxMails = (await mails(tripId)).filter((m) => m.payload.kind === 'weather_alert');
    assert.deepEqual(wxMails.map((m) => m.to_address).sort(), [`note.soon-deniz.${run}@example.test`, `note.soon-org.${run}@example.test`]);
    const wx = renderEmail('trip_notice', '1', wxMails[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' });
    assert.ok(wx.subject === 'Hava uyarısı: İğneada kampı' && wx.text.includes(expected));
    // Küme değişti (2. gün rüzgâr da): yeni uyarı.
    await forecast([[1, 12, 55, 20], [2, 15, 60, 80]]);
    await weatherAlert.run();
    assert.equal(await events(tripId, 'trip.weather_alert'), 2);
    await deliver(tripId);
    assert.ok((await listed(p.guest)).some((x) => x.type === 'weather_alert' && x.body.includes(`${d2}: rüzgâr 60 km/sa, yağış olasılığı %80`)));
  } finally {
    await asOwner('DELETE FROM weather.forecast_cache WHERE lat_e1 = 407 AND lon_e1 = 303');
  }
});

test('doğa uyarısı ve B planı (WX-02, GRP-15, BUS-05): yaklaşan planda bütün üyelere bir kez, e-postayla; bilgi düzeyi ve kaldırılan uyarı gönderilmez; B planı oylaması tek bildirim', async () => {
  const p = await party('doga');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized IN ($1, $2)', [`note.doga-org.${run}@example.test`, `note.doga-deniz.${run}@example.test`]);
  const alerts: string[] = [];
  const add = async (severity: string, title: string, from = 0, to = 30): Promise<string> => {
    const [a] = await asOwner<{ id: string }>(
      `INSERT INTO catalog.nature_alert (kind, severity, title, starts_on, ends_on, source) VALUES ('forest_ban', $1, $2, $3, $4, 'Sakarya Valiliği') RETURNING id`, [severity, title, localDay(from), localDay(to)]);
    alerts.push(a?.id ?? '');
    await asOwner('INSERT INTO catalog.nature_alert_district (alert_id, district_id) VALUES ($1, $2)', [a?.id, S.districtSapanca]);
    return a?.id ?? '';
  };
  try {
    const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(9), endDate: localDay(10) }] });
    const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
    const lock = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${tripId}/decision`, p.org, { dateOptionId: date.body.options[0]?.id, planOptionId: plan.body.options[0]?.id, tripVersion: (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version });
    assert.equal(lock.status, 201, JSON.stringify(lock.body));
    const decisionId = lock.body.decision.id;
    await add('critical', 'Ormana giriş yasağı');
    await add('info', 'Yürüyüş yolu dar');
    await add('warning', 'Plan günlerinden önce', 0, 3);
    await natureAlert.run();
    assert.equal(await events(tripId, 'trip.nature_alert'), 0, 'girişe 7 günden çok var');
    // Tarihler yaklaşınca (karar satırı doğrudan ileri alınır): yalnız çakışan ve bilgi düzeyinin üstündeki.
    await asOwner('ALTER TABLE trips.trip_decision DISABLE TRIGGER USER');
    await asOwner('UPDATE trips.trip_decision SET start_date = $2, end_date = $3 WHERE id = $1', [decisionId, localDay(6), localDay(7)]);
    await asOwner('ALTER TABLE trips.trip_decision ENABLE TRIGGER USER');
    assert.ok((await natureAlert.run()) >= 1);
    await natureAlert.run();
    assert.equal(await events(tripId, 'trip.nature_alert'), 1, 'karar ve uyarı başına bir kez');
    await deliver(tripId);
    const name = lock.body.decision.plan.placeName;
    const expected = `${name}: Ormana giriş yasağı. Kaynak: Sakarya Valiliği. Gitmeden önce resmî duyuruyu kontrol et.`;
    for (const c of [p.org, p.deniz, p.guest]) assert.deepEqual((await listed(c)).filter((x) => x.type === 'nature_alert').map((x) => x.body), [expected]);
    const sent = (await mails(tripId)).filter((m) => m.payload.kind === 'nature_alert');
    assert.deepEqual(sent.map((m) => m.to_address).sort(), [`note.doga-deniz.${run}@example.test`, `note.doga-org.${run}@example.test`]);
    assert.equal(renderEmail('trip_notice', '1', sent[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' }).subject, 'Doğa uyarısı: İğneada kampı');

    // Olay yazıldıktan sonra kaldırılan uyarı gönderilmez.
    const gone = await add('warning', 'Yol kapalı');
    await natureAlert.run();
    await asOwner("UPDATE catalog.nature_alert SET status = 'cancelled' WHERE id = $1", [gone]);
    await deliver(tripId);
    assert.equal((await listed(p.guest)).filter((x) => x.type === 'nature_alert').length, 1);

    const opened = await call<Schemas['BackupPollResult']>('POST', `/v1/trips/${tripId}/backup-poll`, p.org, { tripVersion: (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version, placeIds: [S.placeCamp] });
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const before = (await listed(p.deniz)).length;
    await deliver(tripId);
    const notes = await listed(p.deniz);
    assert.deepEqual([notes.length - before, notes[0]?.type, notes[0]?.body], [1, 'poll_opened', 'Plan günleri için doğa uyarısı var: aynı günler için B planı oylaması açıldı. Oyunu ver.']);
  } finally {
    await asOwner('DELETE FROM catalog.nature_alert WHERE id = ANY ($1::uuid[])', [alerts]);
  }
});

test('birleştirme önerisi (ACC-04 AC2, NOT-01; AZ-04, BUS-05): onaylayacak iki kayda, önerene değil; öneri kimliği bildirimde; sonuçlanan öneri duyurulmaz', async () => {
  const p = await party('merge');
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized = $1', [`note.merge-deniz.${run}@example.test`]);
  const tripId = p.trip.id;
  await deliver(tripId);
  const propose = async (targetMemberId: string) => {
    const r = await call<Schemas['MergeRequest'] & ProblemBody>('POST', `/v1/trips/${tripId}/members/merge`, p.org, { method: 'organizer_proposal', sourceMemberId: p.guestId, targetMemberId });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return r.body.id;
  };
  const merges = async (c: Client) => (await listed(c)).filter((x) => x.type === 'member_merge_requested');

  const first = await propose(p.denizId);
  assert.equal(await deliver(tripId), 1);
  for (const c of [p.guest, p.deniz]) {
    const [note, ...rest] = await merges(c);
    assert.equal(rest.length, 0);
    assert.deepEqual([note?.subjectId, note?.tripId, note?.title], [first, tripId, 'İğneada kampı']);
    assert.match(note?.body ?? '', /^Organizatör "Mert" ve "Deniz" kayıtlarını birleştirmeyi önerdi\. İkisi de sensen \d{1,2} \S+ \d{2}:\d{2} tarihine kadar onayla\.$/);
  }
  assert.deepEqual([(await merges(p.org)).length, (await merges(p.outsider)).length], [0, 0], 'öneren onaylayamaz, dışarıdaki görmez');
  // 48 saatte kapanır: hesabı olan kişiye e-posta da gider; bağlantı bildirimler sayfasıdır, öneri kimliği yazılmaz.
  const [mail] = await asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM notifications.email_outbox WHERE template_code = 'trip_notice' AND payload->>'kind' = 'member_merge_requested' AND payload->>'tripId' = $1",
    [tripId],
  );
  assert.ok(mail && !JSON.stringify(mail.payload).includes(first));
  const text = renderEmail('trip_notice', '1', mail.payload, {}, { appPublicOrigin: ORIGIN }).text;
  assert.ok(text.includes(`Bildirimlerini aç: ${ORIGIN}/bildirimler`) && !text.includes('/planlar/'), text);

  // Organizatör hedefse yalnız kaynak kayda gider. Onaydan sonra işlenen olay kimseye bir şey yazmaz.
  await asOwner('DELETE FROM trips.member_merge_request WHERE id = $1', [first]);
  const second = await propose(p.orgId);
  assert.equal((await call('POST', `/v1/trips/${tripId}/members/merge-requests/${second}/accept`, p.guest, { version: 1 })).status, 200);
  assert.equal(await deliver(tripId), 1);
  for (const c of [p.org, p.deniz]) assert.ok(!(await merges(c)).some((x) => x.subjectId === second));
});

test('kapora ve ücretsiz iptal hatırlatması (G-12, BUS-05): yalnız rezervasyon sorumlusuna, tarih başına bir kez, e-posta ve bildirimle; bu arada ödendiyse gönderilmez', async () => {
  const p = await party('book');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized IN ($1, $2)', [`note.book-org.${run}@example.test`, `note.book-deniz.${run}@example.test`]);
  const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(20), endDate: localDay(21) }] });
  const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.deepEqual([date.status, plan.status], [201, 201], JSON.stringify([date.body, plan.body]));
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const lock = await call('POST', `/v1/trips/${tripId}/decision`, p.org, { dateOptionId: date.body.options[0]?.id, planOptionId: plan.body.options[0]?.id, tripVersion: v, bookingOwnerMemberId: p.denizId });
  assert.equal(lock.status, 201, JSON.stringify(lock.body));
  await deliver(tripId);
  const booking = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.booking;
  assert.ok(booking);
  const put = (version: number, body: Record<string, unknown>) =>
    call<Schemas['TripBooking'] & ProblemBody>('PUT', `/v1/trips/${tripId}/booking`, p.deniz, { status: 'not_started', depositDueOn: null, freeCancelUntil: null, ...body, version });
  const set = await put(booking.version, { depositDueOn: localDay(2), freeCancelUntil: localDay(5) });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.ok((await bookingReminder.run()) >= 1);
  await bookingReminder.run();
  assert.equal(await events(tripId, 'trip.booking_deadline'), 1, 'kapora bir kez; iptal gününe daha beş gün var');
  await deliver(tripId);
  const got = async (c: Client) => (await listed(c)).filter((x) => x.type === 'booking_deadline').map((x) => x.body);
  const [text] = await got(p.deniz);
  assert.match(text ?? '', new RegExp(`^\\[TEST\\] Göl Kenarı Bungalov için (%\\d+ )?kaporanın son günü ${dateLabel(localDay(2), localDay(2))}\\. Gönderdiysen planda işaretle\\.$`));
  assert.deepEqual([await got(p.org), await got(p.guest)], [[], []], 'yalnız sorumlu');
  const sent = (await mails(tripId)).filter((m) => m.payload.kind === 'booking_deadline');
  assert.deepEqual(sent.map((m) => m.to_address), [`note.book-deniz.${run}@example.test`]);
  assert.equal(renderEmail('trip_notice', '1', sent[0]?.payload ?? {}, {}, { appPublicOrigin: 'https://ornek.app' }).subject, 'Rezervasyon için son günler: İğneada kampı');

  // Tarih değişti: yeni tarih için olay yazılır; teslimden önce kapora ödendi işaretlenirse kapora bildirimi düşer, iptal günü gider.
  const moved = await put(set.body.version, { depositDueOn: localDay(1), freeCancelUntil: localDay(1) });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  await bookingReminder.run();
  assert.equal(await events(tripId, 'trip.booking_deadline'), 3);
  assert.equal((await put(moved.body.version, { status: 'deposit_paid', depositDueOn: localDay(1), freeCancelUntil: localDay(1) })).status, 200);
  await deliver(tripId);
  assert.deepEqual((await got(p.deniz)).sort(), [text, `[TEST] Göl Kenarı Bungalov için ücretsiz iptalin son günü ${dateLabel(localDay(1), localDay(1))}. Koşulu tesisten doğrula.`].sort());
});

test('geç işlenen olay (ADM-10 yeniden deneme; BUS-05, G-110): kapanmış oylama "açıldı", yeniden açılan karar "kilitlendi", geçmiş gün "hava uyarısı" diye duyurulmaz; plan bildirimi 48 saat sonra bayattır', async () => {
  const p = await party('late');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized = $1', [`note.late-deniz.${run}@example.test`]);
  const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(12), endDate: localDay(13) }] });
  const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.deepEqual([date.status, plan.status], [201, 201], JSON.stringify([date.body, plan.body]));
  // Meşru yol: açık oylama duyurulur, e-postanın son gönderim anı 48 saat sonrasıdır.
  const [opened] = await asOwner<{ id: string; payload: Record<string, unknown> }>("SELECT id, payload FROM platform.outbox WHERE event_type = 'poll.opened' AND payload->>'pollId' = $1", [date.body.id]);
  for (const route of ROUTES['poll.opened']) await fanout.handle(route.data(opened?.payload as never, opened?.id ?? '') as never);
  processed.add(opened?.id ?? '');
  assert.equal((await listed(p.deniz)).filter((x) => x.type === 'poll_opened').length, 1);
  const [mail] = await asOwner<{ hours: number }>(
    "SELECT round(extract(epoch FROM not_after - created_at) / 3600)::integer AS hours FROM notifications.email_outbox WHERE to_address = $1 AND payload->>'kind' = 'poll_opened'", [`note.late-deniz.${run}@example.test`]);
  assert.equal(mail?.hours, 48);

  // Karar plan oylamasını kapatır, sonra yeniden açılır; "açıldı" ve "kilitlendi" olayları ancak bundan sonra işlenir.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const lock = await call('POST', `/v1/trips/${tripId}/decision`, p.org, { dateOptionId: date.body.options[0]?.id, planOptionId: plan.body.options[0]?.id, tripVersion: v });
  assert.equal(lock.status, 201, JSON.stringify(lock.body));
  const v2 = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const reopen = await call('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'planning', reason: 'Tarih değişecek', version: v2 });
  assert.ok(reopen.status < 300, JSON.stringify(reopen.body));
  const late = async (type: EventType, payload: Record<string, unknown>) => {
    for (const route of ROUTES[type]) if (route.queue === 'notify-fanout') await fanout.handle(route.data(payload as never, uuidv7()) as never);
  };
  const [planOpened] = await asOwner<{ payload: Record<string, unknown> }>("SELECT payload FROM platform.outbox WHERE event_type = 'poll.opened' AND payload->>'pollId' = $1", [plan.body.id]);
  const [decided] = await asOwner<{ payload: Record<string, unknown> }>("SELECT payload FROM platform.outbox WHERE event_type = 'trip.decided' AND payload->>'tripId' = $1", [tripId]);
  await asOwner("UPDATE trips.poll SET status = 'closed', closed_at = now(), closed_by = 'member' WHERE id = $1 AND status = 'open'", [plan.body.id]);
  await late('poll.opened', planOpened?.payload ?? {});
  await late('trip.decided', decided?.payload ?? {});
  const past = { tripId, decisionId: (decided?.payload.decisionId as string) ?? '', days: [{ date: localDay(-1), windKmh: 60 }] };
  await late('trip.weather_alert', past);
  assert.deepEqual(types(await listed(p.deniz)), ['poll_opened'], 'eski haber gitmez');
  // Yarının uyarısı gider: süzgeç yalnız geçmiş günü keser.
  await late('trip.weather_alert', { ...past, days: [...past.days, { date: localDay(1), windKmh: 60 }] });
  const [wx] = (await listed(p.deniz)).filter((x) => x.type === 'weather_alert');
  assert.ok(wx !== undefined && wx.body.includes(dateLabel(localDay(1), localDay(1))) && !wx.body.includes(dateLabel(localDay(-1), localDay(-1))), JSON.stringify(wx));
});

/** Sahip rolle geçmiş tarihli kilitli karar (API geçmiş tarihi kilitlemez): kapalı oylamalar, seçenekler, karar. */
async function decideInPast(tripId: string, memberId: string, start: string, end: string): Promise<void> {
  const one = async (text: string, params: unknown[]): Promise<string> => (await asOwner<{ id: string }>(text, params))[0]?.id ?? '';
  const poll = (type: string) =>
    one("INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id) VALUES (uuidv7(), $1, $2, 'closed', now(), 'decision', $3) RETURNING id", [tripId, type, memberId]);
  const datePoll = await poll('date');
  const planPoll = await poll('plan');
  const dateOpt = await one(
    "INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id) VALUES ($1, $2, 'date', $3, $4, $5) RETURNING id",
    [datePoll, tripId, start, end, memberId],
  );
  const planOpt = await one(
    `INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, place_id, plan_snapshot, snapshot_taken_at, added_by_member_id)
     VALUES ($1, $2, 'plan', $3, '{"placeName":"Bungalov"}', now(), $4) RETURNING id`,
    [planPoll, tripId, S.placeBungalow, memberId],
  );
  const decision = await one(
    `INSERT INTO trips.trip_decision (trip_id, decision_no, date_option_id, plan_option_id, start_date, end_date, place_id, plan_snapshot, decided_by_member_id, differs_from_winner)
     VALUES ($1, 1, $2, $3, $4, $5, $6, '{"placeName":"Bungalov"}', $7, false) RETURNING id`,
    [tripId, dateOpt, planOpt, start, end, S.placeBungalow, memberId],
  );
  await asOwner("UPDATE trips.trip SET status = 'decided', current_decision_id = $2, version = version + 1 WHERE id = $1", [tripId, decision]);
}

test('plan yaşam döngüsü (NOT-J): bitişten sonra tamamlanır ve üyelere defter hatırlatması (e-postasız); 90 gün sonra arşiv, defter salt okunur; tarih adayları geçti organizatöre bir kez', async () => {
  const p = await party('done');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized = $1', [`note.done-org.${run}@example.test`]);
  await deliver(tripId);
  await decideInPast(tripId, p.orgId, localDay(-3), localDay(-2));
  assert.ok((await lifecycle.run()).completed >= 1);
  assert.equal((await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.status, 'completed');
  assert.equal((await lifecycle.run()).completed, 0, 'bir kez');
  await deliver(tripId);
  for (const c of [p.org, p.deniz, p.guest]) {
    assert.deepEqual((await listed(c)).filter((x) => x.type === 'trip_reminder').map((x) => x.body), ['Plan tamamlandı. Harcamaları ekle ve hesaplaşmayı kontrol et.']);
  }
  assert.deepEqual(await mails(tripId), [], 'hatırlatma e-postası yok');
  // Tamamlanan planda harcama girilir; arşivde girilmez.
  const expense = () =>
    call('POST', `/v1/trips/${tripId}/expenses`, p.deniz, {
      payerMemberId: p.denizId, amountKurus: 12000, description: 'Odun', category: 'groceries', spentOn: localDay(-2), splitType: 'equal',
      shares: [{ memberId: p.orgId }, { memberId: p.denizId }],
    }, { 'idempotency-key': key() });
  assert.equal((await expense()).status, 201);
  await asOwner("UPDATE trips.trip SET completed_at = now() - interval '91 days' WHERE id = $1", [tripId]);
  assert.ok((await lifecycle.run()).archived >= 1);
  assert.equal((await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.status, 'archived');
  assert.equal((await expense()).status, 409);
  const moves = await asOwner<{ m: string }>(
    "SELECT from_status || '>' || to_status || ':' || actor_kind AS m FROM trips.trip_status_transition WHERE trip_id = $1 AND actor_kind = 'system' ORDER BY created_at, id",
    [tripId],
  );
  assert.deepEqual(moves.map((r) => r.m), ['decided>completed:system', 'completed>archived:system']);

  // Saklama süresi dolan plan (41 §15.1; 0093): 30 gün önceden bütün üyelere haber, gününde silinir.
  await asOwner("UPDATE trips.trip SET completed_at = now() - interval '24 months', created_at = now() - interval '25 months' WHERE id = $1", [tripId]);
  assert.equal((await lifecycle.run()).purgeScheduled >= 1, true);
  await deliver(tripId);
  for (const c of [p.org, p.deniz, p.guest]) {
    const last = (await listed(c)).filter((x) => x.type === 'trip_reminder').map((x) => x.body);
    assert.ok(last.some((b) => /^Bu plan iki yıldır kullanılmadı; .* tarihinde masraflarıyla birlikte silinecek\./.test(b)), JSON.stringify(last));
  }
  assert.deepEqual(await mails(tripId), [], 'silme haberi e-postayla gitmez');
  assert.equal((await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).status, 200, 'gününe kadar açılır');

  // Karar verilmemiş plan: son tarih adayı 7 günden eski → organizatörlere bir kez.
  const s = await party('stale');
  await deliver(s.trip.id);
  const [poll] = await asOwner<{ id: string }>(
    "INSERT INTO trips.poll (id, trip_id, type, status, closed_at, closed_by, created_by_member_id) VALUES (uuidv7(), $1, 'date', 'closed', now(), 'system', $2) RETURNING id",
    [s.trip.id, s.orgId],
  );
  await asOwner(
    "INSERT INTO trips.poll_option (poll_id, trip_id, poll_type, start_date, end_date, added_by_member_id) VALUES ($1, $2, 'date', $3, $4, $5)",
    [poll?.id, s.trip.id, localDay(-12), localDay(-10), s.orgId],
  );
  assert.ok((await lifecycle.run()).datesPassed >= 1);
  await lifecycle.run();
  assert.equal(await events(s.trip.id, 'trip.dates_passed'), 1, 'aday başına bir kez');
  await deliver(s.trip.id);
  const last = dateLabel(localDay(-10), localDay(-10));
  assert.deepEqual((await listed(s.org)).filter((x) => x.type === 'trip_reminder').map((x) => x.body), [
    `Son tarih adayı (${last}) geçti ve karar verilmedi. Yeni tarih oylaması açabilir ya da planı iptal edebilirsin.`,
  ]);
  assert.deepEqual((await listed(s.deniz)).filter((x) => x.type === 'trip_reminder'), []);
});

type Device = Schemas['Device'] & ProblemBody;
const pushToken = (tag: string): string => `ExponentPushToken[${tag}${run}]`;
const device = (c: Client | null, body: unknown) => call<Device>('POST', '/v1/devices', c, body);

/** Plana ait bildirimlerden yazılmış, henüz gönderilmemiş push olaylarını gönderir; sonuçları sırayla döner. */
const pushed = new Set<string>();
async function sendPushes(tripId: string): Promise<PushResult[]> {
  const rows = await asOwner<{ id: string; notification_id: string; device_id: string }>(
    `SELECT o.id, o.payload->>'notificationId' AS notification_id, o.payload->>'deviceId' AS device_id
       FROM platform.outbox o
      WHERE o.event_type = 'push.queued'
        AND (o.payload->>'notificationId')::uuid IN (SELECT id FROM notifications.notification WHERE trip_id = $1)
      ORDER BY o.id`,
    [tripId],
  );
  const out: PushResult[] = [];
  for (const r of rows) {
    if (pushed.has(r.id)) continue;
    pushed.add(r.id);
    for (const route of ROUTES['push.queued']) {
      assert.equal(route.queue, 'push-send');
      const job = route.data({ notificationId: r.notification_id, deviceId: r.device_id }, r.id) as { notificationId: string; deviceId: string };
      out.push(await pushSend.send(job));
    }
  }
  return out;
}

test('push cihazı (NOT-03; AZ-01, AZ-04, INP-01): yalnız hesap; Expo token biçimi; yanıtta token yok; yeniden kayıtta aynı kimlik; başka hesapta yeni kimlik; silme yalnız kendi', async () => {
  const p = await party('dev');
  const t = pushToken('dev-a');
  const ok = { platform: 'ios', pushToken: t, appVersion: '1.4.0' };
  assert.equal((await device(null, ok)).status, 401);
  assert.equal((await device(p.guest, ok)).status, 401, 'misafirin cihazı yok');
  for (const bad of [
    { ...ok, pushToken: 'abc' },
    { ...ok, pushToken: `ExponentPushToken[a b]` },
    { ...ok, pushToken: `ExponentPushToken[${'x'.repeat(201)}]` },
    { ...ok, platform: 'web' },
    { ...ok, appVersion: '1.0 beta' },
    { ...ok, provider: 'fcm' },
    { platform: 'ios', pushToken: t },
  ]) {
    assert.equal((await device(p.deniz, bad)).status, 422, JSON.stringify(bad));
  }
  const first = await device(p.deniz, ok);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.deepEqual(validate('#/components/schemas/Device', first.body), []);
  assert.deepEqual(Object.keys(first.body).sort(), ['appVersion', 'createdAt', 'id', 'platform']);
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  assert.ok(!JSON.stringify(first.body).includes(t), 'token yanıtta yok');
  const again = await device(p.deniz, { ...ok, appVersion: '1.5.0', platform: 'ios' });
  assert.equal(again.status, 201);
  assert.equal(again.body.id, first.body.id, 'aynı cihaz aynı kimlik');
  assert.equal(again.body.appVersion, '1.5.0');
  // Cihazda hesap değişti: kayıt yeni hesaba geçer, eski kimlik artık kimsenin değil.
  const moved = await device(p.org, ok);
  assert.equal(moved.status, 201);
  assert.notEqual(moved.body.id, first.body.id);
  assert.equal((await call('DELETE', `/v1/devices/${first.body.id}`, p.deniz)).status, 404);
  // Başkasının cihazı, olmayan ve biçimsiz kimlik aynı 404; kendi cihazı 204, ikinci kez 404.
  assert.equal((await call('DELETE', `/v1/devices/${moved.body.id}`, p.deniz)).status, 404);
  assert.equal((await call('DELETE', `/v1/devices/${uuidv7()}`, p.org)).status, 404);
  assert.equal((await call('DELETE', '/v1/devices/abc', p.org)).status, 404);
  assert.equal((await call('DELETE', `/v1/devices/${moved.body.id}`, p.guest)).status, 401);
  assert.equal((await call('DELETE', `/v1/devices/${moved.body.id}`, p.org)).status, 204);
  assert.equal((await call('DELETE', `/v1/devices/${moved.body.id}`, p.org)).status, 404);
  const [left] = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM notifications.device_token WHERE token = $1', [t]);
  assert.equal(left?.n, '0');
});

test('mobil push (NOT-03; PRD §11): push alan türde kayıtlı üyenin her cihazına bir kez; misafire ve harcamaya yok; metinde kişisel veri yok; okunmuş bildirim ve el değiştiren cihaz gitmez; kayıtsız cihaz iptal edilir', async () => {
  const p = await party('push');
  const tripId = p.trip.id;
  await deliver(tripId);
  await sendPushes(tripId);
  const phone = pushToken('push-phone');
  const tablet = pushToken('push-tablet');
  const orgPhone = pushToken('push-org');
  for (const [c, token, platform] of [[p.deniz, phone, 'ios'], [p.deniz, tablet, 'android'], [p.org, orgPhone, 'ios']] as const) {
    assert.equal((await device(c, { platform, pushToken: token, appVersion: '1.0.0' })).status, 201);
  }
  pushes.length = 0;

  // Oylama açıldı: açan organizatör hariç; kayıtlı üyenin iki cihazına; misafire push yok. Metin sabit, plan adı yok.
  const poll = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, {
    type: 'date', closesAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), options: [{ startDate: localDay(20), endDate: localDay(21) }],
  });
  assert.equal(poll.status, 201, JSON.stringify(poll.body));
  await deliver(tripId);
  assert.deepEqual(await sendPushes(tripId), ['sent', 'sent']);
  assert.deepEqual(pushes.map((m) => m.token).sort(), [phone, tablet].sort());
  const [denizNote] = (await listed(p.deniz)).filter((x) => x.type === 'poll_opened');
  for (const m of pushes) {
    assert.deepEqual(
      { title: m.title, body: m.body, data: m.data, provider: m.provider },
      { title: 'Oylama açıldı', body: 'Planında yeni bir oylama açıldı. Oyunu ver.', data: { notificationId: denizNote?.id, tripId, type: 'poll_opened' }, provider: 'expo' },
    );
    assert.ok(!`${m.title} ${m.body}`.includes('İğneada'), 'plan adı push metninde yok');
  }
  // Aynı olayın yeniden dağıtımı ikinci push üretmez.
  const [opened] = await asOwner<{ id: string; payload: Record<string, unknown> }>(
    "SELECT id, payload FROM platform.outbox WHERE event_type = 'poll.opened' AND payload->>'pollId' = $1",
    [poll.body.id],
  );
  for (const route of ROUTES['poll.opened']) await fanout.handle(route.data(opened?.payload as never, opened?.id ?? '') as never);
  assert.deepEqual(await sendPushes(tripId), []);

  // Harcama push üretmez (PRD §11 "—"); uygulama içinde görünür.
  const exp = await call('POST', `/v1/trips/${tripId}/expenses`, p.org, {
    payerMemberId: p.orgId, amountKurus: 30000, description: 'Market', category: 'groceries', spentOn: localDay(0), splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }],
  }, { 'idempotency-key': key() });
  assert.equal(exp.status, 201, JSON.stringify(exp.body));
  await deliver(tripId);
  assert.ok((await listed(p.deniz)).some((x) => x.type === 'expense_added'));
  assert.deepEqual(await sendPushes(tripId), []);

  // Gönderimden önce okunan bildirim gitmez.
  pushes.length = 0;
  const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  await deliver(tripId);
  const [planNote] = (await listed(p.deniz)).filter((x) => x.type === 'poll_opened' && x.subjectId === plan.body.id);
  assert.equal((await call('POST', '/v1/notifications/read', p.deniz, { ids: [planNote?.id] })).status, 204);
  assert.deepEqual(await sendPushes(tripId), ['skipped', 'skipped']);
  assert.deepEqual(pushes, []);

  // Sağlayıcı "cihaz kayıtlı değil" derse cihaz iptal edilir; sonraki bildirimde ona iş yazılmaz.
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, p.org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const join = async (name: string) => {
    const g = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, { jar: new Map() }, { displayName: name, privacyNoticeVersion: notice }, { 'idempotency-key': key() });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    await deliver(tripId);
  };
  unregistered.add(orgPhone);
  await join('Ece');
  assert.deepEqual(await sendPushes(tripId), ['revoked']);
  const revoked = async () =>
    (await asOwner<{ revoked: boolean }>('SELECT revoked_at IS NOT NULL AS revoked FROM notifications.device_token WHERE token = $1', [orgPhone]))[0]?.revoked;
  assert.equal(await revoked(), true);
  await join('Selin');
  assert.ok((await listed(p.org)).some((x) => x.type === 'member_joined' && x.body.startsWith('Selin')));
  assert.deepEqual(await sendPushes(tripId), [], 'iptal edilen cihaza iş yok');

  // Yeniden kayıt iptali kaldırır; iş kuyruktayken cihaz başka hesaba geçerse gönderilmez.
  unregistered.delete(orgPhone);
  assert.equal((await device(p.org, { platform: 'ios', pushToken: orgPhone, appVersion: '1.0.1' })).status, 201);
  assert.equal(await revoked(), false);
  await join('Ada');
  assert.equal((await device(p.outsider, { platform: 'ios', pushToken: orgPhone, appVersion: '1.0.1' })).status, 201);
  pushes.length = 0;
  assert.deepEqual(await sendPushes(tripId), ['skipped']);
  assert.deepEqual(pushes, []);

  // Panelin listesi (0087, G-07): bildirim ve cihaz başına tek satır; el değiştiren cihazın satırı eski hesapla birlikte gider.
  const recorded = await asOwner<{ status: string; platform: string }>(
    `SELECT p.status, d.platform FROM notifications.push_delivery p JOIN notifications.notification n ON n.id = p.notification_id JOIN notifications.device_token d ON d.id = p.device_id
      WHERE n.trip_id = $1 AND n.subject_id = ANY($2) ORDER BY p.id`, [tripId, [poll.body.id, plan.body.id]]);
  assert.deepEqual(recorded.map((r) => r.status), ['sent', 'sent', 'skipped', 'skipped']);
  assert.deepEqual(recorded.map((r) => r.platform).slice(0, 2).sort(), ['android', 'ios']);
});

test('D2-02 (BUS-05, AZ-01): dağıtımdan sonra, teslimden önce çıkarılan üyeye e-posta ve push gitmez; kalan üye bir kez alır; özet yalnız etkin planları taşır', async () => {
  const p = await party('scope');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized IN ($1, $2)', [
    `note.scope-org.${run}@example.test`,
    `note.scope-deniz.${run}@example.test`,
  ]);
  await asOwner('UPDATE trips.trip_member SET guest_email_normalized = $2, guest_email_verified_at = now() WHERE id = $1', [p.guestId, `ada.${run}@example.test`]);
  await deliver(tripId);
  await sendPushes(tripId);
  const phone = pushToken('scope-phone');
  assert.equal((await device(p.deniz, { platform: 'ios', pushToken: phone, appVersion: '1.0.0' })).status, 201);

  // Deniz'in harcaması bildirimi (özet türü) çıkarılmadan önce yazılır; anlık oylama bildirimi e-posta ve push kuyruğuna girer.
  const exp = await call('POST', `/v1/trips/${tripId}/expenses`, p.org, {
    payerMemberId: p.orgId, amountKurus: 20000, description: 'Odun', category: 'groceries', spentOn: localDay(0), splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }],
  }, { 'idempotency-key': key() });
  assert.equal(exp.status, 201, JSON.stringify(exp.body));
  const poll = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(30), endDate: localDay(31) }] });
  assert.equal(poll.status, 201, JSON.stringify(poll.body));
  await deliver(tripId);
  const queued = await asOwner<{ id: string; to_address: string }>(
    "SELECT id, to_address FROM notifications.email_outbox WHERE template_code = 'trip_notice' AND payload->>'tripId' = $1 AND status = 'pending' ORDER BY to_address",
    [tripId],
  );
  assert.deepEqual(queued.map((q) => q.to_address), [`ada.${run}@example.test`, `note.scope-deniz.${run}@example.test`]);

  // Deniz kuyrukta beklerken çıkarılır.
  const [dv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.denizId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${p.denizId}?version=${dv?.version ?? 0}`, p.org)).status, 204);

  // E-posta: çıkarılan üyeye taşıyıcı çağrılmaz (expired, scope_lost); kalan misafire bir kez gider, tekrar teslim ikinci kez göndermez.
  sentMail.length = 0;
  const ctx = { jobId: 't', attemptsMade: 0, isFinalAttempt: false, signal: new AbortController().signal, deadline: Date.now() + 3_600_000 };
  for (const q of queued) await emailSend.handle({ emailOutboxId: q.id }, ctx);
  for (const q of queued) await emailSend.handle({ emailOutboxId: q.id }, ctx);
  assert.deepEqual(sentMail.map((m) => m.to), [`ada.${run}@example.test`]);
  const states = await asOwner<{ to_address: string; status: string; last_error_code: string | null }>(
    'SELECT to_address, status, last_error_code FROM notifications.email_outbox WHERE id = ANY($1::uuid[]) ORDER BY to_address',
    [queued.map((q) => q.id)],
  );
  assert.deepEqual(states.map((r) => [r.status, r.last_error_code]), [['sent', null], ['expired', 'scope_lost']]);

  // Push: kuyruktaki iş çıkarılan üyenin cihazına gönderilmez.
  pushes.length = 0;
  assert.deepEqual(await sendPushes(tripId), ['skipped']);
  assert.deepEqual(pushes, []);

  // Günlük özet: çıkarılmadan önce yazılan harcama bildirimi çıkarılan üyenin özetine girmez.
  await digest.handle();
  const digests = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM notifications.email_outbox WHERE template_code = 'daily_digest' AND to_address = $1 AND payload::text LIKE '%' || $2 || '%'",
    [`note.scope-deniz.${run}@example.test`, tripId],
  );
  assert.equal(digests[0]?.n, '0');
});

test('D3-02 (BUS-05, AZ-01): silinen plandaki üyeye kuyruktaki e-posta ve push gitmez; kapsamsız plan iletisini worker da göndermez', async () => {
  const p = await party('gone');
  const tripId = p.trip.id;
  await asOwner('UPDATE identity.app_user SET email_verified_at = now() WHERE email_normalized = $1', [`note.gone-deniz.${run}@example.test`]);
  await deliver(tripId);
  await sendPushes(tripId);
  const phone = pushToken('gone-phone');
  assert.equal((await device(p.deniz, { platform: 'ios', pushToken: phone, appVersion: '1.0.0' })).status, 201);
  const poll = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, p.org, { type: 'date', options: [{ startDate: localDay(30), endDate: localDay(31) }] });
  assert.equal(poll.status, 201, JSON.stringify(poll.body));
  await deliver(tripId);
  const [queued] = await asOwner<{ id: string }>(
    "SELECT id FROM notifications.email_outbox WHERE template_code = 'trip_notice' AND payload->>'tripId' = $1 AND to_address = $2 AND status = 'pending'",
    [tripId, `note.gone-deniz.${run}@example.test`],
  );
  assert.ok(queued, 'Deniz için plan iletisi kuyrukta olmalı');

  // Plan kuyrukta beklerken silinir: üyelik satırı yerinde dursa da teslim edilmez (e-posta ve push).
  await asOwner('UPDATE trips.trip SET deleted_at = now() WHERE id = $1', [tripId]);
  sentMail.length = 0;
  pushes.length = 0;
  const ctx = { jobId: 't', attemptsMade: 0, isFinalAttempt: false, signal: new AbortController().signal, deadline: Date.now() + 3_600_000 };
  await emailSend.handle({ emailOutboxId: queued.id }, ctx);
  assert.deepEqual(sentMail, []);
  const [st] = await asOwner<{ status: string; last_error_code: string | null }>('SELECT status, last_error_code FROM notifications.email_outbox WHERE id = $1', [queued.id]);
  assert.deepEqual([st?.status, st?.last_error_code], ['expired', 'scope_lost']);
  const pushed = await sendPushes(tripId);
  assert.ok(pushed.length > 0 && pushed.every((r) => r === 'skipped'), JSON.stringify(pushed));
  assert.deepEqual(pushes, []);

  // Savunma derinliği: 0051'in CHECK'i kapsamsız plan iletisini engeller; kısıt yokken bile worker göndermez.
  const legacy = uuidv7();
  await asOwner('ALTER TABLE notifications.email_outbox DROP CONSTRAINT email_outbox_plan_scope_ck');
  try {
    await asOwner(
      `INSERT INTO notifications.email_outbox (id, category, to_address, to_address_hmac, template_code, template_version, payload)
       VALUES ($1, 'transactional', $2, decode(repeat('cd', 32), 'hex'), 'trip_notice', '1', $3)`,
      [legacy, `ada.${run}@example.test`, JSON.stringify({ kind: 'poll_opened', tripTitle: 'Eski plan', body: 'Oylama açıldı.', tripId })],
    );
    await emailSend.handle({ emailOutboxId: legacy }, ctx);
    assert.deepEqual(sentMail, []);
    const [ls] = await asOwner<{ status: string; last_error_code: string | null }>('SELECT status, last_error_code FROM notifications.email_outbox WHERE id = $1', [legacy]);
    assert.deepEqual([ls?.status, ls?.last_error_code], ['expired', 'scope_missing']);
  } finally {
    await asOwner(`ALTER TABLE notifications.email_outbox ADD CONSTRAINT email_outbox_plan_scope_ck CHECK (
      template_code NOT IN ('trip_notice', 'daily_digest') OR scope_trip_ids IS NOT NULL OR status IN ('sent', 'suppressed', 'expired'))`);
  }
});

test('plan silme (GRP-14 deleteTrip; AZ-01, BUS-02, NFR-10): yalnız organizatör ve güncel sürümle; plan herkese kapanır, davet çalışmaz; kayıtlı üyeye plana bağlı olmayan bildirim, silene ve misafire yok; temizlik planı siler, bildirim kalır', async () => {
  const p = await party('del');
  const tripId = p.trip.id;
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, p.org, { maxUses: 5 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  await deliver(tripId);
  const current = await call<Trip>('GET', `/v1/trips/${tripId}`, p.org);
  assert.equal(current.status, 200);
  const v = current.body.version;
  const del = (c: Client, query: string) => call<ProblemBody>('DELETE', `/v1/trips/${tripId}${query}`, c);

  // Karar sırası (43-api §5): üye değil 404, rol 403, sürüm 409; sürümsüz istek 422.
  assert.equal((await del(p.outsider, `?version=${v}`)).status, 404);
  const member = await del(p.deniz, `?version=${v}`);
  assert.equal(member.status, 403, JSON.stringify(member.body));
  assert.equal((await del(p.guest, `?version=${v}`)).status, 403);
  const missing = await del(p.org, '');
  assert.equal(missing.status, 422);
  assert.equal(missing.body.errors?.[0]?.pointer, '#/query/version');
  const stale = await del(p.org, `?version=${v + 7}`);
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, 'version-conflict');
  const [alive] = await asOwner<{ deleted_at: Date | null }>('SELECT deleted_at FROM trips.trip WHERE id = $1', [tripId]);
  assert.equal(alive?.deleted_at, null, 'reddedilen istekler planı silmez');

  const ok = await del(p.org, `?version=${v}`);
  assert.equal(ok.status, 204, JSON.stringify(ok.body));

  // Plan herkese kapanır (misafir oturumu planla birlikte geçersiz: 401); tekrar silme 404; davet çalışmaz.
  for (const c of [p.org, p.deniz]) assert.equal((await call('GET', `/v1/trips/${tripId}`, c)).status, 404);
  assert.equal((await call('GET', `/v1/trips/${tripId}`, p.guest)).status, 401);
  const list = await call<{ items: { id: string }[] }>('GET', '/v1/trips', p.deniz);
  assert.equal(list.body.items.some((t) => t.id === tripId), false);
  assert.equal((await del(p.org, `?version=${v + 1}`)).status, 404);
  assert.equal((await call('GET', `/v1/invites/${inv.body.token}`, null)).status, 404);
  const late = await call('POST', `/v1/invites/${inv.body.token}/join`, p.outsider, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.notEqual(late.status, 201);
  const [audit] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'trips.trip.delete' AND object_id = $1 AND outcome = 'success'",
    [tripId],
  );
  assert.equal(audit?.n, 1);

  // Bildirim: kayıtlı üye (Deniz) bir kez, plana bağlı değil; silen organizatöre ve misafire yok. Tekrar yok.
  await deliver(tripId);
  await deliver(tripId);
  const gone = (await listed(p.deniz)).filter((n) => n.type === 'trip_deleted');
  assert.equal(gone.length, 1);
  assert.equal(gone[0]?.tripId, null);
  assert.match(gone[0]?.title ?? '', /İğneada kampı/);
  assert.equal((await listed(p.org)).some((n) => n.type === 'trip_deleted'), false);
  const [guestNotes] = await asOwner<{ n: number }>(
    "SELECT count(*)::int AS n FROM notifications.notification WHERE type = 'trip_deleted' AND recipient_member_id = $1",
    [p.guestId],
  );
  assert.equal(guestNotes?.n, 0);

  // Temizlik (`trip-purge`): plan ve misafir verisi gider, plana bağlı olmayan bildirim kalır.
  await asOwner('SELECT trips.purge_due_trips(100)');
  const [rows] = await asOwner<{ trips: number; members: number; guestSessions: number }>(
    `SELECT (SELECT count(*)::int FROM trips.trip WHERE id = $1) AS trips,
            (SELECT count(*)::int FROM trips.trip_member WHERE trip_id = $1) AS members,
            (SELECT count(*)::int FROM identity.session WHERE guest_trip_id = $1) AS "guestSessions"`,
    [tripId],
  );
  assert.deepEqual(rows, { trips: 0, members: 0, guestSessions: 0 });
  assert.equal((await listed(p.deniz)).filter((n) => n.type === 'trip_deleted').length, 1);
});

test('plan silme, temizlik dağıtımdan önce (Codex 4 D4-05; BUS-05): alıcılar silme anında saklanır; kayıtlı etkin üyeye tek bildirim, silene, misafire ve çıkarılan üyeye yok', async () => {
  const p = await party('purgefirst');
  const tripId = p.trip.id;
  // Ayla katılır, sonra organizatör onu çıkarır: silme anında etkin üye değildir.
  const ayla = await newUser('purgefirst-ayla', 'Ayla');
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, p.org, { maxUses: 2 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const a = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, ayla, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const [mv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [a.body.memberId]);
  assert.equal((await call('DELETE', `/v1/trips/${tripId}/members/${a.body.memberId}?version=${mv?.version ?? 0}`, p.org)).status, 204);
  await deliver(tripId);

  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const ok = await call<ProblemBody>('DELETE', `/v1/trips/${tripId}?version=${v}`, p.org);
  assert.equal(ok.status, 204, JSON.stringify(ok.body));
  const [saved] = await asOwner<{ members: string[] }>(
    'SELECT array_agg(member_id::text ORDER BY member_id) AS members FROM trips.deleted_trip_recipient WHERE trip_id = $1',
    [tripId],
  );
  assert.deepEqual(saved?.members, [p.orgId, p.denizId].sort(), 'yalnız kayıtlı etkin üyeler, plan adıyla');

  // Temizlik dağıtımdan önce çalışır: plan ve üyelikler gider, alıcı kaydı kalır.
  await asOwner('SELECT trips.purge_due_trips(100)');
  const [rows] = await asOwner<{ trips: number; members: number; recipients: number }>(
    `SELECT (SELECT count(*)::int FROM trips.trip WHERE id = $1) AS trips,
            (SELECT count(*)::int FROM trips.trip_member WHERE trip_id = $1) AS members,
            (SELECT count(*)::int FROM trips.deleted_trip_recipient WHERE trip_id = $1) AS recipients`,
    [tripId],
  );
  assert.deepEqual(rows, { trips: 0, members: 0, recipients: 2 });

  // Dağıtım: Deniz bir kez, plan adıyla ve plana bağlı olmadan; silene, misafire ve çıkarılan üyeye yok; kayıt tüketilir.
  await deliver(tripId);
  await deliver(tripId);
  const gone = (await listed(p.deniz)).filter((n) => n.type === 'trip_deleted');
  assert.equal(gone.length, 1);
  assert.equal(gone[0]?.tripId, null);
  assert.match(gone[0]?.title ?? '', /İğneada kampı/);
  assert.equal((await listed(p.org)).some((n) => n.type === 'trip_deleted'), false);
  assert.equal((await listed(ayla)).some((n) => n.type === 'trip_deleted'), false);
  const [left] = await asOwner<{ guest: number; recipients: number }>(
    `SELECT (SELECT count(*)::int FROM notifications.notification WHERE type = 'trip_deleted' AND recipient_member_id = $2) AS guest,
            (SELECT count(*)::int FROM trips.deleted_trip_recipient WHERE trip_id = $1) AS recipients`,
    [tripId, p.guestId],
  );
  assert.deepEqual(left, { guest: 0, recipients: 0 });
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
  fanout = new NotifyFanoutHandler(worker.db, registry, mailer, new PushDispatcher(fakePush, new Outbox()));
  pushSend = new PushSendHandler(worker.db, registry, fakePush, testMonitor());
  emailSend = new EmailSendHandler(
    worker.db,
    { appPublicOrigin: 'https://ornek.app', retryBaseMs: 1 } as unknown as WorkerConfig,
    { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string },
    recordingMail,
    registry,
    testMonitor(),
  );
  digest = new NotificationDigestHandler(worker.db, registry, mailer);
  reminder = new PollReminderHandler(worker.db, new Outbox(), registry);
  bookingReminder = new BookingReminderHandler(worker.db, new Outbox(), registry);
  lifecycle = new TripLifecycleHandler(worker.db, new Outbox(), registry);
  weatherAlert = new TripWeatherAlertHandler(worker.db, new Outbox(), registry);
  natureAlert = new TripNatureAlertHandler(worker.db, new Outbox(), registry);
});

after(async () => {
  await app.close();
  await worker.db.destroy();
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`;
  await asOwner(`DELETE FROM notifications.notification WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner('DELETE FROM notifications.device_token WHERE user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [`note.%.${run}@example.test`]);
  await asOwner('DELETE FROM notifications.email_outbox WHERE to_address LIKE $1', [`%${run}%`]);
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`note.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`note.%.${run}@example.test`]);
});
