// "Gönderdim / Aldım / Almadım" uçtan uca (LED-03 AC1–AC3; 43-openapi createTransfer, confirmTransfer, disputeTransfer,
// cancelTransfer, remarkTransferSent; borç durumuna etkisi getSettlement; AZ-01, AZ-04, BUS-01, BUS-02, WEB-01, RES-01).
// Gerçek PostgreSQL + Valkey; dışarıya istek yok.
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
type Transfer = Schemas['Transfer'];
type Settlement = Schemas['Settlement'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Transfer;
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
    [`xfer.${label}.${run}@example.test`, displayName],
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
const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);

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



type Reply = Transfer & ProblemBody;
const mark = (client: Client | null, tripId: string, body: unknown, k: string = key()) =>
  call<Reply>('POST', `/v1/trips/${tripId}/transfers`, client, body, { 'idempotency-key': k });
const act = (client: Client | null, tripId: string, id: string, action: string, body: unknown, k: string = key()) =>
  call<Reply>('POST', `/v1/trips/${tripId}/transfers/${id}/${action}`, client, body, { 'idempotency-key': k });

function ok(r: Res<Reply>, status = 200): Transfer {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/Transfer', r.body), []);
  return r.body;
}

async function settled(client: Client, tripId: string): Promise<Settlement> {
  const r = await call<Settlement>('GET', `/v1/trips/${tripId}/settlement`, client);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/Settlement', r.body), []);
  assert.equal(r.body.balances.reduce((n, b) => n + b.netKurus, 0), 0, 'Σ net = 0');
  return r.body;
}

const netOf = (s: Settlement, memberId: string) => s.balances.find((b) => b.memberId === memberId);
const events = async (tripId: string, type: string) =>
  asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM platform.outbox WHERE event_type = $1 AND payload->>'tripId' = $2 ORDER BY id",
    [type, tripId],
  );

/** Organizatör 900 kuruşu üçe böler: Deniz ve misafir organizatöre 300'er borçlu. */
async function withDebt(tag: string): Promise<Party> {
  const p = await party(tag);
  const e = await call('POST', `/v1/trips/${p.trip.id}/expenses`, p.org, {
    payerMemberId: p.orgId, amountKurus: 900, description: 'Odun', category: 'other', spentOn: '2027-05-15', splitType: 'equal',
    shares: [{ memberId: p.orgId }, { memberId: p.denizId }, { memberId: p.guestId }],
  }, { 'idempotency-key': key() });
  assert.equal(e.status, 201, JSON.stringify(e.body));
  return p;
}

