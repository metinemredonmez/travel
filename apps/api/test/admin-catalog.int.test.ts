// Tesis verisi uçtan uca (ADM-01, ADM-02; A-02…A-05; 0072; 43-openapi-admin.yaml): taslak, alt öğeler, fiyat, belge, dört göz
// onayı, yayından kaldırma ve arşiv. Rol ayrımı sunucuda (AZ-05); başkasının kimliği 404 (AZ-04); onaylanan sürüm
// gönderilen sürümdür (BUS-02); tekrarlanan istek ikinci kayıt açmaz (G-29). Gerçek PostgreSQL + Valkey.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let base = '';
interface Who { account: Account; client: Client; id: string }
let editor: Who;
let editor2: Who;
let verifier: Who;
let both: Who;
let moderator: Who;
let boss: Who;
let support: Who;
let region = '';
let district = '';

interface Blocker { pointer: string; code: string; stage: string }
interface Place {
  id: string; name: string; slug: string; status: string; version: number; blockers: Blocker[]; pendingRevisionId: string | null; publishedRevisionId: string | null;
  hasUnpublishedChanges: boolean; updatedBy: string; updatedAt: string; sources: Record<string, unknown>; license: License | null; suspensionReason: string | null; freshness: string; tags: string[]; district: string;
}
interface License { verificationStatus: string; licenseNumber: string; version: number; nextDueAt: string | null; expiresAt: string | null; live: { licenseNumber: string } | null; enteredByName: string; editorIds: string[] }
interface Revision { id: string; status: string; version: number; decision: { allowed: boolean; reason: string | null }; diff: { pointer: string; label: string | null; before: unknown; after: unknown }[]; blockers: Blocker[]; placeStatus: string; snapshotHash: string }
interface Item { id: string; version: number; name?: string; value?: string; verifiedAt?: string | null; placeId?: string }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

const now = (): string => new Date(Date.now() - 60_000).toISOString();
const source = (s = 'phone') => ({ source: s, observedAt: now() });

async function person(label: string, ...roles: string[]): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  for (const role of roles) {
    await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  }
  await csrf(client);
  return { account, client, id: me.id };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
/** İstek; başarılı yanıt sözleşme şemasıyla doğrulanır. */
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200, extra: Record<string, string> = {}): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body, extra);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  if (status !== 204) assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (who: Who, method: string, path: string, body?: unknown): Promise<Res<Problem>> => call<Problem>(method, `/admin/v1/${path}`, who.client, body);

const input = (over: Record<string, unknown> = {}) => ({
  regionId: region, category: 'accommodation', subtype: 'bungalow', name: `Deneme Göl Evi ${run}`, location: { lat: 40.7, lon: 30.2 }, districtId: district,
  sources: { '/name': source(), '/location': source('onsite'), '/district': source() }, ...over,
});
const createPlace = (over: Record<string, unknown> = {}, who = editor, extra: Record<string, string> = {}) => ok<Place>(who, 'POST', 'places', 'AdminPlace', input(over), 201, extra);
const place = (id: string, who = editor) => ok<Place>(who, 'GET', `places/${id}`, 'AdminPlace');
const audit = (action: string, objectId: string) =>
  asOwner<{ actor_id: string; outcome: string; after: Record<string, unknown> | null }>(
    'SELECT actor_id, outcome, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id DESC', [action, objectId]);
const events = (id: string) => asOwner<{ event_type: string; payload: Record<string, unknown> }>('SELECT event_type, payload FROM platform.outbox WHERE aggregate_id = $1 ORDER BY id', [id]);

/** Taranmış belge kanıtı (yükleme ve tarama media.int.test.ts'te sınanır). */
async function evidence(placeId: string, uploader: string, state = 'clean'): Promise<string> {
  const id = uuidv7();
  await asOwner(
    `INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, uploaded_at)
     VALUES ($1, 'license_evidence', 'q/' || $1::uuid::text, $2, $3, 'image/png', 'png', 1000, sha256($1::uuid::text::bytea), now())`,
    [id, uploader, placeId],
  );
  if (state === 'clean') {
    await asOwner(
      `UPDATE media.media SET state = 'clean', final_key = 'e/' || id::text, final_prefix = 'private', sniffed_mime = 'image/png', width = 800, height = 600,
         exif_stripped = true, scanned_at = now(), processed_at = now() WHERE id = $1`,
      [id],
    );
  }
  return id;
}
/** Gönderime hazır konaklama: ünite, doğrulanmış telefon, belge bilgisi. */
async function ready(over: Record<string, unknown> = {}): Promise<Place> {
  const p = await createPlace(over);
  await ok(editor, 'POST', `places/${p.id}/units`, 'Unit', { name: 'Göl bungalovu', unitType: 'bungalow', capacityAdults: 2, capacityChildren: 2, count: 6, source: source('website'), tags: ['fireplace'] }, 201);
  await ok(editor, 'POST', `places/${p.id}/contact-channels`, 'ContactChannel', { type: 'phone', value: '0264 000 00 00', verifiedAt: now() }, 201);
  await ok(editor, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'simple_accommodation', licenseNumber: `54-${p.id.slice(-12)}`, holderName: 'Deneme Turizm Ltd.' });
  return place(p.id);
}
async function verifyLicense(p: Place, who = verifier): Promise<void> {
  const l = await ok<License>(who, 'GET', `places/${p.id}/license`, 'AdminLicense');
  await ok(who, 'POST', `places/${p.id}/license/verifications`, 'LicenseVerification', {
    outcome: 'verified', licenseType: 'simple_accommodation', licenseNumber: l.licenseNumber, titleMatch: 'exact', queriedAt: now(), evidenceMediaId: await evidence(p.id, who.id), licenseVersion: l.version,
  }, 201);
}
const submit = (p: Place, kind = 'publish', who = editor) => ok<Revision>(who, 'POST', `places/${p.id}/revisions`, 'Revision', { kind, placeVersion: p.version }, 201);
const approve = (r: Revision, who = verifier) => ok<Revision>(who, 'POST', `revisions/${r.id}/approve`, 'Revision', { revisionVersion: r.version });
async function published(over: Record<string, unknown> = {}): Promise<Place> {
  const p = await ready(over);
  await verifyLicense(p);
  await approve(await submit(p));
  return place(p.id);
}

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-cat-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  // Kendi bölgesi ve ilçesi: sentetik fikstürden bağımsız.
  const [r] = await asOwner<{ id: string }>(
    `INSERT INTO catalog.region (slug, name, status, centroid, boundary)
     VALUES ($1, $2, 'hidden', ST_SetSRID(ST_MakePoint(30.2, 40.7), 4326)::geography, ST_Multi(ST_MakeEnvelope(30.0, 40.5, 30.4, 40.9, 4326))::geography) RETURNING id`,
    [`deneme-${run}`, `Deneme Bölgesi ${run}`]);
  region = r?.id ?? '';
  const [d] = await asOwner<{ id: string }>('SELECT id FROM geo.v_district ORDER BY id LIMIT 1');
  if (d === undefined) throw new Error('İlçe verisi gerekli (geo.district)');
  district = d.id;
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  editor = await person('ed', 'ops_editor');
  editor2 = await person('ed2', 'ops_editor');
  verifier = await person('ver', 'ops_verifier');
  both = await person('cift', 'ops_editor', 'ops_verifier');
  moderator = await person('mod', 'moderator');
  boss = await person('yon', 'admin');
  support = await person('des', 'support');
});

