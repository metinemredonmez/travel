// Tarih oylaması uçtan uca (GRP-06 AC1–AC5; PRD §6.2; 43-openapi createPoll, listPolls, updatePoll, addPollOption,
// putMyVotes; AZ-01, AZ-04, API-02, BUS-01, BUS-02, INP-01, WEB-03).
// Gerçek PostgreSQL + Valkey; dışarıya istek yok. Son tarih süpürmesi app_worker rolüyle aynı veritabanında koşar.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { PollCloseHandler } from '../src/modules/trips/poll-close.handler.js';
import { dateLabel } from '../src/modules/trips/poll-rules.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import { Outbox } from '../src/platform/outbox.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Poll = Schemas['Poll'];
type Option = Schemas['PollOption'];
type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
interface ProblemBody {
  code: string;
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
    [`polls.${label}.${run}@example.test`, displayName],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  return { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id)]]) };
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
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const key = (): string => `k-${uuidv7()}`;
const errorsOf = (b: unknown) => ((b as ProblemBody).errors ?? []).map((e) => `${e.pointer} ${e.code}`);
const codeOf = (b: unknown) => (b as ProblemBody).code;

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}
const range = (start: number, end: number) => ({ startDate: localDay(start), endDate: localDay(end) });
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/** Plan (planlama durumunda), organizatör, bir kayıtlı üye ve bir misafir. */
async function party(tag: string): Promise<{ trip: Trip; org: Client; deniz: Client; denizId: string; guest: Client; guestId: string; orgId: string }> {
  const org = await newUser(`${tag}-org`, 'Ece');
  const deniz = await newUser(`${tag}-deniz`, 'Deniz');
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
  return { trip: t.body, org, deniz, denizId: d.body.memberId, guest, guestId: g.body.memberId, orgId: o?.id ?? '' };
}

const create = (client: Client | null, tripId: string, body: unknown, extra: Record<string, string> = {}, opts: { csrf?: boolean } = {}) =>
  call<Poll & ProblemBody>('POST', `/v1/trips/${tripId}/polls`, client, body, extra, opts);
const list = (client: Client | null, tripId: string) => call<{ items: Poll[] } & ProblemBody>('GET', `/v1/trips/${tripId}/polls`, client);
const patch = (client: Client | null, tripId: string, pollId: string, body: unknown) =>
  call<Poll & ProblemBody>('PATCH', `/v1/trips/${tripId}/polls/${pollId}`, client, body);
const addOption = (client: Client | null, tripId: string, pollId: string, body: unknown, extra: Record<string, string> = {}) =>
  call<Option & ProblemBody>('POST', `/v1/trips/${tripId}/polls/${pollId}/options`, client, body, extra);
const vote = (client: Client | null, tripId: string, pollId: string, body: unknown, opts: { csrf?: boolean } = {}) =>
  call<Poll & ProblemBody>('PUT', `/v1/trips/${tripId}/polls/${pollId}/votes/me`, client, body, {}, opts);

function pollValid(p: Poll): void {
  assert.deepEqual(validate('#/components/schemas/Poll', p), [], JSON.stringify(p).slice(0, 2000));
}

