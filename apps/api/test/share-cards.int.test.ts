// Paylaşım kartı uçtan uca (GRP-12 AC1, AC2; 43-openapi getInviteOgImage, getTripOgImage; AZ-04, INP-03, RES-01,
// FIL-02). Gerçek PostgreSQL + Valkey, sentetik katalog ve gerçek çizim alt süreci; dışarıya istek yok.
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
import { formatDateRange, ShareCards } from '../src/modules/trips/share-cards.js';
import { OgRenderer } from '../src/platform/og/og-renderer.js';
import { pngSize } from '../src/platform/og/png.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { sameForEveryone } from './support/cache-ab.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Poll = Schemas['Poll'];
type Trip = Schemas['Trip'];
type Join = Schemas['JoinResult'];
interface ProblemBody {
  code: string;
  currentVersion?: number;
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

const cookieOf = (c: Client): string => [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');

async function newUser(label: string, displayName: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, $2, 'admin_seed') RETURNING id",
    [`share.${label}.${run}@example.test`, displayName],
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
const codeOf = (b: unknown) => (b as ProblemBody).code;

/** Yerel (Europe/Istanbul) takvimde bugünden `days` gün sonrası. */
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}

interface Image {
  status: number;
  headers: Headers;
  body: Buffer;
}

async function image(path: string, headers: Record<string, string> = {}): Promise<Image> {
  const res = await fetch(`${base}${path}`, { headers });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

const pathOf = (url: string): string => {
  const u = new URL(url);
  assert.equal(u.origin, ORIGIN, 'adres uygulamanın genel kökünde');
  return `${u.pathname}${u.search}`;
};

function rendered(r: Image): Buffer {
  assert.equal(r.status, 200, r.body.toString('utf8').slice(0, 200));
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('cache-control'), 'public, no-cache');
  assert.match(r.headers.get('etag') ?? '', /^"[A-Za-z0-9_-]{32}"$/);
  assert.deepEqual(pngSize(r.body), { width: 1200, height: 630 });
  assert.notDeepEqual(r.body, app.get(OgRenderer, { strict: false }).defaultCard(), 'gerçek çizim');
  return r.body;
}

function missing(r: Image, label: string): void {
  assert.equal(r.status, 404, `${label}: ${r.status}`);
  assert.equal(r.headers.get('cache-control'), 'no-store', label);
  assert.notEqual(r.headers.get('content-type'), 'image/png', label);
  assert.equal(codeOf(JSON.parse(r.body.toString('utf8'))), 'not-found', label);
}

// İlk karakter değişir: son karakterin alt bitleri base64url dolgusu olabilir; A↔B aynı baytları verirdi.
const flip = (sig: string): string => `${sig.startsWith('A') ? 'B' : 'A'}${sig.slice(1)}`;

async function newTrip(org: Client, title: string): Promise<Trip> {
  const t = await call<Trip>('POST', '/v1/trips', org, { title }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  return t.body;
}

async function newInvite(org: Client, tripId: string): Promise<Schemas['TripInviteCreated']> {
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${tripId}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  return inv.body;
}

async function previewImage(token: string): Promise<string> {
  const p = await call<Schemas['InvitePreview']>('GET', `/v1/invites/${token}`, null);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  return pathOf(p.body.ogImageUrl);
}

const getTrip = async (client: Client, tripId: string): Promise<Trip> => {
  const r = await call<Trip>('GET', `/v1/trips/${tripId}`, client);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/Trip', r.body), []);
  return r.body;
};

test('davet görseli (AC1, AC2): imzalı adres PNG; yanlış imza, başka davet, iptal ve plan sürümü değişince aynı 404', async () => {
  const org = await newUser('inv-org', 'Ece');
  const trip = await newTrip(org, '<b>Göl</b> & "kamp" buluşması');
  const inv = await newInvite(org, trip.id);
  const path = await previewImage(inv.token);
  const m = /^\/og\/invites\/([0-9a-f-]{36})\.([A-Za-z0-9_-]+)\.png$/.exec(path);
  assert.ok(m, path);
  const [, inviteId, sig] = m as unknown as [string, string, string];
  assert.equal(inviteId, inv.id);

  // Meşru istek: PNG; ikinci istek aynı baytlar (içerik özetli önbellek).
  const first = rendered(await image(path));
  assert.deepEqual(rendered(await image(path)), first);
  // AZ-03 (Codex 3): geçerli imzalı adres A, B ve anonim için aynı saklanabilir yanıt; çerez yazmaz.
  const stranger = await newUser('inv-b', 'Can');
  assert.deepEqual(await sameForEveryone(`${base}${path}`, { a: cookieOf(org), b: cookieOf(stranger) }), { status: 200, shareable: true });

  // Ret: yanlış imza, biçimsiz kimlik, olmayan davet, başka davetin imzası; hepsi aynı 404.
  const other = await newInvite(org, trip.id);
  const otherPath = await previewImage(other.token);
  const otherSig = /\.([A-Za-z0-9_-]+)\.png$/.exec(otherPath)?.[1] ?? '';
  for (const [label, p] of [
    ['yanlış imza', `/og/invites/${inviteId}.${flip(sig)}.png`],
    ['kısa imza', `/og/invites/${inviteId}.${sig.slice(0, 15)}.png`],
    ['biçimsiz kimlik', `/og/invites/not-a-uuid.${sig}.png`],
    ['olmayan davet', `/og/invites/${uuidv7()}.${sig}.png`],
    ['başka davetin imzası', `/og/invites/${inviteId}.${otherSig}.png`],
  ] as const) {
    missing(await image(p), label);
  }

  // Plan adı değişince plan sürümü değişir: eski adres 404, önizlemedeki yeni adres yeni görsel.
  const renamed = await call<Trip>('PATCH', `/v1/trips/${trip.id}`, org, { title: 'Göl kampı', version: (await getTrip(org, trip.id)).version });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  missing(await image(path), 'eski plan sürümü');
  const newPath = await previewImage(inv.token);
  assert.notDeepEqual(rendered(await image(newPath)), first);

  // D4-06 (AZ-03): paylaşılan önbellek kopyayı her kullanımda doğrulatır. Koşullu istek eşleşirse 304 ve gövdesiz;
  // eşleşmeyen ya da zayıf biçimli ETag kendi kuralıyla.
  const current = await image(newPath);
  const etag = current.headers.get('etag') ?? '';
  const revalidated = await image(newPath, { 'if-none-match': etag });
  assert.deepEqual(
    [revalidated.status, revalidated.body.length, revalidated.headers.get('etag'), revalidated.headers.get('cache-control')],
    [304, 0, etag, 'public, no-cache'],
  );
  assert.equal((await image(newPath, { 'if-none-match': `W/${etag}, "baska"` })).status, 304);
  rendered(await image(newPath, { 'if-none-match': '"baska"' }));

  // İptal edilen davet: aynı 404, önbellek kopyasıyla gelen koşullu istek de (diğer davet etkilenmez).
  const revoked = await call<ProblemBody>('DELETE', `/v1/trips/${trip.id}/invites/${inv.id}`, org);
  assert.equal(revoked.status, 204, JSON.stringify(revoked.body));
  missing(await image(newPath), 'iptal edilmiş davet');
  missing(await image(newPath, { 'if-none-match': etag }), 'iptal edilmiş davet, koşullu istek');
  rendered(await image(await previewImage(other.token)));
});

test('karar sayfası görseli (AC1): yalnız üyeye dönen imzalı adres; imzasız ya da eski kararın adresi 404; karar yeni görsel', async () => {
  const org = await newUser('trip-org', 'Ece');
  const deniz = await newUser('trip-deniz', 'Deniz');
  const outsider = await newUser('trip-out', 'Can');
  const trip = await newTrip(org, 'İğneada kampı');
  const inv = await newInvite(org, trip.id);
  const joined = await call<Join>('POST', `/v1/invites/${inv.token}/join`, deniz, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));

  // Adres üyeye döner (organizatör ve üye aynı adresi görür); plana üye olmayan planı göremez.
  const before = await getTrip(org, trip.id);
  assert.equal((await getTrip(deniz, trip.id)).ogImageUrl, before.ogImageUrl);
  assert.equal((await call('GET', `/v1/trips/${trip.id}`, outsider)).status, 404);
  const path = pathOf(before.ogImageUrl);
  assert.match(path, new RegExp(`^/og/trips/${trip.id}\\.png\\?sig=[A-Za-z0-9_-]{22}$`));
  const undecided = rendered(await image(path));
  // AZ-03 (Codex 3): üyeye dönen imzalı adres plan dışındaki kişi ve anonim için de aynı yanıt; çerez yazmaz.
  assert.deepEqual(await sameForEveryone(`${base}${path}`, { a: cookieOf(deniz), b: cookieOf(outsider) }), { status: 200, shareable: true });

  // Ret: imzasız, boş, yanlış, iki kez verilen imza; başka planın imzası; biçimsiz kimlik.
  const sig = new URL(before.ogImageUrl).searchParams.get('sig') ?? '';
  const otherTrip = await newTrip(org, 'Başka plan');
  const otherSig = new URL((await getTrip(org, otherTrip.id)).ogImageUrl).searchParams.get('sig') ?? '';
  for (const [label, p] of [
    ['imzasız', `/og/trips/${trip.id}.png`],
    ['boş imza', `/og/trips/${trip.id}.png?sig=`],
    ['yanlış imza', `/og/trips/${trip.id}.png?sig=${flip(sig)}`],
    ['başka planın imzası', `/og/trips/${trip.id}.png?sig=${otherSig}`],
    ['biçimsiz kimlik', `/og/trips/x.png?sig=${sig}`],
  ] as const) {
    missing(await image(p), label);
  }
  // Kapalı sorgu listesi (INP-01): yinelenen ya da bilinmeyen parametre 422, görsel yok.
  for (const p of [`/og/trips/${trip.id}.png?sig=${sig}&sig=${sig}`, `/og/trips/${trip.id}.png?sig=${sig}&v=2`]) {
    const r = await image(p);
    assert.deepEqual([r.status, r.headers.get('content-type')?.startsWith('image/')], [422, false], p);
  }

  // Karar kilitlenince adres değişir: eski adres 404, yeni görsel tesis adı ve karar tarihleriyle (farklı baytlar).
  assert.equal((await call('POST', `/v1/trips/${trip.id}/polls`, org, { type: 'date', options: [{ startDate: localDay(12), endDate: localDay(14) }] })).status, 201);
  assert.equal((await call('POST', `/v1/trips/${trip.id}/polls`, org, { type: 'plan', options: [{ placeId: S.placeBungalow }] })).status, 201);
  const polls = (await call<{ items: Poll[] }>('GET', `/v1/trips/${trip.id}/polls`, org)).body.items;
  const lock = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${trip.id}/decision`, org, {
    dateOptionId: polls.find((x) => x.type === 'date')?.options[0]?.id,
    planOptionId: polls.find((x) => x.type === 'plan')?.options[0]?.id,
    tripVersion: (await getTrip(org, trip.id)).version,
  });
  assert.equal(lock.status, 201, JSON.stringify(lock.body));
  assert.notEqual(lock.body.trip.ogImageUrl, before.ogImageUrl);
  missing(await image(path), 'eski kararın adresi');
  const decidedPath = pathOf(lock.body.trip.ogImageUrl);
  assert.notDeepEqual(rendered(await image(decidedPath)), undecided);

  // İptal edilen plan: aynı 404.
  const cancel = await call<Trip>('POST', `/v1/trips/${trip.id}/status`, org, { to: 'cancelled', version: (await getTrip(org, trip.id)).version });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  missing(await image(decidedPath), 'iptal edilmiş plan');

  // D4-06 (AZ-03): silinen plan. Önbellek kopyası her kullanımda doğrulatıldığından silme anından sonra kart verilmez;
  // önbellekteki ETag'le gelen koşullu istek de 404.
  const live = await newTrip(org, 'Silinecek plan');
  const livePath = pathOf((await getTrip(org, live.id)).ogImageUrl);
  const cached = await image(livePath);
  rendered(cached);
  const tag = cached.headers.get('etag') ?? '';
  assert.equal((await image(livePath, { 'if-none-match': tag })).status, 304);
  const deleted = await call('DELETE', `/v1/trips/${live.id}?version=${(await getTrip(org, live.id)).version}`, org);
  assert.equal(deleted.status, 204, JSON.stringify(deleted.body));
  missing(await image(livePath), 'silinen plan');
  missing(await image(livePath, { 'if-none-match': tag }), 'silinen plan, koşullu istek');
});

test('kart içeriği (BE-A G-03; O-08): davet yanıtında kart adresi; boş alan yer tutucuyla; davette sayı yok, plan kartında oylama ve katılım', async () => {
  const org = await newUser('g03-org', 'Ece');
  const deniz = await newUser('g03-deniz', 'Deniz');
  const cards = app.get(ShareCards, { strict: false });
  const trip = await newTrip(org, 'Sapanca buluşması');

  // Davet oluşturma yanıtı kart adresini taşır (sözleşmeye uygun); önizlemedeki adresle aynı ve gerçek PNG.
  const inv = await newInvite(org, trip.id);
  assert.deepEqual(validate('#/components/schemas/TripInviteCreated', inv), []);
  const createdPath = pathOf(inv.ogImageUrl);
  assert.equal(createdPath, await previewImage(inv.token));
  rendered(await image(createdPath));

  // Kartın metinleri, adresin imzasıyla (önizlemeden ve plan yanıtından) okunur.
  const inviteCard = async () => {
    const [, id, sig] = /^\/og\/invites\/([0-9a-f-]{36})\.([A-Za-z0-9_-]+)\.png$/.exec(await previewImage(inv.token)) ?? [];
    assert.ok(id && sig);
    const card = await cards.inviteCard(id, sig);
    assert.ok(card, 'geçerli davetin kartı');
    return card;
  };
  const tripCard = async () => {
    const sig = new URL((await getTrip(org, trip.id)).ogImageUrl).searchParams.get('sig') ?? '';
    const card = await cards.tripCard(trip.id, sig);
    assert.ok(card, 'geçerli planın kartı');
    return card;
  };
  const CTA = 'Plana katılmak için bağlantıyı açın';
  const EMPTY = ['Bölge henüz belli değil', 'Tarih henüz belli değil'];
  assert.deepEqual(await inviteCard(), { kicker: 'Grup planına davet', title: 'Sapanca buluşması', lines: EMPTY, footer: CTA });
  assert.deepEqual(await tripCard(), { kicker: 'Grup planı', title: 'Sapanca buluşması', lines: EMPTY, footer: 'Plan hazırlanıyor' });

  // Tarih oylaması açılınca: davette yer tutucu, plan kartında alt satır.
  assert.equal((await call('POST', `/v1/trips/${trip.id}/polls`, org, { type: 'date', options: [{ startDate: localDay(12), endDate: localDay(14) }] })).status, 201);
  assert.deepEqual((await inviteCard()).lines, ['Bölge henüz belli değil', 'Tarih oylaması sürüyor']);
  assert.deepEqual(await tripCard(), { kicker: 'Grup planı', title: 'Sapanca buluşması', lines: EMPTY, footer: 'Tarih oylaması sürüyor' });
  // Yer oylaması da açılınca ikisi birden.
  assert.equal((await call('POST', `/v1/trips/${trip.id}/polls`, org, { type: 'plan', options: [{ placeId: S.placeBungalow }] })).status, 201);
  assert.deepEqual((await inviteCard()).lines, ['Yer oylaması sürüyor', 'Tarih oylaması sürüyor']);
  assert.equal((await tripCard()).footer, 'Tarih ve yer oylaması sürüyor');

  // Deniz katılır (henüz "katılıyorum" demedi); karar kilitlenir: organizatör katılıyor, sayı 1.
  const joined = await call<Join>('POST', `/v1/invites/${inv.token}/join`, deniz, { privacyNoticeVersion: notice }, { 'idempotency-key': key() });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const polls = (await call<{ items: Poll[] }>('GET', `/v1/trips/${trip.id}/polls`, org)).body.items;
  const lock = await call<Schemas['DecisionResult']>('POST', `/v1/trips/${trip.id}/decision`, org, {
    dateOptionId: polls.find((x) => x.type === 'date')?.options[0]?.id,
    planOptionId: polls.find((x) => x.type === 'plan')?.options[0]?.id,
    tripVersion: (await getTrip(org, trip.id)).version,
  });
  assert.equal(lock.status, 201, JSON.stringify(lock.body));
  const [d] = await asOwner<{ start: string; end: string; place: string }>(
    `SELECT start_date::text AS start, end_date::text AS end, plan_snapshot ->> 'placeName' AS place
       FROM trips.trip_decision WHERE trip_id = $1 AND superseded_at IS NULL`,
    [trip.id],
  );
  const decidedLines = [formatDateRange(d?.start ?? null, d?.end ?? null), d?.place];
  assert.ok(decidedLines.every((l) => typeof l === 'string' && l !== ''), JSON.stringify(decidedLines));
  assert.deepEqual(await tripCard(), { kicker: 'Karar verildi', title: 'Sapanca buluşması', lines: decidedLines, footer: '1 kişi katılıyor' });
  const before = await image(pathOf((await getTrip(org, trip.id)).ogImageUrl));
  // RSVP değişince sayı ve görsel değişir (içerik özetli önbellek eski görseli dönmez); adres aynı kalır.
  assert.equal((await call('PUT', `/v1/trips/${trip.id}/members/me/rsvp`, deniz, { rsvp: 'going' })).status, 200);
  assert.equal((await tripCard()).footer, '2 kişi katılıyor');
  assert.notDeepEqual(rendered(await image(pathOf((await getTrip(org, trip.id)).ogImageUrl))), rendered(before));
  // GRP-02 AC5: davet kartı kararda da sayı yazmaz; yalnız tarih, tesis ve çağrı.
  assert.deepEqual(await inviteCard(), { kicker: 'Grup planına davet', title: 'Sapanca buluşması', lines: decidedLines, footer: CTA });
});

test('çizim başarısızsa varsayılan kart (40 hata kipi; RES-01): 200 ve kısa önbellek; varsayılan kart önbelleğe yazılmaz', async () => {
  const org = await newUser('fallback-org', 'Ece');
  const trip = await newTrip(org, `Yedek kart ${run}`);
  const path = pathOf((await getTrip(org, trip.id)).ogImageUrl);
  const renderer = app.get(OgRenderer, { strict: false });
  const original = renderer.render.bind(renderer);
  renderer.render = () => Promise.resolve(null);
  try {
    const r = await image(path);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, no-cache');
    assert.deepEqual(r.body, renderer.defaultCard());
  } finally {
    renderer.render = original;
  }
  rendered(await image(path));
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
      edge: [{ limit: 1000, windowSeconds: 60 }],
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
    [`share.%.${run}@example.test`],
  );
});