after(async () => {
  await app?.close();
  await asOwner(`UPDATE catalog.place SET status = 'archived', archived_at = now(), suspended_at = NULL, suspension_reason = NULL
     WHERE region_id = $1 AND status IN ('published', 'suspended', 'draft')`, [region]).catch(() => undefined);
});

test('roller: giriş yapmadan 401; destek rolü okuyamaz; admin ve doğrulayıcı taslak yazamaz (AZ-05)', async () => {
  const p = await createPlace();
  assert.equal((await call<Problem>('GET', '/admin/v1/places', browser())).status, 401);
  for (const path of ['places', `places/${p.id}`, 'catalog/options', 'licenses', 'revisions', `places/${p.id}/units`, `places/${p.id}/price-observations`]) problem(await no(support, 'GET', path), 403, 'forbidden');
  for (const who of [verifier, moderator, boss]) {
    await ok(who, 'GET', `places/${p.id}`, 'AdminPlace');
    problem(await no(who, 'POST', 'places', input()), 403, 'forbidden');
    problem(await no(who, 'PATCH', `places/${p.id}`, { version: 1, name: 'Olmaz' }), 403, 'forbidden');
  }
  problem(await no(moderator, 'GET', 'revisions'), 403, 'forbidden');
  problem(await no(editor, 'POST', `places/${p.id}/archive`, { reason: 'x', placeVersion: 1 }), 403, 'forbidden');
  problem(await no(editor, 'GET', `places/${p.id}/license/verifications`), 403, 'forbidden');
  // CSRF belirteci olmadan yazma yok (WEB-07).
  const r = await call<Problem>('POST', '/admin/v1/places', { jar: editor.client.jar }, input());
  assert.equal(r.status, 403);
});

test('sözlük: bölge, ilçe, alt tür ve etiketler; gizli bölge de döner', async () => {
  const o = await ok<{ regions: { id: string; active: boolean }[]; districts: unknown[]; subtypes: unknown[]; tags: { code: string }[] }>(moderator, 'GET', 'catalog/options', 'CatalogOptions');
  assert.equal(o.regions.find((r) => r.id === region)?.active, false);
  assert.ok(o.districts.length > 0 && o.subtypes.length > 10 && o.tags.some((t) => t.code === 'lakeside'));
});

test('taslak açılır; yanlış konum, ilçe, alt tür, HTML ve şema dışı alan reddedilir (ADM-01, INP-01, API-02)', async () => {
  const p = await createPlace();
  assert.equal(p.status, 'draft');
  assert.equal(p.version, 1);
  assert.deepEqual(p.blockers.map((b) => b.code), ['unit_required', 'contact_required', 'license_required']);
  assert.equal((await audit('catalog.place.create', p.id))[0]?.actor_id, editor.id);
  problem(await no(editor, 'POST', 'places', input({ location: { lat: 41.9, lon: 27.9 } })), 422, 'validation-failed', '/location');
  problem(await no(editor, 'POST', 'places', input({ districtId: uuidv7() })), 422, 'validation-failed', '/districtId');
  problem(await no(editor, 'POST', 'places', input({ regionId: uuidv7() })), 422, 'validation-failed', '/regionId');
  problem(await no(editor, 'POST', 'places', input({ subtype: 'boat_tour' })), 422, 'validation-failed', '/subtype');
  problem(await no(editor, 'POST', 'places', input({ status: 'published' })), 422, 'validation-failed');
  problem(await no(editor, 'POST', 'places', input({ sources: { '/name': { source: 'phone', observedAt: '2999-01-01T00:00:00Z' } } })), 422, 'validation-failed', '/sources/~1name/observedAt');
  problem(await no(editor, 'POST', 'places', input({ sources: { '/name': { source: 'google_places', observedAt: now() } } })), 422, 'validation-failed');
  // Aynı ad yeniden: adres ek alır, çakışmaz.
  const q = await createPlace();
  assert.match(q.slug, new RegExp(`^deneme-gol-evi-${run}-[0-9]+$`));
  assert.notEqual(q.slug, p.slug);
});

test('Idempotency-Key: aynı anahtar aynı kaydı döner; başka gövdeyle 422; başka kişide ayrı (G-29, BUS-02)', async () => {
  const key = `anahtar-${run}-0123456789`;
  const body = input({ name: `Tek Kayıt ${run}` });
  const a = await ok<Place>(editor, 'POST', 'places', 'AdminPlace', body, 201, { 'idempotency-key': key });
  const b = await ok<Place>(editor, 'POST', 'places', 'AdminPlace', body, 201, { 'idempotency-key': key });
  assert.equal(a.id, b.id);
  problem(await call<Problem>('POST', '/admin/v1/places', editor.client, { ...body, name: 'Başka' }, { 'idempotency-key': key }), 422, 'idempotency-key-reused');
  const c = await ok<Place>(editor2, 'POST', 'places', 'AdminPlace', body, 201, { 'idempotency-key': key });
  assert.notEqual(c.id, a.id);
  problem(await call<Problem>('POST', '/admin/v1/places', editor.client, body, { 'idempotency-key': 'kisa' }), 422, 'validation-failed', '#/header/Idempotency-Key');
  const [n] = await asOwner<{ n: string }>(`SELECT count(*)::text AS n FROM platform.idempotency_key WHERE key = $1 AND actor_kind = 'admin'`, [key]);
  assert.equal(n?.n, '2');
});