test('akış (AC1–AC3): "Gönderdim" borçlu açar; yalnız alacaklının onayıyla borç durumundan düşer; itiraz, yeniden işaretleme, geri alma; son durumlar', async () => {
  const p = await withDebt('flow');
  const tripId = p.trip.id;

  // "Gönderdim": gönderen isteyendir; tekrar aynı yanıt; açık transfer borç durumunu ve öneriyi değiştirmez.
  const k = key();
  const sent = ok(await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 300, note: ' IBAN\'a gönderdim ' }, k), 201);
  assert.deepEqual([sent.fromMemberId, sent.toMemberId, sent.amountKurus, sent.status, sent.note, sent.version], [p.denizId, p.orgId, 300, 'marked_sent', "IBAN'a gönderdim", 1]);
  const again = await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 300, note: ' IBAN\'a gönderdim ' }, k);
  assert.deepEqual([again.status, again.headers.get('idempotent-replayed'), again.body.id], [201, 'true', sent.id]);
  let s = await settled(p.guest, tripId);
  assert.equal(netOf(s, p.denizId)?.netKurus, -300);
  assert.deepEqual(s.transfers.map((x) => [x.id, x.status]), [[sent.id, 'marked_sent']]);
  assert.equal(s.suggestedTransfers.length, 2);

  // Onay yalnız alacaklı: borçlu ve üçüncü kişi 403; eski sürüm 409 ve güncel transfer; doğru sürümle onay.
  assert.equal((await act(p.deniz, tripId, sent.id, 'confirm', { version: 1 })).status, 403);
  assert.equal((await act(p.guest, tripId, sent.id, 'confirm', { version: 1 })).status, 403);
  const stale = await act(p.org, tripId, sent.id, 'confirm', { version: 9 });
  assert.deepEqual([stale.status, stale.body.code, stale.body.currentVersion, stale.body.current?.status], [409, 'version-conflict', 1, 'marked_sent']);
  const confirmed = ok(await act(p.org, tripId, sent.id, 'confirm', { version: 1 }));
  assert.deepEqual([confirmed.status, confirmed.version, confirmed.note], ['confirmed', 2, "IBAN'a gönderdim"]);
  s = await settled(p.deniz, tripId);
  assert.deepEqual([netOf(s, p.denizId)?.netKurus, netOf(s, p.denizId)?.sentKurus, netOf(s, p.orgId)?.receivedKurus, netOf(s, p.orgId)?.netKurus], [0, 300, 300, 300]);
  assert.deepEqual(s.suggestedTransfers.map((x) => [x.fromMemberId, x.toMemberId, x.amountKurus]), [[p.guestId, p.orgId, 300]]);
  // Onaylı son durumdur: yeniden onay, itiraz ve geri alma 409 `invalid-state`.
  for (const [who, action] of [[p.org, 'confirm'], [p.org, 'dispute'], [p.deniz, 'cancel']] as const) {
    const r = await act(who, tripId, sent.id, action, { version: 2 });
    assert.deepEqual([r.status, r.body.code], [409, 'invalid-state'], action);
  }

  // Misafir "Gönderdim"; alacaklı "Almadım" (notla); misafir yeniden işaretler; alacaklı yine itiraz eder; misafir geri alır.
  const g = ok(await mark(p.guest, tripId, { toMemberId: p.orgId, amountKurus: 300 }), 201);
  const disputed = ok(await act(p.org, tripId, g.id, 'dispute', { version: 1, note: 'Hesabıma gelmedi' }));
  assert.deepEqual([disputed.status, disputed.note], ['disputed', 'Hesabıma gelmedi']);
  assert.deepEqual([(await act(p.org, tripId, g.id, 'confirm', { version: 2 })).status, (await act(p.org, tripId, g.id, 'mark-sent', { version: 2 })).status], [409, 403]);
  const remarked = ok(await act(p.guest, tripId, g.id, 'mark-sent', { version: 2 }));
  assert.deepEqual([remarked.status, remarked.note, remarked.version], ['marked_sent', 'Hesabıma gelmedi', 3]);
  ok(await act(p.org, tripId, g.id, 'dispute', { version: 3 }));
  assert.equal((await act(p.org, tripId, g.id, 'cancel', { version: 4 })).status, 403);
  const withdrawn = ok(await act(p.guest, tripId, g.id, 'cancel', { version: 4, note: 'Yanlış hesaba gitti' }));
  assert.equal(withdrawn.status, 'cancelled');
  assert.equal((await act(p.guest, tripId, g.id, 'mark-sent', { version: 5 })).status, 409);
  s = await settled(p.org, tripId);
  assert.deepEqual(s.transfers.map((x) => x.id), [sent.id], 'iptal edilen listede yok');
  assert.equal(netOf(s, p.guestId)?.netKurus, -300);

  // Olaylar yalnız kimlik (ve iptal nedeni) taşır.
  assert.deepEqual(
    await Promise.all(['transfer.marked_sent', 'transfer.confirmed', 'transfer.disputed', 'transfer.cancelled'].map(async (t) => (await events(tripId, t)).length)),
    [3, 1, 2, 1],
  );
  assert.deepEqual((await events(tripId, 'transfer.cancelled'))[0]?.payload.cancelReason, 'debtor_withdrew');
});