async function datePoll(org: Client, tripId: string, body: Record<string, unknown> = {}): Promise<Poll> {
  const r = await create(org, tripId, { type: 'date', options: [range(5, 6), range(12, 13), range(19, 20)], ...body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

const summary = (p: Poll) => p.results.map((r) => [r.optionId, r.rank, r.yes, r.maybe, r.no]);

test('açma, oy ve sıralama (AC1–AC3): üç seviye, tek oy, değiştirme ve geri çekme; az "Uygun değil" önde, eşitlikte erken tarih', async () => {
  const { trip, org, deniz, denizId, guest, guestId, orgId } = await party('flow');
  const idem = key();
  const body = { type: 'date', closesAt: inHours(48), options: [range(19, 20), range(5, 6), range(12, 13)] };
  const r = await create(org, trip.id, body, { 'idempotency-key': idem });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  pollValid(r.body);
  const poll = r.body;
  assert.deepEqual([poll.type, poll.status, poll.anonymous, poll.version], ['date', 'open', false, 1]);
  assert.deepEqual(
    poll.options.map((o) => [o.startDate, o.label, o.addedByMemberId]),
    [range(5, 6), range(12, 13), range(19, 20)].map((x) => [x.startDate, dateLabel(x.startDate, x.endDate), orgId]),
    'seçenekler tarih sırasında, Türkçe etiketli',
  );
  const [o1, o2, o3] = poll.options.map((o) => o.id) as [string, string, string];
  // Oy yokken bütün seçenekler eşit: aynı sıra, tarih sırasıyla.
  assert.deepEqual(summary(poll), [[o1, 1, 0, 0, 0], [o2, 1, 0, 0, 0], [o3, 1, 0, 0, 0]]);
  // Aynı anahtar aynı yanıtı döner; ikinci açık tarih oylaması yok.
  const replay = await create(org, trip.id, body, { 'idempotency-key': idem });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.id], [201, 'true', poll.id]);
  const second = await create(org, trip.id, { type: 'date', options: [range(26, 27)] });
  assert.deepEqual([second.status, codeOf(second.body)], [409, 'invalid-state']);

  // AC2: Uygun / Olabilir / Uygun değil; misafir de oy verir.
  assert.equal((await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'yes' }, { optionId: o2, value: 'no' }] })).status, 200);
  assert.equal(
    (await vote(guest, trip.id, poll.id, { votes: [{ optionId: o1, value: 'maybe' }, { optionId: o2, value: 'yes' }, { optionId: o3, value: 'yes' }] })).status,
    200,
  );
  const mine = await vote(org, trip.id, poll.id, { votes: [{ optionId: o3, value: 'no' }] });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.headers.get('cache-control'), 'private, no-store');
  pollValid(mine.body);
  // AC3: o1 hiç "Uygun değil" almadı → 1. o2 ile o3 eşit (1 Uygun, 1 Uygun değil) → ikisi de 2; erken tarih önde.
  assert.deepEqual(summary(mine.body), [[o1, 1, 1, 1, 0], [o2, 2, 1, 0, 1], [o3, 2, 1, 0, 1]]);
  assert.equal(mine.body.version, 1, 'oy sürümü artırmaz');
  // AC5: anonim değilken üyeler isimli oyları görür; kendi oyları ayrıca.
  const seen = await list(deniz, trip.id);
  assert.equal(seen.status, 200);
  const listed = seen.body.items[0] as Poll;
  pollValid(listed);
  assert.equal(listed.ballots?.length, 6);
  assert.deepEqual(new Set(listed.ballots?.map((b) => b.memberId)), new Set([denizId, guestId, orgId]));
  assert.deepEqual(
    listed.myBallots.map((b) => [b.optionId, b.value, b.rank]),
    [[o1, 'yes', null], [o2, 'no', null]].sort((x, y) => ((x[0] ?? '') < (y[0] ?? '') ? -1 : 1)),
  );

  // Değiştirme tam yerine koymadır; geri çekme boş dizi.
  const changed = await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'no' }] });
  assert.deepEqual(changed.body.myBallots.map((b) => [b.optionId, b.value]), [[o1, 'no']]);
  // o2 "Uygun değil" almadı → 1; o1 ile o3 birer "Uygun değil", o3'te bir "Uygun" fazla → o3 2, o1 3.
  assert.deepEqual(summary(changed.body), [[o2, 1, 1, 0, 0], [o3, 2, 1, 0, 1], [o1, 3, 0, 1, 1]]);
  const withdrawn = await vote(guest, trip.id, poll.id, { votes: [] });
  assert.deepEqual(withdrawn.body.myBallots, []);
  assert.deepEqual(summary(withdrawn.body), [[o2, 1, 0, 0, 0], [o1, 2, 0, 0, 1], [o3, 2, 0, 0, 1]]);
  const [{ n } = { n: 0 }] = await asOwner<{ n: number }>('SELECT count(*)::int AS n FROM trips.vote WHERE poll_id = $1', [poll.id]);
  assert.equal(n, 2);

  // Girdi: aynı seçeneğe iki oy, bilinmeyen seçenek, plan biçimi, şema dışı değer.
  const cases: [unknown, number, string[]][] = [
    [{ votes: [{ optionId: o1, value: 'yes' }, { optionId: o1, value: 'no' }] }, 422, ['/votes/1/optionId invariant']],
    [{ votes: [{ optionId: uuidv7(), value: 'yes' }] }, 422, ['/votes/0/optionId reference_not_found']],
    [{ rankings: [{ optionId: o1, rank: 1 }] }, 422, ['/votes required']],
  ];
  for (const [b, status, want] of cases) {
    const bad = await vote(deniz, trip.id, poll.id, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [status, want], JSON.stringify(b));
  }
  assert.equal((await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'perhaps' }] })).status, 422);
  // Kaldırılan seçeneğe oy verilmez; sonuçta da görünmez.
  await asOwner('UPDATE trips.poll_option SET removed_at = now() WHERE id = $1', [o3]);
  const gone = await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o3, value: 'yes' }] });
  assert.deepEqual(errorsOf(gone.body), ['/votes/0/optionId reference_not_found']);
  const after3 = (await list(org, trip.id)).body.items[0] as Poll;
  assert.deepEqual(after3.options.map((o) => o.id), [o1, o2]);
  assert.ok(!after3.ballots?.some((b) => b.optionId === o3));
});