test('düzenleme: sürüm çakışması 409, kaynağı verilmeyen yeni değer eksik sayılır, aynı içerik sürüm artırmaz', async () => {
  const p = await createPlace();
  const q = await ok<Place>(editor, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: 1, name: `Yeni Ad ${run}`, tags: ['lakeside', 'forest'], sources: { '/tags': source() } });
  assert.equal(q.version, 2);
  assert.deepEqual(q.tags, ['forest', 'lakeside']);
  assert.equal(q.slug.startsWith('yeni-ad-'), true);
  assert.ok(q.blockers.some((b) => b.pointer === '/name' && b.code === 'source_required'));
  assert.equal(q.sources['/name'], undefined);
  const stale = await no(editor2, 'PATCH', `places/${p.id}`, { version: 1, name: 'Eski sürümle' });
  problem(stale, 409, 'version-conflict');
  assert.equal((stale.body as unknown as { currentVersion: number }).currentVersion, 2);
  const same = await ok<Place>(editor2, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: 2, name: `Yeni Ad ${run}` });
  assert.equal(same.version, 2);
  const cleared = await ok<Place>(editor, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: 2, tags: [] });
  assert.equal(cleared.sources['/tags'], undefined);
  const [log] = await audit('catalog.place.update', p.id);
  assert.equal(log?.actor_id, editor.id);
  assert.ok(log?.after !== null && '/tags' in (log?.after ?? {}));
  problem(await no(editor, 'PATCH', `places/${uuidv7()}`, { version: 1, name: 'Yok' }), 404, 'not-found');
  problem(await no(editor, 'GET', 'places/olmayan'), 404, 'not-found');
});

test('alt öğeler: ekle, düzenle, sil; sürüm ve sahiplik denetlenir (AZ-04)', async () => {
  const p = await createPlace();
  const other = await createPlace();
  const u = await ok<Item>(editor, 'POST', `places/${p.id}/units`, 'Unit', { name: 'Çadır alanı', unitType: 'tent_pitch', capacityAdults: 4, capacityChildren: 0, count: 10, source: source('onsite') }, 201);
  const u2 = await ok<Item>(editor, 'PATCH', `units/${u.id}`, 'Unit', { version: 1, count: 12 });
  assert.equal(u2.version, 2);
  problem(await no(editor, 'PATCH', `units/${u.id}`, { version: 1, count: 13 }), 409, 'version-conflict');
  problem(await no(editor, 'PATCH', `units/${uuidv7()}`, { version: 1, count: 13 }), 404, 'not-found');
  problem(await no(editor, 'POST', `places/${p.id}/units`, { name: 'x', unitType: 'tent_pitch', capacityAdults: 21, capacityChildren: 0, count: 1, source: source() }), 422, 'validation-failed', '/capacityAdults');

  const season = { subjectType: 'unit', subjectId: u.id, from: '2026-12-01', to: '2026-03-01', recurring: true, state: 'closed', source: 'phone', observedAt: now() };
  const s = await ok<Item>(editor, 'POST', `places/${p.id}/seasons`, 'Season', season, 201);
  problem(await no(editor, 'POST', `places/${other.id}/seasons`, season), 422, 'validation-failed', '/subjectId');
  problem(await no(editor, 'POST', `places/${p.id}/seasons`, { ...season, recurring: false }), 422, 'validation-failed', '/to');
  await ok(editor, 'PATCH', `seasons/${s.id}`, 'Season', { version: 1, state: 'open' });

  const c = await ok<Item>(editor, 'POST', `places/${p.id}/contact-channels`, 'ContactChannel', { type: 'website', value: 'https://tesis.example.test/', verifiedAt: now() }, 201);
  problem(await no(editor, 'POST', `places/${p.id}/contact-channels`, { type: 'website', value: 'https://tesis.example.test/' }), 422, 'validation-failed', '/value');
  problem(await no(editor, 'POST', `places/${p.id}/contact-channels`, { type: 'website', value: 'http://tesis.example.test/' }), 422, 'validation-failed', '/value');
  const c2 = await ok<Item>(editor, 'PATCH', `contact-channels/${c.id}`, 'ContactChannel', { version: 1, value: 'https://yeni.example.test/' });
  assert.equal(c2.verifiedAt, null, 'değeri değişen kanal yeniden doğrulanmalı');

  const e = await ok<Item>(editor, 'POST', `places/${p.id}/experiences`, 'Experience', { name: 'Göl turu', durationMin: 60, source: source() }, 201);
  await ok(editor, 'PATCH', `experiences/${e.id}`, 'Experience', { version: 1, minAge: 7 });
  await ok(editor, 'DELETE', `experiences/${e.id}?version=2`, null, undefined, 204);

  problem(await no(editor, 'DELETE', `units/${u.id}`), 422, 'validation-failed');
  await ok(editor, 'DELETE', `units/${u.id}?version=2`, null, undefined, 204);
  const seasons = await ok<{ items: Item[] }>(verifier, 'GET', `places/${p.id}/seasons`, null);
  assert.equal(seasons.items.length, 0, 'silinen ünitenin sezonu kalmaz');
  assert.equal((await ok<{ items: Item[] }>(verifier, 'GET', `places/${p.id}/units`, null)).items.length, 0);
});

test('fiyat gözlemi: yayımlanmamış üniteye girilir, geri çekilir; tutar ve tarih sınırı', async () => {
  const p = await createPlace();
  const other = await createPlace();
  const u = await ok<Item>(editor, 'POST', `places/${p.id}/units`, 'Unit', { name: 'Oda', unitType: 'room', capacityAdults: 2, capacityChildren: 0, count: 3, source: source() }, 201);
  const price = { subjectType: 'unit', subjectId: u.id, amountKurus: 350_000, basis: 'per_unit_night', dayType: 'weekend', validFrom: '2026-12-01', validTo: '2027-02-28', observedAt: now(), source: 'phone' };
  const a = await ok<{ id: string; subjectName: string }>(verifier, 'POST', `places/${p.id}/price-observations`, 'PriceObservation', price, 201);
  assert.equal(a.subjectName, 'Oda');
  problem(await no(editor, 'POST', `places/${other.id}/price-observations`, price), 422, 'validation-failed', '/subjectId');
  problem(await no(editor, 'POST', `places/${p.id}/price-observations`, { ...price, amountKurus: 0 }), 422, 'validation-failed', '/amountKurus');
  problem(await no(editor, 'POST', `places/${p.id}/price-observations`, { ...price, validTo: '2026-11-01' }), 422, 'validation-failed', '/validTo');
  problem(await no(editor, 'POST', `places/${p.id}/price-observations`, { ...price, subjectType: 'place', subjectId: p.id }), 422, 'validation-failed', '/basis');
  problem(await no(moderator, 'POST', `places/${p.id}/price-observations`, price), 403, 'forbidden');
  await ok(editor, 'POST', `places/${p.id}/price-observations`, 'PriceObservation', { ...price, dayType: 'weekday', amountKurus: 250_000 }, 201);
  await ok(editor, 'DELETE', `price-observations/${a.id}`, null, undefined, 204);
  const first = await ok<Page<{ id: string; retractedAt: string | null }>>(editor, 'GET', `places/${p.id}/price-observations?limit=1`, null);
  assert.ok(first.page.nextCursor);
  const second = await ok<Page<{ id: string; retractedAt: string | null }>>(editor, 'GET', `places/${p.id}/price-observations?limit=1&cursor=${encodeURIComponent(first.page.nextCursor)}`, null);
  assert.equal(second.items[0]?.id, a.id);
  assert.ok(second.items[0]?.retractedAt);
  // İmleç başka tesiste geçmez.
  problem(await no(editor, 'GET', `places/${other.id}/price-observations?cursor=${encodeURIComponent(first.page.nextCursor)}`), 422, 'validation-failed', '#/query/cursor');
});

