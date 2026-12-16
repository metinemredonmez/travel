// Defter CSV dışa aktarımı uçtan uca (LED-05 AC1; 43-openapi createLedgerExport, downloadLedgerExport; DAT-02, FIL-04,
// AZ-01, AZ-03, LOG-01, INP-03). Gerçek PostgreSQL + Valkey; dışarıya istek yok.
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
type Link = Schemas['LedgerExportLink'];
interface ProblemBody {
  code: string;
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
    [`lexp.${label}.${run}@example.test`, displayName],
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



const requestLink = (c: Client | null, tripId: string) => call<Link & ProblemBody>('POST', `/v1/trips/${tripId}/ledger-exports`, c, {});

/** Bağlantıyı kimliksiz indirir (çerez yok). */
async function download(url: string): Promise<{ status: number; headers: Headers; text: string }> {
  const u = new URL(url);
  const res = await fetch(`${base}${u.pathname}`);
  return { status: res.status, headers: res.headers, text: await res.text() };
}

async function link(c: Client, tripId: string): Promise<Link> {
  const r = await requestLink(c, tripId);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/LedgerExportLink', r.body), []);
  assert.match(new URL(r.body.downloadUrl).pathname, /^\/v1\/ledger-exports\/[A-Za-z0-9_-]{43}$/);
  const minutes = (Date.parse(r.body.expiresAt) - Date.now()) / 60_000;
  assert.ok(minutes > 14 && minutes <= 15.1, `${minutes}`);
  return r.body;
}

const rows = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n').slice(0, -1).map((l) => l.split(';'));

async function withLedger(tag: string): Promise<Party> {
  const p = await party(tag);
  const exp = (payer: string, amount: number, description: string, spentOn: string) =>
    call('POST', `/v1/trips/${p.trip.id}/expenses`, p.org, {
      payerMemberId: payer, amountKurus: amount, description, category: 'food', spentOn, splitType: 'equal',
      shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
    }, { 'idempotency-key': key() });
  assert.equal((await exp(p.orgId, 900, 'Kahvaltı', '2027-05-15')).status, 201);
  assert.equal((await exp(p.denizId, 300, '=HYPERLINK("http://ornek.test") IBAN TR33 0006 1005 1978 6457 8413 26', '2027-05-16')).status, 201);
  const t = await call<Schemas['Transfer']>('POST', `/v1/trips/${p.trip.id}/transfers`, p.guest, { toMemberId: p.orgId, amountKurus: 400, note: 'IBAN TR33 0006 1005 1978 6457 8413 26' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201);
  assert.equal((await call('POST', `/v1/trips/${p.trip.id}/transfers/${t.body.id}/confirm`, p.org, { version: 1 }, { 'idempotency-key': key() })).status, 200);
  return p;
}

test('dışa aktarma (AC1): yalnız organizatörler bağlantı ister; kimliksiz indirme; harcama, onaylı transfer, toplam net borç durumuyla aynı; IBAN ve not yok; tek kullanım', async () => {
  const p = await withLedger('flow');
  const tripId = p.trip.id;
  // Yalnız organizatör ve ortak organizatör: üye ve misafir 403, plan dışı 404, kimliksiz 401.
  assert.equal((await requestLink(p.deniz, tripId)).status, 403);
  assert.equal((await requestLink(p.guest, tripId)).status, 403);
  assert.equal((await requestLink(p.outsider, tripId)).status, 404);
  assert.equal((await requestLink(null, tripId)).status, 401);

  const l = await link(p.org, tripId);
  const file = await download(l.downloadUrl);
  assert.equal(file.status, 200, file.text.slice(0, 200));
  assert.equal(file.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.match(file.headers.get('content-disposition') ?? '', /^attachment; filename="defter-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.equal(file.headers.get('referrer-policy'), 'no-referrer');
  const lines = rows(file.text);
  assert.deepEqual(lines[0]?.slice(0, 7), ['Tarih', 'Tür', 'Açıklama', 'Kategori', 'Tutar (TL)', 'Ödeyen / Gönderen', 'Alan']);
  // Tarih sırası: transfer bugün onaylandı, harcamalar ileri tarihli.
  assert.deepEqual(lines.map((r) => r[1]), ['Tür', 'Transfer', 'Harcama', 'Harcama', '']);
  // Toplam net satırı borç durumuyla aynı (üye adı sütunlarına göre).
  const s = await call<Schemas['Settlement']>('GET', `/v1/trips/${tripId}/settlement`, p.org);
  const names = lines[0]?.slice(7) ?? [];
  const totals = lines.at(-1)?.slice(7) ?? [];
  const expected = names.map((name) => {
    const b = s.body.balances.find((x) => x.displayName === name);
    const v = b?.netKurus ?? 0;
    return `${v < 0 ? '-' : ''}${Math.floor(Math.abs(v) / 100)},${String(Math.abs(v) % 100).padStart(2, '0')}`;
  });
  assert.deepEqual(totals, expected);
  assert.equal(lines.at(-1)?.[0], 'Toplam (net)');
  // IBAN, transfer notu ve formül yok.
  assert.ok(!file.text.includes('0006 1005') && !file.text.includes('0006100519'), 'IBAN yok');
  assert.ok(!file.text.includes(';=') && file.text.includes(`"'=HYPERLINK`), 'formül etkisiz');
  // Tek kullanım: ikinci indirme 404; bilinmeyen ve biçimsiz bağlantı aynı 404.
  const again = await download(l.downloadUrl);
  assert.deepEqual([again.status, again.headers.get('cache-control')], [404, 'no-store']);
  assert.equal((await download(`${base}/v1/ledger-exports/${'A'.repeat(43)}`)).status, 404);
  assert.equal((await download(`${base}/v1/ledger-exports/kisa`)).status, 404);
  // Güvenlik olayları: istek ve indirme kayıtlı; olayda token yok.
  let events: { event_type: string; decision: string }[] = [];
  for (let i = 0; i < 40; i++) {
    events = await asOwner<{ event_type: string; decision: string }>(
      "SELECT event_type, decision FROM platform.security_event WHERE event_type LIKE 'ledger.export.%' AND details->>'tripId' = $1",
      [tripId],
    );
    if (events.length >= 2) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.deepEqual(events.map((e) => `${e.event_type} ${e.decision}`).sort(), ['ledger.export.created allow', 'ledger.export.downloaded allow']);
});

test('geçerlilik: 15 dakika; isteyen organizatörlükten düşerse dosya yok; iptal edilen planda da istenir; plan başına 10 geçerli bağlantı', async () => {
  const p = await withLedger('rules');
  const tripId = p.trip.id;
  // Süresi geçen bağlantı 404.
  const old = await link(p.org, tripId);
  await asOwner('ALTER TABLE ledger.ledger_export DISABLE TRIGGER ledger_export_guard');
  try {
    await asOwner(
      "UPDATE ledger.ledger_export SET created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' WHERE trip_id = $1",
      [tripId],
    );
  } finally {
    await asOwner('ALTER TABLE ledger.ledger_export ENABLE TRIGGER ledger_export_guard');
  }
  assert.equal((await download(old.downloadUrl)).status, 404);

  // Ortak organizatör bağlantı ister, sonra rolü düşer: indirme 404.
  const [dm] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.denizId]);
  assert.equal((await call('PATCH', `/v1/trips/${tripId}/members/${p.denizId}`, p.org, { role: 'co_organizer', version: dm?.version })).status, 200);
  const coLink = await link(p.deniz, tripId);
  const [dm2] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.denizId]);
  assert.equal((await call('PATCH', `/v1/trips/${tripId}/members/${p.denizId}`, p.org, { role: 'member', version: dm2?.version })).status, 200);
  assert.equal((await download(coLink.downloadUrl)).status, 404);

  // İptal edilen planda da istenir ve indirilir.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  assert.equal((await call('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version: v })).status, 200);
  assert.equal((await download((await link(p.org, tripId)).downloadUrl)).status, 200);

  // Plan başına en çok 10 geçerli bağlantı.
  for (let i = 0; i < 10; i++) await link(p.org, tripId);
  const over = await requestLink(p.org, tripId);
  assert.deepEqual([over.status, over.body.code, over.body.limit], [409, 'resource-limit-reached', 'ledger_exports']);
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
});

after(async () => {
  await app.close();
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`;
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`lexp.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`lexp.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`lexp.%.${run}@example.test`]);
});