test('anonim oylama (AC5): yalnız toplamlar ve kendi oyu; eşleşme hiçbir yanıtta yok; plan ayarı yeni oylamayı anonim açar', async () => {
  const { trip, org, deniz, denizId, guest, guestId } = await party('anon');
  const poll = await datePoll(org, trip.id, { anonymous: true });
  assert.equal(poll.anonymous, true);
  assert.equal(poll.ballots, null);
  const [o1, o2] = poll.options.map((o) => o.id) as [string, string];
  await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'yes' }, { optionId: o2, value: 'no' }] });
  const g = await vote(guest, trip.id, poll.id, { votes: [{ optionId: o1, value: 'maybe' }] });
  pollValid(g.body);
  assert.equal(g.body.ballots, null);
  assert.deepEqual(g.body.myBallots.map((b) => [b.memberId, b.optionId, b.value]), [[guestId, o1, 'maybe']]);
  for (const who of [org, deniz, guest]) {
    const r = await list(who, trip.id);
    const p = r.body.items[0] as Poll;
    pollValid(p);
    assert.equal(p.ballots, null);
    assert.deepEqual(p.results.find((x) => x.optionId === o1), { optionId: o1, rank: 1, yes: 1, maybe: 1, no: 0 });
    // Organizatör dahil kimse başkasının üye–seçenek eşleşmesini almaz (API-02).
    const raw = JSON.stringify(r.body);
    if (who !== deniz) assert.ok(!raw.includes(denizId), 'Deniz\'in kimliği yanıtta olmamalı');
    if (who !== guest) assert.ok(!raw.includes(guestId), 'misafirin kimliği yanıtta olmamalı');
  }
  // Anonimlik geri alınamaz: plan ayarı açılınca sonraki oylama da anonim açılır.
  assert.equal((await patch(org, trip.id, poll.id, { status: 'closed', version: poll.version })).status, 200);
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  const set = await call<Trip>('PATCH', `/v1/trips/${trip.id}`, org, { settings: { anonymousVotes: true }, version: t.body.version });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const next = await datePoll(org, trip.id, { anonymous: false });
  assert.deepEqual([next.anonymous, next.ballots], [true, null]);
});

test('seçenek ekleme (AC1, §6.2): organizatör her zaman, üye ve misafir ayar açıksa; tarih kuralları, tekrar yok, en çok 10', async () => {
  const { trip, org, deniz, denizId, guest } = await party('opts');
  const poll = await datePoll(org, trip.id);
  const denied = await addOption(deniz, trip.id, poll.id, range(26, 27));
  assert.deepEqual([denied.status, codeOf(denied.body)], [403, 'forbidden']);
  assert.equal((await addOption(guest, trip.id, poll.id, range(26, 27))).status, 403);
  const t = await call<Trip>('GET', `/v1/trips/${trip.id}`, org);
  assert.equal((await call('PATCH', `/v1/trips/${trip.id}`, org, { settings: { membersCanAddOptions: true }, version: t.body.version })).status, 200);

  const idem = key();
  const added = await addOption(deniz, trip.id, poll.id, range(26, 27), { 'idempotency-key': idem });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/PollOption', added.body), []);
  assert.deepEqual([added.body.startDate, added.body.endDate, added.body.addedByMemberId, added.body.infoChanged], [localDay(26), localDay(27), denizId, false]);
  const replay = await addOption(deniz, trip.id, poll.id, range(26, 27), { 'idempotency-key': idem });
  assert.deepEqual([replay.status, replay.headers.get('idempotent-replayed'), replay.body.id], [201, 'true', added.body.id]);
  // Seçenek eklemek sürümü artırır: eski sürümle kapatma çakışır.
  const stale = await patch(org, trip.id, poll.id, { status: 'closed', version: poll.version });
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);

  const cases: [unknown, string[]][] = [
    [range(26, 27), [' invariant']],
    [range(-1, 1), ['/startDate min']],
    [range(9, 8), ['/endDate invariant']],
    [range(3, 40), ['/endDate max']],
    [range(400, 401), ['/startDate max']],
    [{ placeId: uuidv7() }, [' unsupported_combination']],
  ];
  for (const [b, want] of cases) {
    const bad = await addOption(guest, trip.id, poll.id, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, want], JSON.stringify(b));
  }
  // 4 seçenek var; 6 tane daha eklenir, 11. reddedilir.
  for (let i = 0; i < 6; i++) assert.equal((await addOption(org, trip.id, poll.id, range(30 + i, 31 + i))).status, 201);
  const full = await addOption(org, trip.id, poll.id, range(50, 51));
  assert.deepEqual([full.status, codeOf(full.body)], [409, 'resource-limit-reached']);
  assert.equal(((await list(org, trip.id)).body.items[0] as Poll).options.length, 10);
});