test('belge: giren doğrulayamaz, unvan ve kanıt denetlenir, değişiklik doğrulamayı düşürür (ADM-02 AC1–AC3)', async () => {
  const p = await createPlace({}, both);
  const l = await ok<License>(both, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'tourism_operation', licenseNumber: `İŞL ${run} / 7`, holderName: 'Göl Turizm' });
  assert.equal(l.verificationStatus, 'unverified');
  problem(await no(both, 'PUT', `places/${p.id}/license`, { licenseType: 'other', licenseNumber: '1', holderName: 'x' }), 409, 'version-conflict');
  const ev = await evidence(p.id, verifier.id);
  const v = { outcome: 'verified', licenseType: 'tourism_operation', licenseNumber: `işl-${run}-7`, titleMatch: 'partial', queriedAt: now(), evidenceMediaId: ev, licenseVersion: l.version };
  problem(await no(both, 'POST', `places/${p.id}/license/verifications`, v), 403, 'four-eyes-violation');
  assert.equal((await audit('catalog.license.verify', p.id))[0]?.outcome, 'denied');
  problem(await no(editor, 'POST', `places/${p.id}/license/verifications`, v), 403, 'forbidden');
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, titleMatch: 'mismatch' }), 422, 'validation-failed', '/titleMatch');
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, licenseNumber: 'BASKA-1' }), 422, 'validation-failed', '/licenseNumber');
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, evidenceMediaId: await evidence(p.id, verifier.id, 'pending') }), 422, 'validation-failed', '/evidenceMediaId');
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, queriedAt: new Date(Date.now() - 9 * 86_400_000).toISOString() }), 422, 'validation-failed', '/queriedAt');
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, licenseVersion: 99 }), 409, 'version-conflict');
  await ok(verifier, 'POST', `places/${p.id}/license/verifications`, 'LicenseVerification', v, 201);
  const done = await ok<License>(verifier, 'GET', `places/${p.id}/license`, 'AdminLicense');
  assert.equal(done.verificationStatus, 'verified');
  const days = (iso: string | null): number => Math.round((Date.parse(iso ?? '') - Date.now()) / 86_400_000);
  assert.deepEqual([days(done.nextDueAt), days(done.expiresAt)], [150, 180]);
  problem(await no(verifier, 'POST', `places/${p.id}/license/verifications`, { ...v, licenseVersion: done.version }), 422, 'validation-failed', '/evidenceMediaId');
  // Aynı bilgiyle kaydetmek doğrulamayı düşürmez; değişiklik düşürür, yayındaki belge `live` kalır.
  const again = await ok<License>(both, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'tourism_operation', licenseNumber: `İŞL ${run} / 7`, holderName: 'Göl Turizm', version: done.version });
  assert.equal(again.verificationStatus, 'verified');
  const changed = await ok<License>(both, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'tourism_operation', licenseNumber: `İŞL ${run} / 8`, holderName: 'Göl Turizm', version: done.version });
  assert.equal(changed.verificationStatus, 'unverified');
  assert.equal(changed.live?.licenseNumber, `İŞL ${run} / 7`);
  const history = await ok<{ items: Record<string, unknown>[] }>(boss, 'GET', `places/${p.id}/license/verifications`, null);
  assert.equal(history.items.length, 1);
  assert.deepEqual(validate('#/components/schemas/LicenseVerification', { ...history.items[0] }), []);
  // Belge yalnız konaklamada.
  const food = await createPlace({ category: 'food', subtype: 'cafe' });
  problem(await no(editor, 'PUT', `places/${food.id}/license`, { licenseType: 'other', licenseNumber: '1', holderName: 'x' }), 409, 'invalid-state');
  problem(await no(editor, 'GET', `places/${food.id}/license`), 404, 'not-found');
});

test('belge dört gözü: bilgiyi yazan herkes tutulur; son yazan başkası olsa da ilk yazan doğrulayamaz (BUS-01, AZ-05, G-110)', async () => {
  const p = await ready();
  const first = await ok<License>(both, 'GET', `places/${p.id}/license`, 'AdminLicense');
  // İki rolü olan kişi numarayı yazar, başka bir editör unvanı düzeltir: son yazan artık o editördür.
  const mine = await ok<License>(both, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'simple_accommodation', licenseNumber: `54-GOZ-${run}`, holderName: 'Deneme Turizm Ltd.', version: first.version });
  const l = await ok<License>(editor, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'simple_accommodation', licenseNumber: `54-GOZ-${run}`, holderName: 'Deneme Turizm A.Ş.', version: mine.version });
  assert.ok(l.editorIds.includes(both.id) && l.editorIds.includes(editor.id), JSON.stringify(l.editorIds));
  const v = { outcome: 'verified', licenseType: 'simple_accommodation', licenseNumber: l.licenseNumber, titleMatch: 'exact', queriedAt: now(), evidenceMediaId: await evidence(p.id, verifier.id), licenseVersion: l.version };
  problem(await no(both, 'POST', `places/${p.id}/license/verifications`, v), 403, 'four-eyes-violation');
  assert.equal((await ok<License>(verifier, 'GET', `places/${p.id}/license`, 'AdminLicense')).verificationStatus, 'unverified');
  await ok(verifier, 'POST', `places/${p.id}/license/verifications`, 'LicenseVerification', v, 201);
  // Doğrulanan bilgi değişince liste yeniden başlar: önceki dönemin yazarı bu kez doğrulayabilir.
  const done = await ok<License>(verifier, 'GET', `places/${p.id}/license`, 'AdminLicense');
  const next = await ok<License>(editor, 'PUT', `places/${p.id}/license`, 'AdminLicense', { licenseType: 'simple_accommodation', licenseNumber: `54-GOZ2-${run}`, holderName: 'Deneme Turizm A.Ş.', version: done.version });
  assert.deepEqual(next.editorIds, [editor.id]);
  await ok(both, 'POST', `places/${p.id}/license/verifications`, 'LicenseVerification', { ...v, licenseNumber: next.licenseNumber, evidenceMediaId: await evidence(p.id, both.id), licenseVersion: next.version }, 201);
});

