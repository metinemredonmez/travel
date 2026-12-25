// Masraf defteri uçtan uca: harcama ekleme, listeleme, düzenleme, silme (LED-01 AC1–AC7; 43-openapi listExpenses,
// createExpense, updateExpense, deleteExpense; AZ-01, AZ-04, BUS-02, INP-01, RES-01, WEB-01). Gerçek PostgreSQL +
// Valkey; dışarıya istek yok.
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
type Expense = Schemas['Expense'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
  current?: Expense;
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
    [`ledger.${label}.${run}@example.test`, displayName],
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
const codeOf = (b: unknown) => (b as ProblemBody).code;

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


type Page = { items: Expense[]; page: Schemas['PageInfo'] } & ProblemBody;
const list = (client: Client | null, tripId: string, query = '') => call<Page>('GET', `/v1/trips/${tripId}/expenses${query}`, client);
const create = (client: Client, tripId: string, body: unknown, extra: Record<string, string> = { 'idempotency-key': key() }) =>
  call<Expense & ProblemBody>('POST', `/v1/trips/${tripId}/expenses`, client, body, extra);
const edit = (client: Client, tripId: string, id: string, body: unknown) =>
  call<Expense & ProblemBody>('PATCH', `/v1/trips/${tripId}/expenses/${id}`, client, body);
const drop = (client: Client, tripId: string, id: string, version: number) =>
  call<ProblemBody>('DELETE', `/v1/trips/${tripId}/expenses/${id}?version=${version}`, client);

function valid(e: Expense): Expense {
  assert.deepEqual(validate('#/components/schemas/Expense', e), [], JSON.stringify(e));
  return e;
}

function created(r: Res<Expense & ProblemBody>): Expense {
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return valid(r.body);
}

function edited(r: Res<Expense & ProblemBody>): Expense {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return valid(r.body);
}

async function listed(client: Client, tripId: string, query = ''): Promise<Page> {
  const r = await list(client, tripId, query);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  for (const e of r.body.items) valid(e);
  return r.body;
}

/** Eşit bölüşümün beklenen payları: kalan kuruş üye kimliği artan sırasıyla (AC3). */
function equalShares(amount: number, members: string[]): [string, number][] {
  const sorted = [...members].sort();
  const base = Math.floor(amount / sorted.length);
  let rest = amount - base * sorted.length;
  return sorted.map((m) => {
    const extra = rest > 0 ? 1 : 0;
    rest -= extra;
    return [m, base + extra];
  });
}

const pairs = (e: Expense) => e.shares.map((s) => [s.memberId, s.amountKurus]);
const body = (payer: string, members: string[], over: Record<string, unknown> = {}) => ({
  payerMemberId: payer,
  amountKurus: 1000,
  description: 'Market alışverişi',
  category: 'groceries',
  spentOn: '2027-05-15',
  splitType: 'equal',
  shares: members.map((memberId) => ({ memberId })),
  ...over,
});
const events = async (tripId: string, type: string) =>
  asOwner<{ aggregate_id: string; payload: Record<string, unknown> }>(
    "SELECT aggregate_id, payload FROM platform.outbox WHERE event_type = $1 AND payload->>'tripId' = $2 ORDER BY id",
    [type, tripId],
  );

test('ekleme (AC1–AC4, AC7): eşit, paylı ve tutar bazlı; kuruş kalanı üye sırasıyla; tekrar aynı yanıt; doğrulama; olası mükerrer', async () => {
  const p = await party('add');
  const tripId = p.trip.id;
  const all = [p.orgId, p.denizId, p.guestId];

  // Eşit bölüşüm: 1000 kuruş üç kişiye 334/333/333; kalan kuruş en küçük üye kimliğine.
  const k = key();
  const first = created(await create(p.org, tripId, body(p.orgId, all), { 'idempotency-key': k }));
  assert.deepEqual(pairs(first), equalShares(1000, all));
  assert.deepEqual(
    [first.payerMemberId, first.createdByMemberId, first.currency, first.splitType, first.version, first.deletedAt, first.possibleDuplicate],
    [p.orgId, p.orgId, 'TRY', 'equal', 1, null, false],
  );
  // AC4: aynı anahtarla tekrar yeni kayıt açmaz, ilk yanıtı döner; anahtarsız istek 400.
  const again = await create(p.org, tripId, body(p.orgId, all), { 'idempotency-key': k });
  assert.equal(again.status, 201);
  assert.equal(again.headers.get('idempotent-replayed'), 'true');
  assert.deepEqual(again.body, first);
  const missing = await create(p.org, tripId, body(p.orgId, all), {});
  assert.deepEqual([missing.status, codeOf(missing.body)], [400, 'idempotency-key-missing']);
  assert.deepEqual(
    (await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM ledger.expense WHERE trip_id = $1', [tripId]))[0],
    { n: '1' },
  );

  // Misafir ekler; paylı bölüşüm (AC6): 1001 kuruş 2:1:1 → 501/250/250 (kalan en küçük kimliğe); pay korunur.
  const weighted = created(
    await create(p.guest, tripId, body(p.guestId, all, {
      amountKurus: 1001,
      category: 'fuel',
      splitType: 'shares',
      shares: [{ memberId: p.guestId, weight: 2 }, { memberId: p.orgId, weight: 1 }, { memberId: p.denizId, weight: 1 }],
    })),
  );
  assert.equal(weighted.createdByMemberId, p.guestId);
  assert.equal(weighted.shares.reduce((n, s) => n + s.amountKurus, 0), 1001);
  assert.equal(weighted.shares.find((s) => s.memberId === p.guestId)?.weight, 2);
  // Tutar bazlı: alt küme; toplam tutara eşit.
  const exact = created(
    await create(p.deniz, tripId, body(p.denizId, [], {
      amountKurus: 500,
      category: 'food',
      splitType: 'exact',
      shares: [{ memberId: p.denizId, amountKurus: 200 }, { memberId: p.orgId, amountKurus: 300 }],
    })),
  );
  assert.deepEqual(pairs(exact), [[p.orgId, 300], [p.denizId, 200]].sort((a, b) => String(a[0]) < String(b[0]) ? -1 : 1));

  // Doğrulama (AC2; INP-01, WEB-01, AZ-04): alan hataları birlikte; başka planın üyesi bulunamaz.
  const other = await party('add-other');
  for (const [label, over, expected] of [
    ['toplam uyuşmuyor', { splitType: 'exact', shares: [{ memberId: p.orgId, amountKurus: 400 }, { memberId: p.denizId, amountKurus: 400 }] }, ['/shares shares_sum_mismatch']],
    ['plan dışı paydaş', { shares: [{ memberId: p.orgId }, { memberId: other.orgId }] }, ['/shares/1/memberId reference_not_found']],
    ['plan dışı ödeyen', { payerMemberId: other.orgId }, ['/payerMemberId reference_not_found']],
    ['eşitte pay', { shares: [{ memberId: p.orgId, weight: 2 }] }, ['/shares/0/weight invariant']],
    ['aynı üye iki kez', { shares: [{ memberId: p.orgId }, { memberId: p.orgId }] }, ['/shares/1/memberId invariant']],
    ['çok satırlı açıklama', { description: 'Market\nalışverişi' }, ['/description format']],
    ['yön karakteri', { description: 'Market ‮iş' }, ['/description format']],
    ['geçersiz gün', { spentOn: '2027-02-30' }, ['/spentOn format']],
    ['çok eski gün', { spentOn: '1999-12-31' }, ['/spentOn invariant']],
  ] as const) {
    const r = await create(p.org, tripId, body(p.orgId, all, over));
    assert.equal(r.status, 422, `${label}: ${JSON.stringify(r.body)}`);
    assert.deepEqual(errorsOf(r.body), expected, label);
  }
  for (const [label, over] of [
    ['fazladan alan', { note: 'x' }],
    ['tutar sıfır', { amountKurus: 0 }],
    ['tutar sınır üstü', { amountKurus: 100000001 }],
    ['bilinmeyen kategori', { category: 'gift' }],
    ['başka para birimi', { currency: 'EUR' }],
    ['121 karakter', { description: 'a'.repeat(121) }],
  ] as const) {
    assert.equal((await create(p.org, tripId, body(p.orgId, all, over))).status, 422, label);
  }

  // AC7: aynı gün, tutar ve kategoride ikinci harcama engellenmez, ikisi de "olası mükerrer" görünür.
  const twin = created(await create(p.deniz, tripId, body(p.denizId, all)));
  assert.equal(twin.possibleDuplicate, true);
  const page = await listed(p.guest, tripId);
  assert.deepEqual(page.items.filter((e) => e.possibleDuplicate).map((e) => e.id).sort(), [first.id, twin.id].sort());
  assert.equal(page.items.length, 4);

  // AZ-01: plana üye olmayan aynı 404, kimliksiz 401; olaylar yalnız kimlik taşır.
  assert.equal((await list(p.outsider, tripId)).status, 404);
  assert.equal((await create(p.outsider, tripId, body(p.orgId, all))).status, 404);
  assert.equal((await list(null, tripId)).status, 401);
  const added = await events(tripId, 'expense.added');
  assert.equal(added.length, 4);
  assert.deepEqual(Object.keys(added[0]?.payload ?? {}).sort(), ['expenseId', 'tripId']);
});

test('düzenleme ve silme (AC5): ekleyen ya da organizatör; sürüm çakışması; değişiklik kaydı; yumuşak silme kesin; ayrılan üye', async () => {
  const p = await party('edit');
  const tripId = p.trip.id;
  const all = [p.orgId, p.denizId, p.guestId];
  const e = created(await create(p.deniz, tripId, body(p.denizId, all, { amountKurus: 900 })));

  // Başkası (misafir) düzenleyemez ve silemez: 403; organizatör düzenler. Tutar değişince paylar yeniden hesaplanır.
  assert.equal((await edit(p.guest, tripId, e.id, { description: 'Değişti', version: 1 })).status, 403);
  assert.equal((await drop(p.guest, tripId, e.id, 1)).status, 403);
  const v2 = edited(await edit(p.org, tripId, e.id, { amountKurus: 1000, version: 1 }));
  assert.deepEqual([v2.version, v2.amountKurus, v2.createdByMemberId], [2, 1000, p.denizId]);
  assert.deepEqual(pairs(v2), equalShares(1000, all));
  // Eski sürüm 409 ve güncel harcama; değer aynıysa sürüm artmaz.
  const stale = await edit(p.deniz, tripId, e.id, { description: 'Eski', version: 1 });
  assert.deepEqual([stale.status, stale.body.code, stale.body.currentVersion, stale.body.current?.amountKurus], [409, 'version-conflict', 2, 1000]);
  const same = edited(await edit(p.deniz, tripId, e.id, { description: '  Market alışverişi ', version: 2 }));
  assert.equal(same.version, 2);
  // Tip değişimi: paylıya geçerken pay gerekir; tutar bazlıda tutar değişirse paylar da verilmeli.
  const noWeights = await edit(p.deniz, tripId, e.id, { splitType: 'shares', version: 2 });
  assert.equal(noWeights.status, 422);
  assert.ok(errorsOf(noWeights.body).every((x) => x.endsWith('/weight required')), JSON.stringify(noWeights.body));
  const v3 = edited(
    await edit(p.deniz, tripId, e.id, { splitType: 'exact', shares: [{ memberId: p.denizId, amountKurus: 1000 }], description: 'Yakıt', category: 'fuel', version: 2 }),
  );
  assert.deepEqual([v3.version, v3.splitType, pairs(v3), v3.description], [3, 'exact', [[p.denizId, 1000]], 'Yakıt']);
  const mismatch = await edit(p.deniz, tripId, e.id, { amountKurus: 1200, version: 3 });
  assert.deepEqual(errorsOf(mismatch.body), ['/shares shares_sum_mismatch']);

  // AC5: değişiklik kaydı (kim, ne zaman, önceki ve sonraki değer); api okuyamaz, sahip rol okur.
  const revisions = await asOwner<{ revision_no: number; change_type: string; changed_by_member_id: string; before: { amountKurus: number } | null; after: { amountKurus: number; description: string } | null }>(
    'SELECT revision_no, change_type, changed_by_member_id, before, after FROM ledger.expense_revision WHERE expense_id = $1 ORDER BY revision_no',
    [e.id],
  );
  assert.deepEqual(
    revisions.map((r) => [r.revision_no, r.change_type, r.changed_by_member_id, r.before?.amountKurus ?? null, r.after?.amountKurus ?? null]),
    [[1, 'create', p.denizId, null, 900], [2, 'update', p.orgId, 900, 1000], [3, 'update', p.denizId, 1000, 1000]],
  );
  assert.equal(revisions[2]?.after?.description, 'Yakıt');

  // Silme: ekleyen, doğru sürümle; liste dışında kalır, `includeDeleted` ile "silindi" görünür; düzenleme ve yeniden silme 404.
  assert.equal((await drop(p.deniz, tripId, e.id, 2)).status, 409);
  const gone = await drop(p.deniz, tripId, e.id, 3);
  assert.equal(gone.status, 204, JSON.stringify(gone.body));
  assert.deepEqual((await listed(p.org, tripId)).items, []);
  const withDeleted = (await listed(p.org, tripId, '?includeDeleted=true')).items;
  assert.deepEqual(withDeleted.map((x) => [x.id, x.version, x.deletedAt !== null, x.possibleDuplicate]), [[e.id, 4, true, false]]);
  assert.equal((await edit(p.org, tripId, e.id, { description: 'Geri', version: 4 })).status, 404);
  assert.equal((await drop(p.org, tripId, e.id, 4)).status, 404);
  assert.deepEqual((await events(tripId, 'expense.updated')).map((x) => x.payload.version), [2, 3]);
  assert.equal((await events(tripId, 'expense.deleted')).length, 1);

  // Plandan ayrılan üye: payı olan harcama başka alan düzenlenirken engel olmaz; yeni paydaş olarak eklenemez.
  const shared = created(await create(p.org, tripId, body(p.orgId, all)));
  const [mv] = await asOwner<{ version: number }>('SELECT version FROM trips.trip_member WHERE id = $1', [p.guestId]);
  const removed = await call<ProblemBody>('DELETE', `/v1/trips/${tripId}/members/${p.guestId}?version=${mv?.version ?? 0}`, p.org);
  assert.equal(removed.status, 204, JSON.stringify(removed.body));
  const kept = edited(await edit(p.org, tripId, shared.id, { description: 'Market (güncel)', amountKurus: 1200, version: 1 }));
  assert.deepEqual(pairs(kept), equalShares(1200, all), 'ayrılan üyenin payı yeniden hesapta kalır');
  const fresh = created(await create(p.org, tripId, body(p.orgId, [p.orgId, p.denizId])));
  const rejoin = await edit(p.org, tripId, fresh.id, { shares: [{ memberId: p.orgId }, { memberId: p.guestId }], version: 1 });
  assert.deepEqual(errorsOf(rejoin.body), ['/shares/1/memberId reference_not_found']);
});

test('çok ödeyen (LED-06): ödeyenler ve tutarları; toplam, tekrar ve plan dışı üye 422; tutar değişince yeni dağılım; borç durumu ödenene göre', async () => {
  const p = await party('payers');
  const tripId = p.trip.id;
  const all = [p.orgId, p.denizId, p.guestId];
  const payers = (...list: [string, number][]) => list.map(([memberId, amountKurus]) => ({ memberId, amountKurus }));
  const many = (over: Record<string, unknown>) => body(p.orgId, all, { payerMemberId: undefined, amountKurus: 900, ...over });
  const paidOf = (e: Expense) => e.payers.map((x) => [x.memberId, x.amountKurus]);
  const nets = async () => {
    const r = await call<Schemas['Settlement']>('GET', `/v1/trips/${tripId}/settlement`, p.org);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.balances.reduce((n, b) => n + b.netKurus, 0), 0);
    return all.map((m) => r.body.balances.find((b) => b.memberId === m)?.netKurus);
  };

  // Tek ödeyenli eski gövde de aynı alanı döner.
  const single = created(await create(p.org, tripId, body(p.orgId, all, { amountKurus: 900 })));
  assert.deepEqual(paidOf(single), [[p.orgId, 900]]);
  assert.equal((await drop(p.org, tripId, single.id, 1)).status, 204);

  const other = await party('payers-other');
  for (const [label, over, expected] of [
    ['toplam eksik', { payers: payers([p.orgId, 500], [p.denizId, 300]) }, ['/payers payers_sum_mismatch']],
    ['aynı üye', { payers: payers([p.orgId, 500], [p.orgId, 400]) }, ['/payers/1/memberId invariant']],
    ['plan dışı', { payers: payers([p.orgId, 500], [other.denizId, 400]) }, ['/payers/1/memberId reference_not_found']],
    ['ikisi birlikte', { payerMemberId: p.orgId, payers: payers([p.orgId, 900]) }, ['/payers invariant']],
    ['hiçbiri', {}, ['/payerMemberId required']],
  ] as const) {
    const r = await create(p.org, tripId, many(over));
    assert.deepEqual([r.status, errorsOf(r.body)], [422, expected], label);
  }
  assert.equal((await create(p.org, tripId, many({ payers: payers([p.orgId, 900], [p.denizId, 0]) }))).status, 422, 'sıfır tutar');
  assert.equal((await create(p.org, tripId, many({ payers: [] }))).status, 422, 'boş liste');

  // Deniz 600, misafir 300 öder; ilk sıradaki en çok ödeyen; borç durumu ödenen − pay.
  const e = created(await create(p.org, tripId, many({ payers: payers([p.guestId, 300], [p.denizId, 600]) })));
  assert.deepEqual([e.payerMemberId, paidOf(e)], [p.denizId, [[p.denizId, 600], [p.guestId, 300]]]);
  assert.deepEqual(await nets(), [-300, 300, 0]);
  assert.deepEqual(paidOf((await listed(p.guest, tripId)).items[0] as Expense), [[p.denizId, 600], [p.guestId, 300]]);

  // Tutar tek başına değişmez; açıklama değişir; yeni dağılımla ve tek ödeyene dönüşle geçer.
  assert.deepEqual(errorsOf((await edit(p.org, tripId, e.id, { version: 1, amountKurus: 1200 })).body), ['/payers payers_sum_mismatch']);
  const renamed = edited(await edit(p.org, tripId, e.id, { version: 1, description: 'Kamp yeri' }));
  assert.deepEqual(paidOf(renamed), [[p.denizId, 600], [p.guestId, 300]]);
  const more = edited(await edit(p.org, tripId, e.id, { version: 2, amountKurus: 1200, payers: payers([p.guestId, 700], [p.denizId, 500]) }));
  assert.deepEqual([more.payerMemberId, paidOf(more)], [p.guestId, [[p.guestId, 700], [p.denizId, 500]]]);
  assert.deepEqual(await nets(), [-400, 100, 300]);
  const one = edited(await edit(p.org, tripId, e.id, { version: 3, payerMemberId: p.orgId }));
  assert.deepEqual(paidOf(one), [[p.orgId, 1200]]);
  // Tek ödeyende tutar değişince ödenen de değişir.
  assert.deepEqual(paidOf(edited(await edit(p.org, tripId, e.id, { version: 4, amountKurus: 600 }))), [[p.orgId, 600]]);
  const [rev] = await asOwner<{ after: { payers: { amountKurus: number }[] } }>('SELECT after FROM ledger.expense_revision WHERE expense_id = $1 AND revision_no = 3', [e.id]);
  assert.deepEqual(rev?.after.payers.map((x) => x.amountKurus), [700, 500], 'değişiklik kaydı ödeyenleri taşır');
});

test('liste ve durum: tarih sırası, imleçli sayfa, imleç filtreye bağlı; iptal edilen planda yazma 409, okuma serbest; sınır 500', async () => {
  const p = await party('list');
  const tripId = p.trip.id;
  const mk = async (spentOn: string) => created(await create(p.org, tripId, body(p.orgId, [p.orgId], { spentOn, amountKurus: Number(spentOn.slice(8)) })));
  const a = await mk('2027-05-14');
  const b = await mk('2027-05-16');
  const c = await mk('2027-05-15');
  const first = await listed(p.deniz, tripId, '?limit=2');
  assert.deepEqual(first.items.map((x) => x.id), [b.id, c.id]);
  assert.ok(first.page.nextCursor);
  const second = await listed(p.deniz, tripId, `?limit=2&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`);
  assert.deepEqual([second.items.map((x) => x.id), second.page.nextCursor], [[a.id], null]);
  // İmleç filtreye ve isteyene bağlı: başka filtre ya da başka üye 422; biçimsiz parametre 422.
  const crossed = await list(p.deniz, tripId, `?limit=2&includeDeleted=true&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`);
  assert.deepEqual(errorsOf(crossed.body), ['#/query/cursor invariant']);
  assert.equal((await list(p.org, tripId, `?limit=2&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`)).status, 422);
  assert.equal((await list(p.org, tripId, '?includeDeleted=yes')).status, 422);
  assert.equal((await list(p.org, tripId, '?limit=101')).status, 422);
  assert.equal((await list(p.org, tripId, '?sort=amount')).status, 422);

  // Sınır (RES-01): 500 etkin harcama; 501. 409 `expenses`.
  await asOwner(
    `WITH e AS (
       INSERT INTO ledger.expense (trip_id, payer_member_id, amount_kurus, description, category, spent_on, split_type, created_by_member_id)
       SELECT $1, $2, 100, 'Toplu', 'other', '2027-05-01', 'equal', $2 FROM generate_series(1, 497) RETURNING id, trip_id),
     s AS (INSERT INTO ledger.expense_share (expense_id, trip_id, member_id, amount_kurus) SELECT id, trip_id, $2, 100 FROM e),
     p AS (INSERT INTO ledger.expense_payer (expense_id, trip_id, member_id, amount_kurus) SELECT id, trip_id, $2, 100 FROM e)
     INSERT INTO ledger.expense_revision (expense_id, trip_id, revision_no, change_type, changed_by_member_id, after)
     SELECT id, trip_id, 1, 'create', $2, '{}' FROM e`,
    [tripId, p.orgId],
  );
  const over = await create(p.org, tripId, body(p.orgId, [p.orgId]));
  assert.deepEqual([over.status, over.body.code, over.body.limit], [409, 'resource-limit-reached', 'expenses']);

  // İptal edilen plan: yazma 409 `invalid-state`, okuma 200.
  const v = (await call<Trip>('GET', `/v1/trips/${tripId}`, p.org)).body.version;
  const cancelled = await call<Trip>('POST', `/v1/trips/${tripId}/status`, p.org, { to: 'cancelled', version: v });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  const late = await create(p.org, tripId, body(p.orgId, [p.orgId]));
  assert.deepEqual([late.status, late.body.code], [409, 'invalid-state']);
  assert.deepEqual([(await edit(p.org, tripId, a.id, { description: 'x', version: 1 })).status, (await drop(p.org, tripId, a.id, 1)).status], [409, 409]);
  assert.equal((await list(p.org, tripId, '?limit=1')).status, 200);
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
  // Harcama planı RESTRICT ile tutar (41 §3.7): önce defter, sonra plan.
  const trips = `SELECT id FROM trips.trip WHERE created_by_user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)`;
  await asOwner(`DELETE FROM ledger.expense WHERE trip_id IN (${trips})`, [`ledger.%.${run}@example.test`]);
  await asOwner(`DELETE FROM trips.trip WHERE id IN (${trips})`, [`ledger.%.${run}@example.test`]);
});