test('kapatma ve son tarih (AC4): organizatör sürümle kapatır; son tarih geçince oy alınmaz; worker sistem olarak kapatır ve olay yazar', async () => {
  const { trip, org, deniz, guest } = await party('close');
  const poll = await datePoll(org, trip.id, { closesAt: inHours(24) });
  const [o1] = poll.options.map((o) => o.id) as [string];
  // Son tarih değişikliği: geçmiş ve 90 günden uzak olmaz; kaldırmak serbest.
  for (const [closesAt, want] of [
    [inHours(-1), '/closesAt min'],
    [inHours(24 * 91), '/closesAt max'],
  ] as const) {
    const bad = await patch(org, trip.id, poll.id, { closesAt, version: poll.version });
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, [want]]);
  }
  const moved = await patch(org, trip.id, poll.id, { closesAt: null, version: poll.version });
  assert.deepEqual([moved.status, moved.body.closesAt, moved.body.version], [200, null, poll.version + 1]);
  assert.equal((await patch(deniz, trip.id, poll.id, { status: 'closed', version: moved.body.version })).status, 403);
  const closed = await patch(org, trip.id, poll.id, { status: 'closed', version: moved.body.version });
  assert.equal(closed.status, 200, JSON.stringify(closed.body));
  pollValid(closed.body);
  assert.deepEqual([closed.body.status, closed.body.version], ['closed', moved.body.version + 1]);
  const [memberClose] = await asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM platform.outbox WHERE event_type = 'poll.closed' AND aggregate_id = $1",
    [poll.id],
  );
  assert.deepEqual(memberClose?.payload, { tripId: trip.id, pollId: poll.id, closedBy: 'member' });
  for (const r of [
    await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'yes' }] }),
    await addOption(org, trip.id, poll.id, range(26, 27)),
    await patch(org, trip.id, poll.id, { status: 'closed', version: closed.body.version }),
  ]) {
    assert.deepEqual([r.status, codeOf(r.body)], [409, 'invalid-state']);
  }

  // Son tarihi geçen açık oylama worker'dan önce de kapalı görünür ve oy almaz.
  const due = await datePoll(org, trip.id, { closesAt: inHours(1) });
  const [d1] = due.options.map((o) => o.id) as [string];
  assert.equal((await vote(guest, trip.id, due.id, { votes: [{ optionId: d1, value: 'yes' }] })).status, 200);
  await asOwner("UPDATE trips.poll SET closes_at = now() - interval '1 second' WHERE id = $1", [due.id]);
  const late = await vote(guest, trip.id, due.id, { votes: [] });
  assert.deepEqual([late.status, codeOf(late.body)], [409, 'invalid-state']);
  const shown = (await list(org, trip.id)).body.items.find((p) => p.id === due.id);
  assert.equal(shown?.status, 'closed');
  assert.deepEqual(shown?.results[0], { optionId: d1, rank: 1, yes: 1, maybe: 0, no: 0 }, 'son oylar korunur');

  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  try {
    const handler = new PollCloseHandler(db, new Outbox(), { register: () => undefined } as unknown as JobRegistry);
    assert.ok((await handler.run()) >= 1);
    assert.equal(await handler.run(), 0, 'kapanan oylama yeniden seçilmez');
  } finally {
    await pool.end();
  }
  const [row] = await asOwner<{ status: string; closed_by: string; version: number }>('SELECT status, closed_by, version FROM trips.poll WHERE id = $1', [due.id]);
  assert.deepEqual(row, { status: 'closed', closed_by: 'system', version: due.version + 1 });
  const events = await asOwner<{ payload: Record<string, unknown> }>(
    "SELECT payload FROM platform.outbox WHERE event_type = 'poll.closed' AND aggregate_id = $1",
    [due.id],
  );
  assert.deepEqual(events.map((e) => e.payload), [{ tripId: trip.id, pollId: due.id, closedBy: 'system' }]);
  // Kapanınca yeni tarih oylaması açılabilir.
  assert.equal((await create(org, trip.id, { type: 'date', options: [range(40, 41)] })).status, 201);
});