test('gönder ve onayla: eksikle 422, gönderen ve düzenleyen onaylayamaz, belge doğrulanmadan onay yok (ADM-02 AC3, İL-01)', async () => {
  const draft = await createPlace();
  const missing = await no(editor, 'POST', `places/${draft.id}/revisions`, { kind: 'publish', placeVersion: 1 });
  problem(missing, 422, 'publish-preconditions-failed', '/units');
  assert.equal(missing.body.errors?.length, 3);

  const p = await ready();
  assert.deepEqual(p.blockers, [{ pointer: '/license/verificationStatus', code: 'license_unverified', stage: 'approve' }]);
  // Çift rollü kişi küçük bir düzenleme yapıyor: artık onaylayamaz.
  const edited = await ok<Place>(both, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: p.version, capacityTotal: 24, sources: { '/capacityTotal': source() } });
  problem(await no(editor, 'POST', `places/${p.id}/revisions`, { kind: 'publish', placeVersion: p.version }), 409, 'version-conflict');
  problem(await no(editor, 'POST', `places/${p.id}/revisions`, { kind: 'update', placeVersion: edited.version }), 409, 'invalid-state');
  const r = await submit(edited);
  assert.equal(r.status, 'pending');
  assert.equal(r.placeStatus, 'in_review');
  assert.equal(r.decision.reason, 'role');
  assert.ok(r.diff.some((d) => d.pointer === '/name' && d.before === null));
  problem(await no(editor, 'POST', `places/${p.id}/revisions`, { kind: 'publish', placeVersion: edited.version }), 409, 'invalid-state');
  problem(await no(editor, 'POST', `revisions/${r.id}/approve`, { revisionVersion: 1 }), 403, 'forbidden');
  problem(await no(both, 'POST', `revisions/${r.id}/approve`, { revisionVersion: 1 }), 403, 'four-eyes-violation');
  assert.equal((await audit('catalog.revision.approve', r.id))[0]?.outcome, 'denied');
  assert.equal((await ok<Revision>(both, 'GET', `revisions/${r.id}`, 'Revision')).decision.reason, 'own_edit');
  const early = await no(verifier, 'POST', `revisions/${r.id}/approve`, { revisionVersion: 1 });
  problem(early, 422, 'publish-preconditions-failed', '/license/verificationStatus');
  await verifyLicense(edited);
  problem(await no(verifier, 'POST', `revisions/${r.id}/approve`, { revisionVersion: 7 }), 409, 'version-conflict');
  const done = await approve(r);
  assert.equal(done.status, 'approved');
  const live = await place(p.id);
  assert.equal(live.status, 'published');
  assert.equal(live.hasUnpublishedChanges, false);
  assert.equal(live.publishedRevisionId, r.id);
  assert.deepEqual((await events(p.id)).map((e) => e.event_type), ['place.published']);
  const [row] = await asOwner<{ slug: string; units: string; links: string }>(
    `SELECT p.slug, (SELECT count(*) FROM catalog.unit u WHERE u.place_id = p.id AND u.status = 'active')::text AS units,
            (SELECT count(*) FROM catalog.contact_channel c WHERE c.place_id = p.id AND c.status = 'active')::text AS links FROM catalog.place p WHERE p.id = $1 AND p.status = 'published'`, [p.id]);
  // Gizli bölgedeki tesis sitede görünmez; satır yine yayımlanmıştır.
  assert.deepEqual([row?.slug, row?.units, row?.links], [live.slug, '1', '1']);
  problem(await no(verifier, 'POST', `revisions/${r.id}/approve`, { revisionVersion: done.version }), 409, 'invalid-state');
});

test('onay gönderilen sürümü onaylar: arada taslak değişirse 409 ve revizyon geçersiz (ADM-02 AC4, BUS-02)', async () => {
  const p = await ready();
  await verifyLicense(p);
  const r = await submit(await place(p.id));
  const current = await place(p.id);
  await ok(editor, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: current.version, description: 'Onaydan önce sızan metin', sources: { '/description': source() } });
  problem(await no(verifier, 'POST', `revisions/${r.id}/approve`, { revisionVersion: r.version }), 409, 'version-conflict');
  assert.equal((await ok<Revision>(verifier, 'GET', `revisions/${r.id}`, 'Revision')).status, 'stale');
  const after = await place(p.id);
  assert.equal(after.status, 'draft');
  assert.equal(after.pendingRevisionId, null);
  assert.equal((await approve(await submit(after))).status, 'approved');
});

test('red ve geri çekme: gerekçe zorunlu, yalnız gönderen geri çeker', async () => {
  const p = await ready();
  const r = await submit(p);
  problem(await no(verifier, 'POST', `revisions/${r.id}/reject`, { revisionVersion: 1, reason: '  ' }), 422, 'validation-failed', '/reason');
  const rejected = await ok<Revision & { decisionNote: string }>(verifier, 'POST', `revisions/${r.id}/reject`, 'Revision', { revisionVersion: 1, reason: 'Kapasite yanlış.' });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.decisionNote, 'Kapasite yanlış.');
  const back = await place(p.id);
  assert.equal(back.status, 'draft');
  const r2 = await submit(back);
  problem(await no(editor2, 'POST', `revisions/${r2.id}/withdraw`, { revisionVersion: 1 }), 403, 'forbidden');
  assert.equal((await ok<Revision>(editor, 'POST', `revisions/${r2.id}/withdraw`, 'Revision', { revisionVersion: 1 })).status, 'withdrawn');
  const list = await ok<Page<Revision>>(verifier, 'GET', `revisions?placeId=${p.id}&limit=1`, null);
  assert.equal(list.items[0]?.id, r2.id);
  assert.ok(list.page.nextCursor);
  const more = await ok<Page<Revision>>(verifier, 'GET', `revisions?placeId=${p.id}&limit=1&cursor=${encodeURIComponent(list.page.nextCursor)}`, null);
  assert.deepEqual([more.items[0]?.id, more.page.nextCursor], [r.id, null]);
});

