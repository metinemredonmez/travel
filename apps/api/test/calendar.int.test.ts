// Takvime ekle uçtan uca (GRP-13 AC1; 43-openapi getTripCalendar; AZ-01, API-02, INP-03). Gerçek PostgreSQL + Valkey,
// sentetik katalog; dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { icsText } from '../src/modules/trips/calendar.js';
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
type Poll = Schemas['Poll'];
interface ProblemBody {
  code: string;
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
    [`calendar.${label}.${run}@example.test`, displayName],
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

function headersFor(method: string, client: Client | null, extra: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && csrf !== undefined) headers[CSRF_HEADER] = csrf;
  }
  return headers;
}

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers = headersFor(method, client, body === undefined ? extra : { 'content-type': 'application/json', ...extra });
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

/** Takvim dosyası: gövde metin olarak. */
async function ics(client: Client | null, tripId: string, query = ''): Promise<Res<string>> {
  const res = await fetch(`${base}/v1/trips/${tripId}/calendar.ics${query}`, { headers: headersFor('GET', client, {}) });
  return { status: res.status, body: await res.text(), headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;
const codeOf = (body: string): string => (JSON.parse(body) as ProblemBody).code;
const unfold = (doc: string): string[] => doc.replace(/\r\n /g, '').split('\r\n').slice(0, -1);
const prop = (doc: string, name: string): string | undefined =>
  unfold(doc)
    .find((l) => l.startsWith(`${name}:`) || l.startsWith(`${name};`))
    ?.replace(/^[^:]*:/, '');
const compact = (isoDate: string): string => isoDate.replace(/-/g, '');

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

function dayAfter(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function ok(r: Res<string>, label: string): string {
  assert.equal(r.status, 200, `${label}: ${r.body.slice(0, 300)}`);
  assert.equal(r.headers.get('content-type'), 'text/calendar; charset=utf-8', label);
  assert.equal(r.headers.get('content-disposition'), 'attachment; filename="plan.ics"', label);
  assert.equal(r.headers.get('cache-control'), 'private, no-store', label);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff', label);
  assert.ok(r.body.startsWith('BEGIN:VCALENDAR\r\n') && r.body.endsWith('END:VCALENDAR\r\n'), label);
  return r.body;
}

const getTrip = async (client: Client, tripId: string): Promise<Trip> => {
  const r = await call<Trip>('GET', `/v1/trips/${tripId}`, client);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};

async function lock(org: Client, tripId: string, start: string, end: string): Promise<Schemas['DecisionResult']> {
  const date = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, org, { type: 'date', options: [{ startDate: start, endDate: end }] });
  assert.equal(date.status, 201, JSON.stringify(date.body));
  const plan = await call<Poll>('POST', `/v1/trips/${tripId}/polls`, org, { type: 'plan', options: [{ placeId: S.placeBungalow }] });
  assert.equal(plan.status, 201, JSON.stringify(plan.body));
  const r = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${tripId}/decision`, org, {
    dateOptionId: date.body.options[0]?.id,
    planOptionId: plan.body.options[0]?.id,
    tripVersion: (await getTrip(org, tripId)).version,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

test('takvim dosyası (AC1): kararın tarihleri, konumda tesis ve ilçe, üye adı yok; misafir dahil her üye aynı dosyayı alır', async () => {
  const org = await newUser('org', 'Ece Kaya');
  const deniz = await newUser('deniz', 'Deniz Aydın');
  const outsider = await newUser('out', 'Can Demir');
  const title = 'İğneada; kamp, "Mayıs" \\ buluşması';
  const t = await call<Trip>('POST', '/v1/trips', org, { title }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const tripId = t.body.id;
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const guest: Client = { jar: new Map() };
  const g = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, guest, { displayName: 'Mert Yıldız', privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(g.status, 201, JSON.stringify(g.body));
  const d = await call<Join>('POST', `/v1/invites/${inv.body.token}/join`, deniz, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(d.status, 201, JSON.stringify(d.body));

  // Karar yokken: durum kapısı 409 (x-trip-states: decided, completed).
  const early = await ics(org, tripId);
  assert.deepEqual([early.status, codeOf(early.body)], [409, 'invalid-state']);

  const [start, end] = [localDay(12), localDay(14)];
  await lock(org, tripId, start, end);
  const history = await call<{ items: Schemas['TripDecision'][] }>('GET', `/v1/trips/${tripId}/decisions`, deniz);
  const plan = history.body.items[0]?.plan;
  assert.ok(plan?.districtName, 'sentetik tesisin ilçesi var');

  const doc = ok(await ics(org, tripId), 'organizatör');
  const lines = unfold(doc);
  assert.ok(lines.includes(`DTSTART;VALUE=DATE:${compact(start)}`), doc);
  assert.ok(lines.includes(`DTEND;VALUE=DATE:${dayAfter(end)}`), 'bitiş son günden sonraki gün (DTEND dahil değil)');
  assert.equal(prop(doc, 'SUMMARY'), icsText(title));
  assert.equal(prop(doc, 'SUMMARY'), 'İğneada\\; kamp\\, "Mayıs" \\\\ buluşması');
  assert.equal(prop(doc, 'LOCATION'), icsText(`${plan.placeName}, ${plan.districtName}`));
  assert.equal(prop(doc, 'UID'), `trip-${tripId}@travel`);
  assert.equal(prop(doc, 'SEQUENCE'), '0');

  // API-02: üye adı, e-posta ve üye kimliği dosyada yok.
  for (const secret of ['Ece', 'Kaya', 'Deniz', 'Aydın', 'Mert', 'Yıldız', '@example.test', g.body.memberId, d.body.memberId]) {
    assert.ok(!doc.includes(secret), `dosyada ${secret} var`);
  }
  // Kayıtlı üye ve misafir aynı baytları alır (dosya kişiye göre değişmez; tekrar isteği de aynı).
  assert.equal(ok(await ics(deniz, tripId), 'üye'), doc);
  assert.equal(ok(await ics(guest, tripId), 'misafir'), doc);
  assert.equal(ok(await ics(org, tripId), 'tekrar'), doc);

  // AZ-01: plana üye olmayan ve biçimsiz kimlik aynı 404; kimliksiz 401; misafir başka planın dosyasını alamaz.
  const other = await call<Trip>('POST', '/v1/trips', outsider, { title: 'Başka plan' }, { 'idempotency-key': key() });
  assert.equal(other.status, 201);
  for (const [label, client, id] of [
    ['plana üye olmayan', outsider, tripId],
    ['olmayan plan', org, uuidv7()],
    ['biçimsiz kimlik', org, 'x'],
    ['misafir, başka plan', guest, other.body.id],
  ] as const) {
    const r = await ics(client, id);
    assert.deepEqual([r.status, codeOf(r.body)], [404, 'not-found'], label);
    assert.ok(!r.body.includes('VCALENDAR'), label);
  }
  const anon = await ics(null, tripId);
  assert.equal(anon.status, 401);
  // Kapalı sorgu listesi (INP-01).
  assert.equal((await ics(org, tripId, '?download=1')).status, 422);

  // Plandan çıkarılan üye dosyayı alamaz (404).
  const [mv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [d.body.memberId]);
  const removed = await call('DELETE', `/v1/trips/${tripId}/members/${d.body.memberId}?version=${mv?.version ?? 0}`, org);
  assert.equal(removed.status, 204, JSON.stringify(removed.body));
  assert.equal((await ics(deniz, tripId)).status, 404);
});

test('yeniden açılan ve yeniden kilitlenen karar: açıkken 409; yeni kararda aynı UID, SEQUENCE artar, tarihler güncellenir', async () => {
  const org = await newUser('relock-org', 'Ece');
  const t = await call<Trip>('POST', '/v1/trips', org, { title: 'Sapanca hafta sonu' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const tripId = t.body.id;
  // İlk davet planı `draft`tan `planning`e geçirir (oylama açılabilir).
  const inv = await call('POST', `/v1/trips/${tripId}/invites`, org, { maxUses: 2 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const first = await lock(org, tripId, localDay(10), localDay(11));
  const before = ok(await ics(org, tripId), 'ilk karar');

  const reopened = await call<Trip>('POST', `/v1/trips/${tripId}/status`, org, { to: 'planning', reason: 'Tarih değişti.', version: first.trip.version });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  const closed = await ics(org, tripId);
  assert.deepEqual([closed.status, codeOf(closed.body)], [409, 'invalid-state']);

  const [start, end] = [localDay(20), localDay(22)];
  await lock(org, tripId, start, end);
  const after = ok(await ics(org, tripId), 'ikinci karar');
  assert.equal(prop(after, 'UID'), prop(before, 'UID'));
  assert.equal(prop(after, 'SEQUENCE'), '1');
  assert.ok(unfold(after).includes(`DTSTART;VALUE=DATE:${compact(start)}`));
  assert.ok(unfold(after).includes(`DTEND;VALUE=DATE:${dayAfter(end)}`));
  // DTSTAMP saniye çözünürlüklü; iki karar aynı saniyede olabilir. Güncellemeyi SEQUENCE belirler.
  assert.ok((prop(after, 'DTSTAMP') ?? '') >= (prop(before, 'DTSTAMP') ?? '~'));

  // İptal edilen plan: 409 (dosya yalnız decided ve completed durumunda).
  const cancel = await call<Trip>('POST', `/v1/trips/${tripId}/status`, org, { to: 'cancelled', version: (await getTrip(org, tripId)).version });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  assert.equal((await ics(org, tripId)).status, 409);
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
    [`calendar.%.${run}@example.test`],
  );
});
