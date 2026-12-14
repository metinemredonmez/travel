// Kişi başı maliyet tahmini uçtan uca (GRP-09 AC1–AC6; PRD Ek A.2, A.7; 43-openapi getCostEstimate, putCostAllocation,
// createCostManualItem, updateCostManualItem, deleteCostManualItem; AZ-01, AZ-04, BUS-02, RES-01). Gerçek PostgreSQL +
// Valkey ve sentetik katalog; dışarıya istek yok.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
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

type Poll = Schemas['Poll'];
type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
type Estimate = Schemas['CostEstimate'];
type Item = Schemas['ManualItem'];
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
    [`costs.${label}.${run}@example.test`, displayName],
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

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

interface Party {
  trip: Trip;
  org: Client;
  deniz: Client;
  guest: Client;
  outsider: Client;
  denizId: string;
  guestId: string;
}

/** Plan (`planning`), organizatör, kayıtlı üye, misafir ve plana üye olmayan bir kullanıcı. */
async function party(tag: string): Promise<Party> {
  const org = await newUser(`${tag}-org`, 'Ece');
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
  return { trip: t.body, org, deniz, guest, outsider, denizId: d.body.memberId, guestId: g.body.memberId };
}

const getTrip = async (client: Client, tripId: string): Promise<Trip> => {
  const r = await call<Trip>('GET', `/v1/trips/${tripId}`, client);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const create = (client: Client, tripId: string, body: unknown) => call<Poll & ProblemBody>('POST', `/v1/trips/${tripId}/polls`, client, body);

const rsvp = (client: Client, tripId: string, body: unknown) => call<Schemas['TripMember']>('PUT', `/v1/trips/${tripId}/members/me/rsvp`, client, body);
const estimate = (client: Client, tripId: string, query = '') => call<Estimate & ProblemBody>('GET', `/v1/trips/${tripId}/cost-estimate${query}`, client);
const allocate = (client: Client, tripId: string, body: unknown) => call<Estimate & ProblemBody>('PUT', `/v1/trips/${tripId}/cost-estimate/allocation`, client, body);
const addItem = (client: Client, tripId: string, body: unknown, k = key()) =>
  call<Item & ProblemBody>('POST', `/v1/trips/${tripId}/cost-estimate/manual-items`, client, body, { 'idempotency-key': k });
const editItem = (client: Client, tripId: string, itemId: string, body: unknown) =>
  call<Item & ProblemBody>('PATCH', `/v1/trips/${tripId}/cost-estimate/manual-items/${itemId}`, client, body);
const dropItem = (client: Client, tripId: string, itemId: string, version: number) =>
  call<ProblemBody>('DELETE', `/v1/trips/${tripId}/cost-estimate/manual-items/${itemId}?version=${version}`, client);

/** Bugünden en az 10 gün sonraki ilk Pazartesi (hafta içi gecesi; bungalovun hafta içi fiyatı). */
function nextMonday(): string {
  for (let d = 10; d < 17; d++) {
    const day = localDay(d);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() === 1) return day;
  }
  throw new Error('Pazartesi yok');
}
const plusDay = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

interface Setup {
  p: Party;
  bungalow: string;
  atv: string;
}

/** Organizatör ve Deniz (1 köpek) geliyor, misafir "Belki"; tek gecelik hafta içi tarih; bungalov ve ATV seçenekleri. */
async function setup(tag: string): Promise<Setup> {
  const p = await party(tag);
  const start = nextMonday();
  assert.equal((await rsvp(p.org, p.trip.id, { rsvp: 'going' })).status, 200);
  assert.equal((await rsvp(p.deniz, p.trip.id, { rsvp: 'going', pets: { count: 1, size: 'small' } })).status, 200);
  assert.equal((await rsvp(p.guest, p.trip.id, { rsvp: 'maybe' })).status, 200);
  const d = await create(p.org, p.trip.id, { type: 'date', options: [{ startDate: start, endDate: plusDay(start) }] });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const pl = await create(p.org, p.trip.id, { type: 'plan', options: [{ placeId: S.placeBungalow }, { placeId: S.placeAtv }] });
  assert.equal(pl.status, 201, JSON.stringify(pl.body));
  const bungalow = pl.body.options.find((o) => o.planSnapshot?.placeId === S.placeBungalow)?.id ?? '';
  const atv = pl.body.options.find((o) => o.planSnapshot?.placeId === S.placeAtv)?.id ?? '';
  return { p, bungalow, atv };
}