test('yayındaki tesis: değişiklik onaylanana kadar sitede eski veri; konum değişince olay; kaldırılan ünite arşivlenir', async () => {
  const p = await published();
  const u = (await ok<{ items: Item[] }>(editor, 'GET', `places/${p.id}/units`, null)).items[0] as Item;
  const q = await ok<Place>(editor, 'PATCH', `places/${p.id}`, 'AdminPlace', { version: p.version, name: `Değişen Ad ${run}`, location: { lat: 40.71, lon: 30.21 }, sources: { '/name': source(), '/location': source() } });
  assert.equal(q.hasUnpublishedChanges, true);
  assert.equal(q.slug, p.slug, 'yayımlanmış adres değişmez');
  await ok(editor, 'POST', `places/${p.id}/units`, 'Unit', { name: 'Yeni ünite', unitType: 'room', capacityAdults: 2, capacityChildren: 0, count: 1, source: source() }, 201);
  await ok(editor, 'DELETE', `units/${u.id}?version=${u.version}`, null, undefined, 204);
  const [before] = await asOwner<{ name: string }>('SELECT name FROM catalog.place WHERE id = $1', [p.id]);
  assert.equal(before?.name, p.name);
  const r = await submit(await place(p.id), 'update');
  assert.ok(r.diff.some((d) => d.pointer === '/name' && d.before === p.name));
  assert.ok(r.diff.some((d) => d.pointer === `/units/${u.id}` && d.after === null));
  await approve(r);
  const [after] = await asOwner<{ name: string }>('SELECT name FROM catalog.place WHERE id = $1', [p.id]);
  assert.equal(after?.name, `Değişen Ad ${run}`);
  assert.deepEqual((await events(p.id)).map((e) => e.event_type), ['place.published', 'place.location_changed']);
  const units = await asOwner<{ name: string; status: string }>('SELECT name, status FROM catalog.unit WHERE place_id = $1 ORDER BY name', [p.id]);
  assert.deepEqual(units.map((x) => `${x.name} ${x.status}`), ['Göl bungalovu archived', 'Yeni ünite active']);
});

test('yayından kaldırma tek kişiyle, yeniden yayın dört gözle; geçersiz belge yayından düşürür (ADM-06 AC2)', async () => {
  const p = await published();
  problem(await no(editor, 'POST', `places/${p.id}/suspend`, { reason: 'closed' }), 403, 'forbidden');
  const s = await ok<Place>(moderator, 'POST', `places/${p.id}/suspend`, 'AdminPlace', { reason: 'official_notice', note: 'Bakanlık yazısı' });
  assert.deepEqual([s.status, s.suspensionReason], ['suspended', 'official_notice']);
  // Bilgiyi son değiştiren editördür; onay, doğrulama ve askı onun adına yeni saat yazdırmaz.
  assert.deepEqual([s.updatedBy, s.updatedAt], [editor.id, p.updatedAt]);
  assert.deepEqual((await events(p.id)).at(-1), { event_type: 'place.unpublished', payload: { placeId: p.id, reason: 'official_notice' } });
  problem(await no(moderator, 'POST', `places/${p.id}/suspend`, { reason: 'closed' }), 409, 'invalid-state');
  await approve(await submit(s, 'republish'));
  assert.equal((await place(p.id)).status, 'published');
  // İki rolü olan kişi yayından kaldırabilir ama kendi gönderdiği yeniden yayını onaylayamaz (BUS-01).
  const down1 = await ok<Place>(both, 'POST', `places/${p.id}/suspend`, 'AdminPlace', { reason: 'closed' });
  const again = await submit(down1, 'republish', both);
  problem(await no(both, 'POST', `revisions/${again.id}/approve`, { revisionVersion: again.version }), 403, 'four-eyes-violation');
  assert.equal((await place(p.id)).status, 'suspended');
  await approve(again);

  const l = await ok<License>(verifier, 'GET', `places/${p.id}/license`, 'AdminLicense');
  await ok(verifier, 'POST', `places/${p.id}/license/verifications`, 'LicenseVerification', {
    outcome: 'invalid', licenseType: 'simple_accommodation', licenseNumber: l.licenseNumber, titleMatch: 'mismatch', queriedAt: now(), evidenceMediaId: await evidence(p.id, verifier.id), notes: 'Kayıt iptal.', licenseVersion: l.version,
  }, 201);
  const down = await place(p.id);
  assert.deepEqual([down.status, down.suspensionReason, down.license?.verificationStatus], ['suspended', 'license_invalid', 'invalid']);
  assert.deepEqual((await events(p.id)).at(-1)?.payload, { placeId: p.id, reason: 'license_invalid' });
  problem(await no(verifier, 'POST', `places/${p.id}/archive`, { reason: 'Kapandı', placeVersion: 99 }), 409, 'version-conflict');
  const a = await ok<Place>(verifier, 'POST', `places/${p.id}/archive`, 'AdminPlace', { reason: 'Kapandı', placeVersion: down.version });
  assert.equal(a.status, 'archived');
  problem(await no(editor, 'PATCH', `places/${p.id}`, { version: a.version, name: 'Olmaz' }), 409, 'invalid-state');
});