test('yetki ve durum (§6.2, BUS-01): plan dışı 404, misafir açamaz, CSRF 403, taslakta oy yok, seçenek türü oylamanınkine uyar', async () => {
  const { trip, org, guest } = await party('gate');
  const outsider = await newUser('gate-out', 'Ada');
  const poll = await datePoll(org, trip.id);
  const [o1] = poll.options.map((o) => o.id) as [string];
  for (const r of [
    await list(outsider, trip.id),
    await create(outsider, trip.id, { type: 'date', options: [range(5, 6)] }),
    await vote(outsider, trip.id, poll.id, { votes: [] }),
    await patch(outsider, trip.id, poll.id, { status: 'closed', version: 1 }),
    await addOption(outsider, trip.id, poll.id, range(26, 27)),
  ]) {
    assert.equal(r.status, 404);
  }
  const other = await party('gate-other');
  const foreign = await datePoll(other.org, other.trip.id);
  for (const pollId of [foreign.id, 'not-a-uuid', uuidv7()]) {
    assert.equal((await vote(guest, trip.id, pollId, { votes: [] })).status, 404, pollId);
  }
  assert.equal((await list(null, trip.id)).status, 401);
  assert.equal((await create(guest, trip.id, { type: 'date', options: [range(26, 27)] })).status, 403);
  const csrf = await vote(guest, trip.id, poll.id, { votes: [{ optionId: o1, value: 'yes' }] }, { csrf: false });
  assert.equal(csrf.status, 403);
  // Gövde: seçeneksiz ve tekrarlı tarih oylaması açılmaz; seçenek türü oylamanınkine uymalı (plan: GRP-07).
  const cases: [unknown, string[]][] = [
    [{ type: 'plan', options: [{ placeId: uuidv7() }] }, ['/options/0/placeId reference_not_found']],
    [{ type: 'plan', options: [range(5, 6)] }, ['/options/0 unsupported_combination']],
    [{ type: 'date', options: [] }, ['/options min']],
    [{ type: 'date', options: [range(5, 6), range(5, 6)] }, ['/options/1 invariant']],
    [{ type: 'date', options: [{ placeId: uuidv7() }] }, ['/options/0 unsupported_combination']],
    [{ type: 'date', closesAt: '2027-01-01', options: [range(5, 6)] }, ['/closesAt format']],
  ];
  const draftOwner = await newUser('gate-draft', 'Ece');
  const draft = await call<Trip>('POST', '/v1/trips', draftOwner, { title: 'Taslak plan' }, { 'idempotency-key': key() });
  for (const [b, want] of cases) {
    const bad = await create(draftOwner, draft.body.id, b);
    assert.deepEqual([bad.status, errorsOf(bad.body)], [422, want], JSON.stringify(b));
  }
  // Taslakta oylama açılır ama oy verilmez (oy yalnız `planning`).
  const early = await datePoll(draftOwner, draft.body.id);
  const blocked = await vote(draftOwner, draft.body.id, early.id, { votes: [{ optionId: early.options[0]?.id, value: 'yes' }] });
  assert.deepEqual([blocked.status, codeOf(blocked.body)], [409, 'invalid-state']);
  // İptal edilen planda oylama açılmaz, oy verilmez.
  await asOwner("UPDATE trips.trip SET status = 'cancelled' WHERE id = $1", [other.trip.id]);
  assert.equal((await vote(other.guest, other.trip.id, foreign.id, { votes: [] })).status, 409);
  assert.equal((await create(other.org, other.trip.id, { type: 'date', options: [range(5, 6)] })).status, 409);
});

test('üyelik bitince oy (41 §10): ayrılan üyenin oyu sayımdan düşer', async () => {
  const { trip, org, deniz, denizId } = await party('leave');
  const poll = await datePoll(org, trip.id);
  const [o1] = poll.options.map((o) => o.id) as [string];
  await vote(deniz, trip.id, poll.id, { votes: [{ optionId: o1, value: 'no' }] });
  const [m] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [denizId]);
  const left = await call('DELETE', `/v1/trips/${trip.id}/members/${denizId}?version=${m?.version}`, deniz);
  assert.equal(left.status, 204, JSON.stringify(left.body));
  const p = (await list(org, trip.id)).body.items[0] as Poll;
  assert.deepEqual(p.results.find((r) => r.optionId === o1), { optionId: o1, rank: 1, yes: 0, maybe: 0, no: 0 });
  assert.deepEqual(p.ballots, []);
});

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      vote: [{ limit: 1000, windowSeconds: 60 }],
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
    [`polls.%.${run}@example.test`],
  );
});