test('doğrulama ve erişim: kendine ya da plan dışına transfer 422; tutar, not ve alanlar; anahtarsız 400; plan dışı 404, kimliksiz 401; iptal edilen plan 409', async () => {
  const p = await withDebt('checks');
  const tripId = p.trip.id;
  const other = await party('checks-other');
  for (const [label, b, expected] of [
    ['kendine', { toMemberId: p.denizId, amountKurus: 100 }, ['/toMemberId invariant']],
    ['plan dışı alıcı', { toMemberId: other.orgId, amountKurus: 100 }, ['/toMemberId reference_not_found']],
    ['çok satırlı not', { toMemberId: p.orgId, amountKurus: 100, note: 'bir\niki' }, ['/note format']],
  ] as const) {
    const r = await mark(p.deniz, tripId, b);
    assert.deepEqual([r.status, errorsOf(r.body)], [422, expected], label);
  }
  for (const [label, b] of [
    ['sıfır', { toMemberId: p.orgId, amountKurus: 0 }],
    ['sınır üstü', { toMemberId: p.orgId, amountKurus: 100000001 }],
    ['gönderen alanı', { toMemberId: p.orgId, amountKurus: 100, fromMemberId: p.guestId }],
    ['201 karakter not', { toMemberId: p.orgId, amountKurus: 100, note: 'a'.repeat(201) }],
  ] as const) {
    assert.equal((await mark(p.deniz, tripId, b)).status, 422, label);
  }
  const missing = await call<ProblemBody>('POST', `/v1/trips/${tripId}/transfers`, p.deniz, { toMemberId: p.orgId, amountKurus: 100 });
  assert.deepEqual([missing.status, missing.body.code], [400, 'idempotency-key-missing']);
  assert.equal((await mark(p.outsider, tripId, { toMemberId: p.orgId, amountKurus: 100 })).status, 404);
  assert.equal((await mark(null, tripId, { toMemberId: p.orgId, amountKurus: 100 })).status, 401);

  // Başka planın transferi ve olmayan transfer aynı 404; eylem gövdesinde sürüm zorunlu.
  const x = ok(await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 100 }), 201);
  const elsewhere = ok(await mark(other.deniz, other.trip.id, { toMemberId: other.orgId, amountKurus: 100 }), 201);
  assert.equal((await act(p.org, tripId, elsewhere.id, 'confirm', { version: 1 })).status, 404);
  assert.equal((await act(p.org, tripId, uuidv7(), 'confirm', { version: 1 })).status, 404);
  assert.equal((await act(p.outsider, tripId, x.id, 'confirm', { version: 1 })).status, 404);
  assert.equal((await act(p.org, tripId, x.id, 'confirm', {})).status, 422);

  // İptal edilen planda yeni işaret ve geçiş 409; borç durumu okunur.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  assert.equal((await call('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version: v })).status, 200);
  assert.deepEqual([(await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 100 })).status, (await act(p.org, tripId, x.id, 'confirm', { version: 1 })).status], [409, 409]);
  await settled(p.org, tripId);
});

test('sınırlar (RES-01): yeniden işaretleme en çok 20; plan başına 500 iptal edilmemiş transfer', async () => {
  const p = await withDebt('limits');
  const tripId = p.trip.id;
  let t = ok(await mark(p.guest, tripId, { toMemberId: p.orgId, amountKurus: 300 }), 201);
  for (let i = 1; i < 20; i++) {
    t = ok(await act(p.org, tripId, t.id, 'dispute', { version: t.version }));
    t = ok(await act(p.guest, tripId, t.id, 'mark-sent', { version: t.version }));
  }
  t = ok(await act(p.org, tripId, t.id, 'dispute', { version: t.version }));
  const over = await act(p.guest, tripId, t.id, 'mark-sent', { version: t.version });
  assert.deepEqual([over.status, over.body.code, over.body.limit], [409, 'resource-limit-reached', 'transfer_marks']);

  await asOwner(
    `INSERT INTO ledger.transfer (trip_id, from_member_id, to_member_id, amount_kurus, created_by_member_id)
     SELECT $1, $2, $3, 1, $2 FROM generate_series(1, 499)`,
    [tripId, p.denizId, p.orgId],
  );
  const full = await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 1 });
  assert.deepEqual([full.status, full.body.code, full.body.limit], [409, 'resource-limit-reached', 'transfers']);
});

/** Transferin son hâli ve ona ait durum olayları (yan etki: tek onay, tek olay). */
async function transferState(id: string): Promise<{ status: string; version: number; confirmedBy: string | null; events: string[] }> {
  const [row] = await asOwner<{ status: string; version: number; confirmed_by_member_id: string | null }>(
    'SELECT status, version, confirmed_by_member_id FROM ledger.transfer WHERE id = $1',
    [id],
  );
  const ev = await asOwner<{ event_type: string }>(
    "SELECT event_type FROM platform.outbox WHERE event_type IN ('transfer.confirmed', 'transfer.disputed', 'transfer.cancelled') AND payload->>'transferId' = $1 ORDER BY id",
    [id],
  );
  if (!row) throw new Error('transfer yok');
  return { status: row.status, version: row.version, confirmedBy: row.confirmed_by_member_id, events: ev.map((e) => e.event_type) };
}