test('listeler: arama Türkçe harfe duyarsız, süzgeç, sıralama ve imleç; belge listesi (A-02, A-05)', async (t) => {
  const names = ['Çınaraltı', 'Aliağa Işık', 'Zeytinlik'].map((n) => `${n} ${run}`);
  for (const name of names) await createPlace({ name });
  const find = (qs: string) => ok<Page<Place>>(editor, 'GET', `places?regionId=${region}&${qs}`, null);
  assert.deepEqual((await find(`q=${encodeURIComponent('CINARALTI')}`)).items.map((x) => x.name), [names[0]]);
  assert.deepEqual((await find(`q=${encodeURIComponent('isik')}`)).items.map((x) => x.name), [names[1]]);
  assert.equal((await find(`q=${encodeURIComponent('%%')}`)).items.length, 0, 'joker karakter düz metindir');
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<Place> = await find(`sort=name&limit=5${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
    for (const x of page.items) assert.deepEqual(validate('#/components/schemas/AdminPlace', { ...x }), []);
    seen.push(...page.items.map((x) => x.id));
    cursor = page.page.nextCursor;
  } while (cursor !== null);
  assert.equal(new Set(seen).size, seen.length);
  const [n] = await asOwner<{ n: string }>(`SELECT count(*)::text AS n FROM catalog.place WHERE region_id = $1 AND status <> 'archived'`, [region]);
  assert.equal(String(seen.length), n?.n);
  assert.ok((await find('status=archived')).items.every((x) => x.status === 'archived'));
  assert.ok((await find('license=missing&limit=100')).items.every((x) => x.license === null));
  problem(await no(editor, 'GET', 'places?status=yok'), 422, 'validation-failed', '#/query/status');
  problem(await no(editor, 'GET', 'places?q=a'), 422, 'validation-failed', '#/query/q');
  problem(await no(editor, 'GET', 'places?cursor=bozuk'), 422, 'validation-failed', '#/query/cursor');
  problem(await no(editor, 'GET', 'places?limit=500'), 422, 'validation-failed', '#/query/limit');

  // Süresi yaklaşan belge.
  const p = await published({ name: `Süresi Yakın ${run}` });
  // Belge 155 gün eskitilir, sonunda geri alınır: `license-expiry` testi aynı veritabanında süresi gelen belgeleri sayar.
  const age = (days: number) => asOwner(
    `UPDATE catalog.license SET verified_at = verified_at - $2 * interval '1 day', next_due_at = next_due_at - $2 * interval '1 day', expires_at = expires_at - $2 * interval '1 day'
      WHERE place_id = $1 AND superseded_at IS NULL`, [p.id, days]);
  t.after(() => age(-155));
  await age(155);
  const due = await ok<Page<{ placeId: string; status: string }>>(verifier, 'GET', `licenses?status=due_soon&q=${encodeURIComponent(`süresi yakın ${run}`)}`, null);
  assert.deepEqual(due.items.map((x) => [x.placeId, x.status]), [[p.id, 'due_soon']]);
  assert.deepEqual(validate('#/components/schemas/LicenseListItem', { ...due.items[0] }), []);
  assert.equal((await place(p.id)).freshness, 'overdue');
  const ids: string[] = [];
  cursor = null;
  do {
    const page: Page<{ placeId: string }> = await ok(verifier, 'GET', `licenses?limit=7${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`, null);
    ids.push(...page.items.map((x) => x.placeId));
    cursor = page.page.nextCursor;
  } while (cursor !== null);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes(p.id));
});

interface Task { placeId: string; placeName: string; placeStatus: string; regionId: string; field: string; state: string; hardRule: boolean; hardDeadlineAt: string | null; recordCount: number; refreshedInDraft: boolean; dueAt: string }
interface Summary { overdue: number; dueSoon: number; items: { regionId: string; field: string; overdue: number; dueSoon: number }[] }

test('tazelik panosu: süzgeç, sayfa, özet ve genel bakış aynı satırları sayar; onaylanan yenileme satırı düşürür (ADM-04, A-09)', async () => {
  const name = `Tazelik Evi ${run}`;
  const p = await published({ name });
  const [u] = (await ok<{ items: Item[] }>(editor, 'GET', `places/${p.id}/units`, null)).items;
  const tasks = (query = '', who = editor) => ok<Page<Task>>(who, 'GET', `freshness-tasks?regionId=${region}${query}`, null);
  const mine = async (query = '') => (await tasks(`&limit=100&q=${encodeURIComponent(name)}${query}`)).items;
  assert.deepEqual(await mine(), [], 'yeni onaylanan tesiste kontrol yok');

  // Fiyat 40 gün önce görülmüş (5 gün kaldı), telefon 181 gün önce doğrulanmış (1 gün geçti).
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  await ok(editor, 'POST', `places/${p.id}/price-observations`, 'PriceObservation',
    { subjectType: 'unit', subjectId: u?.id, amountKurus: 350_000, basis: 'per_unit_night', dayType: 'any', validFrom: '2026-12-01', validTo: '2027-12-01', observedAt: daysAgo(40), source: 'phone' }, 201);
  await asOwner(`UPDATE catalog.contact_channel SET verified_at = now() - interval '181 days' WHERE place_id = $1`, [p.id]);
  const rows = await mine();
  assert.deepEqual(rows.map((x) => [x.field, x.state, x.recordCount, x.hardRule, x.hardDeadlineAt !== null, x.placeName, x.placeStatus]), [
    ['contact', 'overdue', 1, false, false, name, 'published'], ['price', 'due_soon', 1, true, true, name, 'published'],
  ]);
  for (const x of rows) assert.deepEqual(validate('#/components/schemas/FreshnessTask', { ...x }), []);
  assert.equal((await place(p.id)).freshness, 'overdue');
  assert.deepEqual((await mine('&field=price')).map((x) => x.field), ['price']);
  assert.deepEqual((await mine('&state=overdue')).map((x) => x.field), ['contact']);
  assert.deepEqual(await mine('&field=license'), []);

  // Sayfa: her satır bir kez, süre sırasında; imleç başka süzgeçle kullanılamaz.
  const seen: Task[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<Task> = await tasks(`&limit=1${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`);
    seen.push(...page.items);
    if (cursor === null && page.page.nextCursor !== null) problem(await no(editor, 'GET', `freshness-tasks?state=overdue&cursor=${encodeURIComponent(page.page.nextCursor)}`), 422, 'validation-failed', '#/query/cursor');
    cursor = page.page.nextCursor;
  } while (cursor !== null);
  assert.ok(seen.length >= 2);
  assert.equal(new Set(seen.map((x) => `${x.placeId}/${x.field}`)).size, seen.length);
  assert.deepEqual(seen.map((x) => x.dueAt), seen.map((x) => x.dueAt).sort());

  const summary = await ok<Summary>(boss, 'GET', 'freshness-tasks/summary', 'FreshnessSummary');
  const here = summary.items.filter((x) => x.regionId === region);
  assert.equal(here.reduce((n, x) => n + x.overdue, 0), seen.filter((x) => x.state === 'overdue').length);
  assert.equal(here.reduce((n, x) => n + x.dueSoon, 0), seen.filter((x) => x.state === 'due_soon').length);
  assert.equal(summary.overdue, summary.items.reduce((n, x) => n + x.overdue, 0));
  assert.equal((await ok<{ freshness: { overdue: number } }>(boss, 'GET', 'overview', 'AdminOverview')).freshness.overdue, summary.overdue);

  // Taslakta yenilenen bilgi sitede hâlâ eskidir: satır onaya kadar kalır.
  const [channel] = (await ok<{ items: Item[] }>(editor, 'GET', `places/${p.id}/contact-channels`, null)).items;
  assert.ok(channel);
  await ok(editor, 'PATCH', `contact-channels/${channel.id}`, 'ContactChannel', { version: channel.version, verifiedAt: now() });
  assert.deepEqual((await mine('&field=contact')).map((x) => [x.state, x.refreshedInDraft]), [['overdue', true]]);
  await approve(await submit(await place(p.id), 'update'));
  assert.deepEqual((await mine()).map((x) => x.field), ['price']);

  for (const who of [moderator, support]) {
    problem(await no(who, 'GET', 'freshness-tasks'), 403, 'forbidden');
    problem(await no(who, 'GET', 'freshness-tasks/summary'), 403, 'forbidden');
  }
  problem(await no(editor, 'GET', 'freshness-tasks?state=fresh'), 422, 'validation-failed', '#/query/state');
  problem(await no(editor, 'GET', 'freshness-tasks?field=name'), 422, 'validation-failed', '#/query/field');
  problem(await no(editor, 'GET', 'freshness-tasks?regionId=x'), 422, 'validation-failed', '#/query/regionId');
  problem(await no(editor, 'GET', 'freshness-tasks?q=a'), 422, 'validation-failed', '#/query/q');
});

test('fotoğraf gözden geçirmesi: yalnız editör ve doğrulayıcı; süre bir yıl uzar, kişi ve sayı denetim kaydında (ADM-04, AZ-05, LOG-01)', async () => {
  const p = await published({ name: `Fotoğraflı Ev ${run}` });
  problem(await no(editor, 'POST', `places/${p.id}/photo-review`), 409, 'invalid-state');
  const photo = await evidence(p.id, editor.id, 'waiting');
  await asOwner(
    `UPDATE media.media SET kind = 'place_photo', rights_source = 'own', state = 'clean', final_key = 'm/' || id::text, final_prefix = 'public', sniffed_mime = 'image/png', width = 800, height = 600,
       exif_stripped = true, scanned_at = now(), processed_at = now(), review_due_at = now() - interval '3 days' WHERE id = $1`, [photo]);
  await asOwner(`INSERT INTO catalog.place_media (place_id, media_id, sort_order, is_cover, alt_text, added_by_admin_id) VALUES ($1, $2, 0, true, 'Göl', $3)`, [p.id, photo, editor.id]);
  const rows = async () => (await ok<Page<Task>>(editor, 'GET', `freshness-tasks?field=photo&regionId=${region}&limit=100`, null)).items.filter((x) => x.placeId === p.id);
  assert.deepEqual((await rows()).map((x) => [x.state, x.hardDeadlineAt]), [['overdue', null]]);

  for (const who of [moderator, boss, support]) problem(await no(who, 'POST', `places/${p.id}/photo-review`), 403, 'forbidden');
  problem(await no(editor, 'POST', `places/${uuidv7()}/photo-review`), 404, 'not-found');
  assert.equal((await rows()).length, 1);

  assert.deepEqual(await ok(verifier, 'POST', `places/${p.id}/photo-review`, null), { reviewed: 1 });
  assert.deepEqual(await rows(), []);
  const { items } = await ok<{ items: { id: string; reviewDueAt: string | null }[] }>(editor, 'GET', `places/${p.id}/media`, null);
  const due = items.find((x) => x.id === photo)?.reviewDueAt;
  assert.ok(due && Math.abs(Date.parse(due) - Date.now() - 365 * 86_400_000) < 60_000, String(due));
  assert.deepEqual((await audit('catalog.photo.review', p.id)).filter((a) => a.outcome === 'success').map((a) => [a.actor_id, a.after]), [[verifier.id, { photos: 1 }]]);
});

test('aynı anda iki onay: yalnız biri geçer (BUS-04)', async () => {
  const p = await ready();
  await verifyLicense(p);
  const r = await submit(await place(p.id));
  const second = await person(`ver2`, 'ops_verifier');
  const queue = async () => (await ok<{ revisions: { pending: number; oldestSubmittedAt: string | null } }>(second, 'GET', 'overview', 'AdminOverview')).revisions;
  const before = await queue();
  assert.ok(before.pending >= 1 && before.oldestSubmittedAt !== null);
  const [a, b] = await Promise.all([verifier, second].map((w) => no(w, 'POST', `revisions/${r.id}/approve`, { revisionVersion: r.version })));
  assert.deepEqual([a?.status, b?.status].sort(), [200, 409]);
  assert.equal((await queue()).pending, before.pending - 1);
  assert.equal((await events(p.id)).filter((e) => e.event_type === 'place.published').length, 1);
});

test('tesisin denetim kaydı: revizyon, belge ve fiyat işlemleri dahil; kişi yalnız kendi kaydını görür (A-03, AZ-04)', async () => {
  const p = await published();
  const other = await createPlace({ name: `Öteki Tesis ${run}` });
  const [u] = (await ok<{ items: Item[] }>(editor, 'GET', `places/${p.id}/units`, null)).items;
  await ok(editor, 'POST', `places/${p.id}/price-observations`, 'PriceObservation',
    { subjectType: 'unit', subjectId: u?.id, amountKurus: 350_000, basis: 'per_unit_night', dayType: 'any', validFrom: '2026-12-01', validTo: '2027-02-28', observedAt: now(), source: 'phone' }, 201);
  const range = `from=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`;
  const read = async (who: Who, path: string, id: string): Promise<Set<string>> =>
    new Set((await ok<Page<{ action: string }>>(who, 'GET', `${path}?${range}&limit=100&placeId=${id}`, null)).items.map((x) => x.action));
  const all = await read(boss, 'audit-logs', p.id);
  for (const a of ['catalog.place.create', 'catalog.license.verify', 'catalog.revision.submit', 'catalog.revision.approve', 'catalog.price.create']) assert.ok(all.has(a), a);
  const mine = await read(verifier, 'me/audit-logs', p.id);
  assert.ok(mine.has('catalog.revision.approve') && !mine.has('catalog.revision.submit'));
  assert.deepEqual([...(await read(boss, 'audit-logs', other.id))], ['catalog.place.create']);
  problem(await no(boss, 'GET', `audit-logs?${range}&placeId=x`), 422, 'validation-failed', '#/query/placeId');
});