function ok(r: Res<Estimate & ProblemBody>): Estimate {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/CostEstimate', r.body), []);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}

const LARGE = 333_300;
const PET = 11_100;
const ATV = 55_500;

test('canlı tahmin (AC1–AC3, AC5, AC6): N gelenler; Belki ayrı; en ucuz ve en az ünite; ortak pay ve kişiye özel; yuvarlama; hedef yoksa yalnız kalemler', async () => {
  const { p, bungalow, atv } = await setup('live');

  // Hedef yok: yalnız kalemler, neden uyarıda; sabit uyarı her zaman.
  const none = ok(await estimate(p.guest, p.trip.id));
  assert.deepEqual([none.headcountGoing, none.headcountMaybe, none.planOptionId, none.perPersonMinKurus], [2, 1, null, null]);
  assert.deepEqual(none.warnings?.map((w) => w.code), ['no_plan']);
  assert.equal(none.notice, 'Tahmini tutardır; fiyatı tesisle teyit edin.');
  assert.equal(none.allocationVersion, 1);

  // Bungalov, 2 kişi: fiyatı bilinen 4 kişilik ünite (küçük ünitenin fiyatı gizli); köpek ücreti sahibine (ortak paya girmez).
  const b = ok(await estimate(p.deniz, p.trip.id, `?planOptionId=${bungalow}`));
  assert.equal(b.planOptionId, bungalow);
  assert.deepEqual(b.unitAllocation, [
    { unitId: S.unitBungalowLarge, unitName: '[TEST] 4 kişilik bungalov', count: 1, nights: 1, range: { minKurus: LARGE, maxKurus: LARGE, currency: 'TRY' } },
  ]);
  assert.deepEqual(b.allocationOptions?.fewestUnits, b.unitAllocation);
  assert.equal(b.allocationMode, 'cheapest');
  assert.deepEqual([b.sharedPerPersonMinKurus, b.sharedPerPersonMaxKurus], [LARGE / 2, LARGE / 2]);
  assert.deepEqual([b.perPersonMinKurus, b.perPersonMaxKurus], [(LARGE + PET) / 2, (LARGE + PET) / 2]);
  assert.deepEqual(b.total, { minKurus: LARGE + PET, maxKurus: LARGE + PET, currency: 'TRY' });
  assert.deepEqual(
    b.components?.map((c) => [c.kind, c.range?.minKurus, c.freshness]),
    [
      ['accommodation', LARGE, 'fresh'],
      ['pet_fee', PET, 'fresh'],
    ],
  );
  // Belki'ler de gelirse (N = 3): kombinasyon yeniden; köpek ücreti aynı.
  assert.deepEqual(b.withMaybe, { headcount: 3, perPersonMinKurus: Math.floor((LARGE + PET) / 3), perPersonMaxKurus: Math.ceil((LARGE + PET) / 3) });
  assert.deepEqual(b.warnings, []);

  // Manuel kalemler: ortak yakıt (tek kuruşlu toplam: alt sınır aşağı, üst sınır yukarı) ve 2 kişilik özel kalem.
  const fuel = await addItem(p.org, p.trip.id, { label: '  Yakıt (tahmini) ', amountKurus: 100_001, scope: 'shared' });
  assert.equal(fuel.status, 201, JSON.stringify(fuel.body));
  assert.deepEqual(validate('#/components/schemas/ManualItem', fuel.body), []);
  assert.deepEqual([fuel.body.label, fuel.body.estimated, fuel.body.participantCount, fuel.body.version], ['Yakıt (tahmini)', true, null, 1]);
  const k = key();
  const photo = await addItem(p.org, p.trip.id, { label: 'Fotoğraf paketi', amountKurus: 50_000, scope: 'per_participant', participantCount: 2 }, k);
  assert.equal(photo.status, 201);
  const again = await addItem(p.org, p.trip.id, { label: 'Fotoğraf paketi', amountKurus: 50_000, scope: 'per_participant', participantCount: 2 }, k);
  assert.deepEqual([again.status, again.body.id, again.headers.get('idempotent-replayed')], [201, photo.body.id, 'true']);

  const m = ok(await estimate(p.org, p.trip.id, `?planOptionId=${bungalow}`));
  assert.deepEqual([m.sharedPerPersonMinKurus, m.sharedPerPersonMaxKurus], [Math.floor((LARGE + 100_001) / 2), Math.ceil((LARGE + 100_001) / 2)]);
  const all = LARGE + PET + 100_001 + 50_000;
  assert.deepEqual([m.perPersonMinKurus, m.perPersonMaxKurus], [Math.floor(all / 2), Math.ceil(all / 2)]);
  assert.deepEqual(
    m.components?.filter((c) => c.kind === 'manual').map((c) => [c.label, c.subjectId, c.source, c.freshness]),
    [
      ['Yakıt (tahmini)', fuel.body.id, 'organizer_estimate', 'estimate'],
      ['Fotoğraf paketi (2 kişi)', photo.body.id, 'organizer_estimate', 'estimate'],
    ],
  );
  assert.deepEqual(m.manualItems.map((i) => i.id), [fuel.body.id, photo.body.id]);

  // Aktivite: ATV tesisi varsayılan olarak bütün gelenlerle; ortak pay yalnız ortak kalem.
  const a = ok(await estimate(p.org, p.trip.id, `?planOptionId=${atv}`));
  assert.deepEqual(a.unitAllocation, []);
  assert.deepEqual(a.activityParticipants, [{ experienceId: S.experienceAtv, count: 2 }]);
  assert.deepEqual(
    a.components?.filter((c) => c.kind === 'activity').map((c) => [c.subjectId, c.range?.minKurus, c.basis]),
    [[S.experienceAtv, 2 * ATV, 'per_person']],
  );
  assert.deepEqual([a.sharedPerPersonMinKurus, a.sharedPerPersonMaxKurus], [Math.floor(100_001 / 2), Math.ceil(100_001 / 2)]);
  // Belki senaryosunda varsayılan katılım 3 kişi.
  assert.equal(a.withMaybe?.perPersonMinKurus, Math.floor((3 * ATV + 100_001 + 50_000) / 3));

  // Girdi: biçimsiz ve başka plana ait seçenek; tanımsız görünüm ve parametre; karar yokken karar anı.
  const bad: [string, number, string[] | string][] = [
    ['?planOptionId=yok', 422, ['#/query/planOptionId format']],
    [`?planOptionId=${uuidv7()}`, 422, ['#/query/planOptionId reference_not_found']],
    ['?basis=bugun', 422, ['#/query/basis enum']],
    ['?x=1', 422, ['#/query/x unknown_field']],
    ['?basis=decision', 409, 'invalid-state'],
  ];
  for (const [q, status, expected] of bad) {
    const r = await estimate(p.org, p.trip.id, q);
    assert.equal(r.status, status, q);
    assert.deepEqual(Array.isArray(expected) ? errorsOf(r.body) : codeOf(r.body), expected, q);
  }
  assert.equal((await estimate(p.outsider, p.trip.id)).status, 404);
});

test('kombinasyon (AC2): elle seçim tesisin ünitelerinden; kapasite gelenlere yetmeli; N artınca öneriye döner ve uyarır; tek sürüm; aktivite katılımcı sayısı', async () => {
  const { p, bungalow, atv } = await setup('alloc');
  const base = ok(await estimate(p.org, p.trip.id, `?planOptionId=${bungalow}`));
  const body = { mode: 'manual', planOptionId: bungalow, unitAllocation: [{ unitId: S.unitBungalowSmall, count: 1, nights: 1 }], version: 1 };

  // Yalnız organizatörler; plana üye olmayan görmez.
  assert.deepEqual([(await allocate(p.deniz, p.trip.id, body)).status, (await allocate(p.guest, p.trip.id, body)).status], [403, 403]);
  assert.equal((await allocate(p.outsider, p.trip.id, body)).status, 404);

  const cases: [unknown, string[]][] = [
    [{ ...body, planOptionId: undefined }, ['/planOptionId required']],
    [{ ...body, unitAllocation: [] }, ['/unitAllocation required']],
    [{ ...body, mode: 'cheapest' }, ['/unitAllocation invariant']],
    [{ ...body, unitAllocation: [{ unitId: S.unitGlampingTent, count: 1, nights: 1 }] }, ['/unitAllocation/0/unitId reference_not_found']],
    [{ ...body, unitAllocation: [{ unitId: S.unitBungalowSmall, count: 3, nights: 1 }] }, ['/unitAllocation/0/count invariant']],
    [{ ...body, unitAllocation: [{ unitId: S.unitBungalowSmall, count: 1, nights: 2 }] }, ['/unitAllocation/0/nights invariant']],
    [
      { ...body, unitAllocation: [{ unitId: S.unitBungalowSmall, count: 1, nights: 1 }, { unitId: S.unitBungalowSmall, count: 1, nights: 1 }] },
      ['/unitAllocation/1/unitId invariant'],
    ],
    [{ ...body, planOptionId: uuidv7() }, ['/planOptionId reference_not_found']],
    [{ mode: 'cheapest', planOptionId: bungalow, activityParticipants: [{ experienceId: S.experienceAtv, count: 1 }], version: 1 }, ['/activityParticipants/0/experienceId reference_not_found']],
    [{ mode: 'cheapest', planOptionId: atv, activityParticipants: [{ experienceId: S.experienceAtv, count: 3 }], version: 1 }, ['/activityParticipants/0/count invariant']],
  ];
  for (const [input, expected] of cases) {
    const r = await allocate(p.org, p.trip.id, input);
    assert.equal(r.status, 422, JSON.stringify(input));
    assert.deepEqual(errorsOf(r.body), expected, JSON.stringify(input));
  }

  // Elle: 1 × 2 kişilik (fiyatı gizli) → kişi başı bilinmiyor; sürüm 2.
  const manual = ok(await allocate(p.org, p.trip.id, body));
  assert.deepEqual([manual.allocationMode, manual.allocationVersion, manual.unitAllocation.map((u) => u.unitId)], ['manual', 2, [S.unitBungalowSmall]]);
  assert.deepEqual([manual.sharedPerPersonMinKurus, manual.perPersonMinKurus, manual.total], [null, null, null]);
  assert.equal(manual.components?.[0]?.freshness, 'hidden');
  // Belki senaryosu (3 kişi) elle seçime sığmaz; o senaryo öneriyle hesaplanır.
  assert.equal(manual.withMaybe?.perPersonMinKurus, Math.floor((LARGE + PET) / 3));
  // Aynı sürümle ikinci yazma çakışır ve güncel hâli döner.
  const stale = await allocate(p.org, p.trip.id, body);
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);
  assert.equal((stale.body as unknown as { currentVersion: number }).currentVersion, 2);
  // Başka seçenekte elle seçim geçmez; öneri kullanılır.
  assert.equal(ok(await estimate(p.org, p.trip.id, `?planOptionId=${atv}`)).allocationMode, 'cheapest');

  // Misafir de gelince N = 3: elle seçimin kapasitesi (2) yetmez → öneri ve uyarı; ayar silinmez.
  assert.equal((await rsvp(p.guest, p.trip.id, { rsvp: 'going' })).status, 200);
  const grown = ok(await estimate(p.org, p.trip.id, `?planOptionId=${bungalow}`));
  assert.deepEqual([grown.allocationMode, grown.headcountGoing, grown.allocationVersion], ['cheapest', 3, 2]);
  assert.deepEqual(grown.unitAllocation, base.unitAllocation);
  assert.deepEqual(grown.warnings?.map((w) => w.code), ['manual_allocation_too_small']);
  // Kapasitesi yetmeyen elle seçim kaydedilmez.
  const small = await allocate(p.org, p.trip.id, { ...body, version: 2 });
  assert.deepEqual(errorsOf(small.body), ['/unitAllocation invariant']);

  // En az ünite kipi ve aktivite katılımcı sayısı (ATV'ye 1 kişi); elle seçim kalkar.
  const fewest = ok(await allocate(p.org, p.trip.id, { mode: 'fewest_units', planOptionId: atv, activityParticipants: [{ experienceId: S.experienceAtv, count: 1 }], version: 2 }));
  assert.deepEqual([fewest.allocationMode, fewest.allocationVersion, fewest.planOptionId], ['fewest_units', 3, atv]);
  assert.deepEqual(fewest.activityParticipants, [{ experienceId: S.experienceAtv, count: 1 }]);
  assert.deepEqual(fewest.components?.map((c) => [c.kind, c.label, c.range?.minKurus]), [['activity', '[TEST] 1 saatlik ATV turu × 1 kişi', ATV]]);
  assert.deepEqual([fewest.perPersonMinKurus, fewest.perPersonMaxKurus], [Math.floor(ATV / 3), Math.ceil(ATV / 3)]);
  // Aktivite sayısı 0: aktivite tutara girmez.
  const zero = ok(await allocate(p.org, p.trip.id, { mode: 'cheapest', planOptionId: atv, activityParticipants: [{ experienceId: S.experienceAtv, count: 0 }], version: 3 }));
  assert.deepEqual([zero.components, zero.total, zero.perPersonMinKurus], [[], null, null]);

  // Plan kilitlenince hedef karardır; başka seçenek istenemez.
  const v = (await getTrip(p.org, p.trip.id)).version;
  const date = (await call<{ items: Poll[] }>('GET', `/v1/trips/${p.trip.id}/polls`, p.org)).body.items.find((x) => x.type === 'date')?.options[0]?.id;
  const locked = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${p.trip.id}/decision`, p.org, { dateOptionId: date, planOptionId: bungalow, tripVersion: v, reason: 'Bungalov.' });
  assert.equal(locked.status, 201, JSON.stringify(locked.body));
  const decided = ok(await estimate(p.deniz, p.trip.id));
  assert.deepEqual([decided.decisionId, decided.planOptionId, decided.allocationMode], [locked.body.decision.id, bungalow, 'cheapest']);
  assert.deepEqual(errorsOf((await estimate(p.org, p.trip.id, `?planOptionId=${atv}`)).body), ['#/query/planOptionId invariant']);
  assert.deepEqual(errorsOf((await allocate(p.org, p.trip.id, { mode: 'cheapest', planOptionId: atv, version: 4 })).body), ['/planOptionId invariant']);
  assert.equal(ok(await allocate(p.org, p.trip.id, { mode: 'manual', unitAllocation: [{ unitId: S.unitBungalowLarge, count: 1, nights: 1 }], version: 4 })).allocationMode, 'manual');
});

test('manuel kalemler (AC4): yalnız organizatörler; düzenleme sürümlü; kapsam kuralı; yumuşak silme; başka planın kalemi 404; en çok 20', async () => {
  const { p } = await setup('items');
  const other = await setup('items-other');
  const item = { label: 'Market', amountKurus: 400_000, scope: 'shared' };

  assert.deepEqual([(await addItem(p.deniz, p.trip.id, item)).status, (await addItem(p.guest, p.trip.id, item)).status], [403, 403]);
  assert.equal((await addItem(p.outsider, p.trip.id, item)).status, 404);
  const noKey = await call<ProblemBody>('POST', `/v1/trips/${p.trip.id}/cost-estimate/manual-items`, p.org, item);
  assert.equal(noKey.status, 400, JSON.stringify(noKey.body));
  const invalid: [unknown, number][] = [
    [{ ...item, scope: 'per_participant' }, 422],
    [{ ...item, participantCount: 2 }, 422],
    [{ ...item, amountKurus: 0 }, 422],
    [{ ...item, label: '\u0007' }, 422],
  ];
  for (const [body, status] of invalid) assert.equal((await addItem(p.org, p.trip.id, body)).status, status, JSON.stringify(body));

  const created = await addItem(p.org, p.trip.id, item);
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal((await editItem(p.deniz, p.trip.id, id, { amountKurus: 1, version: 1 })).status, 403);
  assert.equal((await editItem(other.p.org, other.p.trip.id, id, { amountKurus: 1, version: 1 })).status, 404, 'başka planın kalemi');
  const stale = await editItem(p.org, p.trip.id, id, { amountKurus: 1, version: 2 });
  assert.deepEqual([stale.status, codeOf(stale.body)], [409, 'version-conflict']);
  assert.deepEqual(errorsOf((await editItem(p.org, p.trip.id, id, { scope: 'per_participant', version: 1 })).body), ['/participantCount required']);
  assert.deepEqual(errorsOf((await editItem(p.org, p.trip.id, id, { participantCount: 3, version: 1 })).body), ['/participantCount invariant']);
  const edited = await editItem(p.org, p.trip.id, id, { label: 'Market ve su', scope: 'per_participant', participantCount: 3, version: 1 });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.deepEqual([edited.body.label, edited.body.scope, edited.body.participantCount, edited.body.version], ['Market ve su', 'per_participant', 3, 2]);
  const back = await editItem(p.org, p.trip.id, id, { scope: 'shared', version: 2 });
  assert.deepEqual([back.body.scope, back.body.participantCount, back.body.version], ['shared', null, 3]);

  // Silme sürümlü ve kesin; silinen kalem tahminde yok, ikinci silme 404.
  assert.equal((await dropItem(p.org, p.trip.id, id, 2)).status, 409);
  assert.equal((await dropItem(p.guest, p.trip.id, id, 3)).status, 403);
  assert.equal((await dropItem(p.org, p.trip.id, id, 3)).status, 204);
  assert.equal((await dropItem(p.org, p.trip.id, id, 4)).status, 404);
  assert.deepEqual(ok(await estimate(p.org, p.trip.id)).manualItems, []);
  const [row] = await asOwner<{ deleted: boolean }>('SELECT deleted_at IS NOT NULL AS deleted FROM trips.cost_manual_item WHERE id = $1', [id]);
  assert.equal(row?.deleted, true);

  // Sınır: 20 etkin kalem; silinen sayılmaz.
  for (let i = 0; i < 20; i++) assert.equal((await addItem(p.org, p.trip.id, { ...item, label: `Kalem ${i}` })).status, 201);
  const full = await addItem(p.org, p.trip.id, item);
  assert.deepEqual([full.status, codeOf(full.body), (full.body as unknown as { limit: string }).limit], [409, 'resource-limit-reached', 'cost_manual_items']);
});

test('karar anı (AC7): kilitte bir kez yazılır; RSVP, kalem ve kombinasyon değişse de değişmez; güncel görünüm farkı bildirir; yeniden açınca yok, yeni kilitte yenisi', async () => {
  const { p, bungalow } = await setup('snapshot');
  const fuel = await addItem(p.org, p.trip.id, { label: 'Yakıt', amountKurus: 100_001, scope: 'shared' });
  assert.equal(fuel.status, 201);

  // Karar yokken karar anı görünümü yok.
  const before = await estimate(p.org, p.trip.id, `?basis=decision&planOptionId=${bungalow}`);
  assert.deepEqual([before.status, codeOf(before.body)], [409, 'invalid-state']);
  assert.equal(ok(await estimate(p.org, p.trip.id, `?planOptionId=${bungalow}`)).differsFromDecision, null);

  const lockOn = async (planOptionId: string, reason: string) => {
    const version = (await getTrip(p.org, p.trip.id)).version;
    const date = (await call<{ items: Poll[] }>('GET', `/v1/trips/${p.trip.id}/polls`, p.org)).body.items.find((x) => x.type === 'date')?.options[0]?.id;
    const r = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${p.trip.id}/decision`, p.org, { dateOptionId: date, planOptionId, tripVersion: version, reason });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const locked = await lockOn(bungalow, 'Bungalov.');
  const snap = ok(await estimate(p.guest, p.trip.id, '?basis=decision'));
  const live = ok(await estimate(p.guest, p.trip.id));
  assert.deepEqual([snap.basis, snap.decisionId, snap.planOptionId, snap.differsFromDecision], ['decision', locked.decision.id, bungalow, null]);
  assert.equal(snap.allocationVersion, undefined);
  assert.equal(live.differsFromDecision, false);
  // Görüntü kilitteki güncel görünümün aynısıdır (hesap zamanı dışında).
  const same = (e: Estimate) => ({ ...e, basis: undefined, computedAt: undefined, allocationVersion: undefined, differsFromDecision: undefined });
  assert.deepEqual(same(snap), same(live));
  assert.deepEqual([snap.headcountGoing, snap.headcountMaybe, snap.perPersonMinKurus], [2, 1, Math.floor((LARGE + PET + 100_001) / 2)]);

  // Girdiler değişir: misafir gelir, yakıt artar, kombinasyon elle seçilir.
  assert.equal((await rsvp(p.guest, p.trip.id, { rsvp: 'going' })).status, 200);
  assert.equal((await editItem(p.org, p.trip.id, fuel.body.id, { amountKurus: 200_000, version: 1 })).status, 200);
  const large = [{ unitId: S.unitBungalowLarge, count: 1, nights: 1 }];
  assert.equal((await allocate(p.org, p.trip.id, { mode: 'manual', unitAllocation: large, version: 1 })).status, 200);
  const after = ok(await estimate(p.deniz, p.trip.id));
  assert.deepEqual([after.headcountGoing, after.allocationMode, after.differsFromDecision], [3, 'manual', true]);
  const still = ok(await estimate(p.deniz, p.trip.id, '?basis=decision'));
  assert.deepEqual(still, snap, 'karar anı görüntüsü değişmez');
  assert.equal(still.manualItems[0]?.amountKurus, 100_001);
  const [row] = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.cost_estimate WHERE trip_id = $1', [p.trip.id]);
  assert.equal(row?.n, '1');

  // Yeniden açılınca karar anı görünümü yok; görüntü saklanır. Yeni kilit yeni görüntü yazar.
  const reopened = await call<Trip>('POST', `/v1/trips/${p.trip.id}/status`, p.org, { to: 'planning', reason: 'Tarih değişti.', version: (await getTrip(p.org, p.trip.id)).version });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
  const gone = await estimate(p.org, p.trip.id, '?basis=decision');
  assert.deepEqual([gone.status, codeOf(gone.body)], [409, 'invalid-state']);
  const relocked = await lockOn(bungalow, 'Yine bungalov.');
  const next = ok(await estimate(p.org, p.trip.id, '?basis=decision'));
  assert.deepEqual([next.decisionId, next.headcountGoing, next.allocationMode], [relocked.decision.id, 3, 'manual']);
  assert.equal(ok(await estimate(p.org, p.trip.id)).differsFromDecision, false);
  const [rows] = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM trips.cost_estimate WHERE trip_id = $1', [p.trip.id]);
  assert.equal(rows?.n, '2');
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
    [`costs.%.${run}@example.test`],
  );
});