test('BUS-02 eşzamanlı onay: aynı transfere aynı anda beş "Aldım" (ayrı anahtarlar) tek onay, tek olay, borç durumu bir kez düşer', async () => {
  const p = await withDebt('race-confirm');
  const tripId = p.trip.id;
  const sent = ok(await mark(p.deniz, tripId, { toMemberId: p.orgId, amountKurus: 300 }), 201);
  const replies = await Promise.all(Array.from({ length: 5 }, () => act(p.org, tripId, sent.id, 'confirm', { version: 1 })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409, 409, 409], JSON.stringify(replies.map((r) => r.body.code)));
  for (const r of replies.filter((x) => x.status === 409)) assert.ok(['invalid-state', 'version-conflict'].includes(r.body.code), r.body.code);
  const winner = replies.find((r) => r.status === 200);
  assert.equal(winner?.body.version, 2);
  assert.deepEqual(await transferState(sent.id), { status: 'confirmed', version: 2, confirmedBy: p.orgId, events: ['transfer.confirmed'] });
  const s = await settled(p.guest, tripId);
  assert.deepEqual([netOf(s, p.denizId)?.netKurus, netOf(s, p.denizId)?.sentKurus, netOf(s, p.orgId)?.receivedKurus], [0, 300, 300]);
});

test('BUS-02 eşzamanlı çelişen işlemler: "Aldım" ile "Almadım", "Aldım" ile geri alma aynı anda; biri kazanır, son durum ve olay kazananınki', async () => {
  const p = await withDebt('race-mixed');
  const tripId = p.trip.id;
  const cases = [
    { first: [p.org, 'confirm'], second: [p.org, 'dispute'], from: p.deniz },
    { first: [p.org, 'confirm'], second: [p.deniz, 'cancel'], from: p.deniz },
    { first: [p.org, 'confirm'], second: [p.guest, 'cancel'], from: p.guest },
  ] as const;
  const outcome = { confirmed: 'transfer.confirmed', disputed: 'transfer.disputed', cancelled: 'transfer.cancelled' } as const;
  for (const c of cases) {
    const sent = ok(await mark(c.from, tripId, { toMemberId: p.orgId, amountKurus: 100 }), 201);
    const [a, b] = await Promise.all([
      act(c.first[0], tripId, sent.id, c.first[1], { version: 1 }),
      act(c.second[0], tripId, sent.id, c.second[1], { version: 1 }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], `${c.first[1]}/${c.second[1]}: ${a.body.code} ${b.body.code}`);
    const won = (a.status === 200 ? a : b).body;
    const state = await transferState(sent.id);
    assert.deepEqual([state.status, state.version], [won.status, 2]);
    assert.deepEqual(state.events, [outcome[won.status as keyof typeof outcome]], 'tek durum olayı');
    assert.equal(state.confirmedBy, won.status === 'confirmed' ? p.orgId : null);
  }
  // Borç durumu yalnız onaylananları sayar: Σ net = 0 ve her borçlunun gönderdiği onaylı tutarların toplamı.
  const s = await settled(p.org, tripId);
  const [sum] = await asOwner<{ deniz: string; guest: string }>(
    `SELECT COALESCE(SUM(amount_kurus) FILTER (WHERE from_member_id = $2), 0)::text AS deniz,
            COALESCE(SUM(amount_kurus) FILTER (WHERE from_member_id = $3), 0)::text AS guest
       FROM ledger.transfer WHERE trip_id = $1 AND status = 'confirmed' AND voided_at IS NULL`,
    [tripId, p.denizId, p.guestId],
  );
  assert.deepEqual([netOf(s, p.denizId)?.sentKurus, netOf(s, p.guestId)?.sentKurus], [Number(sum?.deniz), Number(sum?.guest)]);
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
  await asOwner(`DELETE FROM ledger.transfer WHERE trip_id IN (${trips})`, [`xfer.%.${run}@example.test`]);
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`xfer.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`xfer.%.${run}@example.test`]);
});
