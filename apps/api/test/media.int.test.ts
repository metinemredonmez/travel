// Medya uçtan uca (ADM-03; A-07; 0072; 43-openapi-admin.yaml): bilet → karantina → tamamlama → tarama → panel önizlemesi.
// Dosya taranmadan sunulmaz (FIL-01), çözme ayrı süreçte (FIL-02), kanıt kişiye bağlı 60 saniyelik biletle ve kayıtla iner
// (FIL-04, LOG-01), başkasının kimliği 404 (AZ-04), tür ile rol eşleşmesi sunucuda (AZ-01). Gerçek PostgreSQL + Valkey;
// dosyalar testin geçici dizininde; dışarıya istek yok.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { MediaImageProcessor } from '../src/modules/media/image-processor.js';
import { MediaProcessHandler } from '../src/modules/media/media-process.handler.js';
import { FileMediaStore, newQuarantineKey, variantKeyOf } from '../src/modules/media/media-store.js';
import { MediaSweepHandler } from '../src/modules/media/media-sweep.handler.js';
import { MediaTickets, mediaTicketKey } from '../src/modules/media/media-tickets.js';
import { AuditRecorder } from '../src/platform/audit.js';
import { loadWorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import type { JobPublisher } from '../src/platform/worker/bull.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { CSRF_HEADER } from '../src/platform/csrf.js';
import { type Account, ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const PEPPER = 'test-only-admin-pepper-0123456789abcdefgh';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let workerApp: INestApplicationContext | undefined;
let workerDb: ReturnType<typeof createDatabase>;
let store: FileMediaStore;
let processor: MediaProcessHandler;
let sweeper: MediaSweepHandler;
let requeued: { mediaId: string; jobId: string }[] = [];
let root = '';
let base = '';
let region = '';
let district = '';
interface Who { account: Account; client: Client; id: string }
let editor: Who;
let editor2: Who;
let verifier: Who;
let verifier2: Who;
let moderator: Who;
let boss: Who;

interface Media {
  id: string; placeId: string; placeName: string; kind: string; storage: string; contentType: string; sizeBytes: number; scanState: string; rejectionReason: string | null;
  rights: { source: string; permissionDocumentMediaId: string | null; credit: string | null } | null; alt: string | null; sortOrder: number | null; uploadedBy: string;
  width: number | null; height: number | null; exifStripped: boolean; published: boolean; version: number;
}
interface Ticket { mediaId: string; uploadUrl: string; requiredHeaders: Record<string, string>; expiresAt: string }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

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
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  if (status !== 204) assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (who: Who, method: string, path: string, body?: unknown): Promise<Res<Problem>> => call<Problem>(method, `/admin/v1/${path}`, who.client, body);
const cookies = (who: Who): string => [...who.client.jar].map(([k, v]) => `${k}=${v}`).join('; ');

async function newPlace(): Promise<string> {
  const source = { source: 'phone', observedAt: new Date(Date.now() - 60_000).toISOString() };
  const p = await ok<{ id: string }>(editor, 'POST', 'places', 'AdminPlace', {
    regionId: region, category: 'poi', subtype, name: `Medya Deneme ${run} ${++seq}`, location: { lat: 40.7, lon: 30.2 }, districtId: district,
    sources: { '/name': source, '/location': source, '/district': source },
  }, 201);
  return p.id;
}
let seq = 0;
let subtype = '';

const image = (format: 'jpeg' | 'png' | 'webp' = 'jpeg', width = 64, height = 48): Promise<Buffer> =>
  sharp({ create: { width, height, channels: 3, background: { r: (seq * 37) % 255, g: 90, b: 160 } } })
    .withExif({ IFD0: { Make: 'GizliMarka' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 42/1 0/1' } })
    .toFormat(format)
    .toBuffer();
async function* one(b: Uint8Array): AsyncGenerator<Uint8Array> {
  yield await Promise.resolve(b);
}
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const describe = (placeId: string, bytes: Buffer, over: Record<string, unknown> = {}) => ({
  kind: 'place_photo', placeId, contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes), rights: { source: 'own', credit: 'Foto: Deneme Ekibi' }, ...over,
});
const evidenceOf = (placeId: string, bytes: Buffer, kind = 'license_evidence') => ({ kind, placeId, contentType: 'image/jpeg', sizeBytes: bytes.length, sha256: sha(bytes) });

async function put(who: Who, url: string, body: Buffer, headers: Record<string, string>): Promise<{ status: number; body: Problem }> {
  const r = await fetch(`${base}${url}`, {
    method: 'PUT',
    headers: { origin: ADMIN_ORIGIN, cookie: cookies(who), [CSRF_HEADER]: who.client.csrf ?? '', ...headers },
    body: new Uint8Array(body),
  });
  const text = await r.text();
  return { status: r.status, body: (text === '' ? {} : JSON.parse(text)) as Problem };
}
async function upload(who: Who, body: ReturnType<typeof evidenceOf>, bytes: Buffer): Promise<Media> {
  const t = await ok<Ticket>(who, 'POST', 'media/uploads', 'UploadTicket', body, 201);
  const sent = await put(who, t.uploadUrl, bytes, t.requiredHeaders);
  assert.equal(sent.status, 204, JSON.stringify(sent.body));
  return ok<Media>(who, 'POST', `media/${t.mediaId}/complete`, 'AdminMedia', undefined, 202);
}
const scan = (mediaId: string, isFinalAttempt = false): Promise<void> => processor.handle({ mediaId }, { isFinalAttempt, signal: new AbortController().signal });
const media = (id: string, who = editor): Promise<Media> => ok<Media>(who, 'GET', `media/${id}`, 'AdminMedia');
const audit = (action: string, objectId: string) =>
  asOwner<{ actor_kind: string; actor_id: string | null; outcome: string; reason: string | null; after: Record<string, unknown> | null }>(
    'SELECT actor_kind, actor_id, outcome, reason, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id DESC', [action, objectId]);
const row = async (id: string) => {
  const [r] = await asOwner<{ state: string; quarantine_key: string; final_key: string | null; final_prefix: string | null; deleted_at: Date | null; files_removed_at: Date | null }>(
    'SELECT state, quarantine_key, final_key, final_prefix, deleted_at, files_removed_at FROM media.media WHERE id = $1', [id]);
  assert.ok(r);
  return r;
};
const photosOf = async (placeId: string) => {
  const [r] = await asOwner<{ photos: { mediaId: string; alt: string | null; credit: string | null; sortOrder: number }[]; version: number }>(
    `SELECT document -> 'photos' AS photos, version FROM catalog.place_draft WHERE place_id = $1`, [placeId]);
  assert.ok(r);
  return r;
};

before(async () => {
  await migrateTestDb();
  root = await mkdtemp(join(tmpdir(), 'travel-media-int-'));
  useTestEnv({ MEDIA_STORE_DIR: root });
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-med-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: PEPPER,
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-upload', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  const [r] = await asOwner<{ id: string }>(
    `INSERT INTO catalog.region (slug, name, status, centroid, boundary)
     VALUES ($1, $2, 'hidden', ST_SetSRID(ST_MakePoint(30.2, 40.7), 4326)::geography, ST_Multi(ST_MakeEnvelope(30.0, 40.5, 30.4, 40.9, 4326))::geography) RETURNING id`,
    [`medya-${run}`, `Medya Bölgesi ${run}`]);
  region = r?.id ?? '';
  const [d] = await asOwner<{ id: string }>('SELECT id FROM geo.v_district ORDER BY id LIMIT 1');
  const [s] = await asOwner<{ code: string }>(`SELECT code FROM catalog.subtype WHERE category = 'poi' AND status = 'active' ORDER BY code LIMIT 1`);
  if (d === undefined || s === undefined) throw new Error('İlçe ve alt tür verisi gerekli');
  district = d.id;
  subtype = s.code;

  const config = loadWorkerConfig();
  assert.equal(config.mediaStoreDir, root);
  workerDb = createDatabase(config.databaseUrl, 'worker');
  store = new FileMediaStore(root, 0);
  const publisher: JobPublisher = {
    add: (queue, _name, data, opts) => {
      if (queue === 'media-process') requeued.push({ mediaId: (data as { mediaId: string }).mediaId, jobId: opts.jobId });
      return Promise.resolve();
    },
  };
  processor = new MediaProcessHandler(workerDb.db, store, new MediaImageProcessor(), new AuditRecorder(), new JobRegistry());
  sweeper = new MediaSweepHandler(workerDb.db, store, publisher, new JobRegistry());

  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  editor = await person('med-ed', 'ops_editor');
  editor2 = await person('med-ed2', 'ops_editor');
  verifier = await person('med-ver', 'ops_verifier');
  verifier2 = await person('med-ver2', 'ops_verifier');
  moderator = await person('med-mod', 'moderator');
  boss = await person('med-yon', 'admin');
});

after(async () => {
  await workerApp?.close();
  await app?.close();
  // Bu testin bıraktığı medya olayları sonraki testlerin worker'ına kalmasın; dizin siliniyor.
  await asOwner(`UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL AND event_type = 'media.uploaded'`).catch(() => undefined);
  await asOwner(`DELETE FROM catalog.place_media WHERE place_id IN (SELECT id FROM catalog.place WHERE region_id = $1)`, [region]).catch(() => undefined);
  await asOwner(`UPDATE media.media SET deleted_at = coalesce(deleted_at, now()), files_removed_at = coalesce(files_removed_at, now())
      WHERE place_id IN (SELECT id FROM catalog.place WHERE region_id = $1)`, [region]).catch(() => undefined);
  await asOwner(`UPDATE catalog.place SET status = 'archived', archived_at = now() WHERE region_id = $1 AND status = 'draft'`, [region]).catch(() => undefined);
  await workerDb.db.destroy();
  await rm(root, { recursive: true, force: true });
});

test('fotoğraf: yükleme, tarama, önizleme, bilgi düzenleme ve silme', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const t = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  assert.equal(t.uploadUrl, `/admin/v1/media/${t.mediaId}/content`);
  const left = new Date(t.expiresAt).getTime() - Date.now();
  assert.ok(left > 290_000 && left <= 300_000, String(left));
  const opened = await media(t.mediaId);
  assert.deepEqual([opened.scanState, opened.storage, opened.sortOrder, opened.placeName], ['awaiting_upload', 'quarantine', null, `Medya Deneme ${run} ${seq}`]);
  // Dosya gelmeden tamamlanamaz; taslak değişmez.
  problem(await no(editor, 'POST', `media/${t.mediaId}/complete`), 409, 'invalid-state');
  assert.equal((await photosOf(placeId)).photos.length, 0);

  assert.equal((await put(editor, t.uploadUrl, bytes, t.requiredHeaders)).status, 204);
  // Tamamlanana kadar aynı biletle yeniden yüklenebilir.
  assert.equal((await put(editor, t.uploadUrl, bytes, t.requiredHeaders)).status, 204);
  const done = await ok<Media>(editor, 'POST', `media/${t.mediaId}/complete`, 'AdminMedia', undefined, 202);
  assert.deepEqual([done.scanState, done.storage, done.sortOrder, done.alt, done.rights?.credit, done.exifStripped], ['pending', 'quarantine', 0, null, 'Foto: Deneme Ekibi', false]);
  assert.deepEqual((await photosOf(placeId)).photos, [{ alt: null, credit: 'Foto: Deneme Ekibi', mediaId: t.mediaId, sortOrder: 0 }]);
  // Yanıtı kaybolan istek: aynı kayıt döner, ikinci olay ya da fotoğraf yok (BUS-02).
  assert.deepEqual(await ok<Media>(editor, 'POST', `media/${t.mediaId}/complete`, 'AdminMedia', undefined, 202), done);
  const events = await asOwner<{ event_type: string; payload: unknown }>('SELECT event_type, payload FROM platform.outbox WHERE aggregate_id = $1', [t.mediaId]);
  assert.deepEqual(events, [{ event_type: 'media.uploaded', payload: { mediaId: t.mediaId } }]);
  // Tarama bitmeden dosya sunulmaz; bilet artık yazamaz.
  problem(await no(editor, 'GET', `media/${t.mediaId}/content`), 404, 'not-found');
  problem(await put(editor, t.uploadUrl, bytes, t.requiredHeaders), 409, 'invalid-state');

  await scan(t.mediaId);
  const clean = await media(t.mediaId);
  assert.deepEqual([clean.scanState, clean.storage, clean.width, clean.height, clean.exifStripped, clean.published], ['clean', 'media', 64, 48, true, false]);
  const stored = await row(t.mediaId);
  assert.equal(stored.final_prefix, 'public');
  assert.equal(await store.open('quarantine', stored.quarantine_key), null, 'karantina boşaldı');
  assert.equal(await store.open('evidence', stored.final_key ?? ''), null);
  assert.deepEqual((await audit('media.file.clean', t.mediaId)).map((a) => [a.actor_kind, a.outcome]), [['worker', 'success']]);
  // Aynı olay yeniden gelirse sonuç değişmez.
  await scan(t.mediaId);
  assert.equal((await media(t.mediaId)).version, clean.version);

  // Önizleme dört role de açık; bilet istemez. Başlıklar: ek olarak iner, tür tahmin edilmez, saklanmaz (FIL-04, WEB-01).
  for (const who of [editor, verifier, moderator, boss]) {
    const r = await fetch(`${base}/admin/v1/media/${t.mediaId}/content`, { headers: { cookie: cookies(who) } });
    assert.equal(r.status, 200);
    const body = Buffer.from(await r.arrayBuffer());
    assert.equal(r.headers.get('content-type'), 'image/jpeg');
    assert.equal(r.headers.get('content-length'), String(clean.sizeBytes));
    assert.equal(r.headers.get('content-disposition'), `attachment; filename="${t.mediaId}.jpg"`);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    assert.equal(body.length, clean.sizeBytes);
    assert.equal((await sharp(body).metadata()).exif, undefined);
    assert.ok(!body.includes('GizliMarka'));
  }
  assert.equal((await fetch(`${base}/admin/v1/media/${t.mediaId}/content`)).status, 401);

  // Alt metin, atıf, sıra: taslakta; sürüm denetimli (BUS-04).
  problem(await no(verifier, 'PATCH', `media/${t.mediaId}`, { alt: 'x', version: clean.version }), 403, 'forbidden');
  const edited = await ok<Media>(editor2, 'PATCH', `media/${t.mediaId}`, 'AdminMedia', { alt: '  Göl kıyısında gün doğumu ', credit: '', sortOrder: 7, version: clean.version });
  assert.deepEqual([edited.alt, edited.rights?.credit, edited.sortOrder, edited.version], ['Göl kıyısında gün doğumu', null, 7, clean.version + 1]);
  const conflict = await no(editor, 'PATCH', `media/${t.mediaId}`, { alt: 'Eski sürümle', version: clean.version });
  problem(conflict, 409, 'version-conflict');
  assert.equal((conflict.body as Problem & { currentVersion: number }).currentVersion, edited.version);
  assert.equal((await photosOf(placeId)).photos[0]?.alt, 'Göl kıyısında gün doğumu');
  // Aynı değerlerle istek sürümü artırmaz.
  assert.equal((await ok<Media>(editor, 'PATCH', `media/${t.mediaId}`, 'AdminMedia', { sortOrder: 7, version: edited.version })).version, edited.version);

  problem(await no(editor, 'DELETE', `media/${t.mediaId}`), 422, 'validation-failed', '#/query/version');
  problem(await no(editor, 'DELETE', `media/${t.mediaId}?version=1`), 409, 'version-conflict');
  assert.equal((await photosOf(placeId)).photos.length, 1);
  await ok(editor, 'DELETE', `media/${t.mediaId}?version=${edited.version}`, null, undefined, 204);
  assert.equal((await photosOf(placeId)).photos.length, 0);
  problem(await no(editor, 'GET', `media/${t.mediaId}`), 404, 'not-found');
  problem(await no(editor, 'GET', `media/${t.mediaId}/content`), 404, 'not-found');
  assert.equal((await audit('media.file.delete', t.mediaId))[0]?.actor_id, editor.id);
  // Süpürme dosyayı depodan kaldırır, satır kalır.
  await sweeper.run();
  assert.ok((await row(t.mediaId)).files_removed_at instanceof Date);
  assert.equal(await store.open('media', stored.final_key ?? ''), null);
});

test('yükleme isteği: tür ile rol eşleşmesi, kullanım hakkı ve tesis denetimi (AZ-01, ADM-03 AC2–AC4)', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const forbidden: [Who, string][] = [
    [editor, 'license_evidence'], [editor, 'official_notice_evidence'], [verifier, 'place_photo'], [verifier, 'rights_document'],
    [moderator, 'place_photo'], [moderator, 'license_evidence'], [boss, 'place_photo'], [boss, 'license_evidence'],
  ];
  for (const [who, kind] of forbidden) {
    const body = kind === 'place_photo' ? describe(placeId, bytes) : evidenceOf(placeId, bytes, kind);
    problem(await no(who, 'POST', 'media/uploads', body), 403, 'forbidden');
  }
  assert.ok((await audit('media.upload.request', placeId)).filter((a) => a.outcome === 'denied' && a.reason === 'kind_role').length >= 6);
  // Resmî yazıyı kaydedebilen herkes görüntüsünü de yükler (ADM-06).
  for (const who of [moderator, verifier, boss]) await ok(who, 'POST', 'media/uploads', 'UploadTicket', evidenceOf(placeId, bytes, 'official_notice_evidence'), 201);

  const bad = async (body: unknown, pointer: string): Promise<void> => problem(await no(editor, 'POST', 'media/uploads', body), 422, 'validation-failed', pointer);
  await bad({ ...describe(placeId, bytes), rights: undefined }, '/rights');
  await bad(describe('0190a000-0000-7000-8000-000000000001', bytes), '/placeId');
  await bad(describe(placeId, bytes, { contentType: 'application/pdf' }), '/contentType');
  await bad(describe(placeId, bytes, { contentType: 'image/svg+xml' }), '/contentType');
  await bad(describe(placeId, bytes, { sizeBytes: 15 * 1024 * 1024 + 1 }), '/sizeBytes');
  await bad(describe(placeId, bytes, { sha256: 'A'.repeat(64) }), '/sha256');
  await bad(describe(placeId, bytes, { quarantineKey: '../../etc/passwd' }), '/quarantineKey');
  await bad(describe(placeId, bytes, { rights: { source: 'licensed' } }), '/rights/permissionDocumentMediaId');
  await bad({ ...evidenceOf(placeId, bytes, 'rights_document'), rights: { source: 'own' } }, '/rights');
  await asOwner(`UPDATE catalog.place SET status = 'archived', archived_at = now() WHERE id = $1`, [placeId]);
  await bad(describe(placeId, bytes), '/placeId');

  // Belge ve kanıt silinmez: tesis başına 60 dosya. Reddedilen ve süresi geçen yükleme sayılmaz (RES-01, G-110).
  const crowded = await newPlace();
  const fill = (n: number, state: string) => asOwner(
    `INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, uploaded_at)
     SELECT id, 'license_evidence', 'q/' || id::text, $1, $2, 'image/png', 'png', 1000, sha256(id::text::bytea), now() FROM (SELECT uuidv7() AS id FROM generate_series(1, $3::integer)) s RETURNING id`,
    [verifier.id, crowded, n]).then(async (rows) => {
    if (state === 'rejected') await asOwner(`UPDATE media.media SET state = 'rejected', reject_reason = 'decode_failed', scanned_at = now(), processed_at = now() WHERE id = ANY($1::uuid[])`, [rows.map((r) => (r as { id: string }).id)]);
  });
  await fill(5, 'rejected');
  await fill(59, 'pending');
  await ok(verifier, 'POST', 'media/uploads', 'UploadTicket', evidenceOf(crowded, bytes), 201);
  problem(await no(verifier, 'POST', 'media/uploads', evidenceOf(crowded, bytes)), 422, 'validation-failed', '/placeId');
  await ok(editor, 'POST', 'media/uploads', 'UploadTicket', describe(crowded, bytes), 201); // fotoğraf sınırı ayrı

  // İzin belgesi: aynı tesisin, taranmış hak belgesi olmalı.
  const second = await newPlace();
  const doc = await upload(editor, evidenceOf(second, bytes, 'rights_document'), bytes);
  const licensed = describe(second, bytes, { rights: { source: 'owner_written_permission', permissionDocumentMediaId: doc.id } });
  await bad(licensed, '/rights/permissionDocumentMediaId');
  await scan(doc.id);
  await bad(describe(await newPlace(), bytes, { rights: licensed.rights }), '/rights/permissionDocumentMediaId');
  const photo = await upload(editor, licensed, bytes);
  assert.deepEqual(photo.rights, { source: 'owner_written_permission', permissionDocumentMediaId: doc.id, credit: null });
  await scan(photo.id);
  assert.equal((await media(photo.id)).scanState, 'clean');
});

test('dosya gönderimi: bilet kişiye, türe, boyuta ve özete bağlı; reddedilen yüklemeden dosya kalmaz (FIL-01)', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const t = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  const other = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  const type = { 'Content-Type': 'image/jpeg' };
  problem(await put(editor, t.uploadUrl, bytes, type), 422, 'validation-failed', '#/header/X-Upload-Ticket');
  problem(await put(editor, t.uploadUrl, bytes, { ...type, 'X-Upload-Ticket': other.requiredHeaders['X-Upload-Ticket'] ?? '' }), 403, 'forbidden');
  assert.equal((await audit('media.upload.write', t.mediaId))[0]?.outcome, 'denied');
  // Başkasının yüklemesi yok sayılır (AZ-04); CSRF belirteci zorunlu.
  problem(await put(editor2, t.uploadUrl, bytes, t.requiredHeaders), 404, 'not-found');
  problem(await no(editor2, 'POST', `media/${t.mediaId}/complete`), 404, 'not-found');
  assert.equal((await put(editor, t.uploadUrl, bytes, { ...t.requiredHeaders, [CSRF_HEADER]: 'yanlis' })).status, 403);
  problem(await put(editor, t.uploadUrl, bytes, { ...t.requiredHeaders, 'Content-Type': 'image/png' }), 415, 'unsupported-media-type');
  problem(await put(editor, t.uploadUrl, bytes, { ...t.requiredHeaders, 'Content-Type': 'image/jpeg; charset=utf-8' }), 415, 'unsupported-media-type');
  problem(await put(editor, t.uploadUrl, bytes, { ...t.requiredHeaders, 'Content-Encoding': 'gzip' }), 415, 'unsupported-media-type');
  problem(await put(editor, t.uploadUrl, Buffer.concat([bytes, Buffer.alloc(1)]), t.requiredHeaders), 413, 'payload-too-large');
  problem(await put(editor, t.uploadUrl, bytes.subarray(1), t.requiredHeaders), 422, 'validation-failed', '');
  const swapped = Buffer.from(bytes);
  swapped[swapped.length - 3] = (swapped[swapped.length - 3] ?? 0) ^ 0xff;
  problem(await put(editor, t.uploadUrl, swapped, t.requiredHeaders), 422, 'validation-failed', '');

  // Boyutu bildirmeyen (parçalı) gövde sınırda kesilir: 413 ve bağlantı kapanır.
  const cut = await new Promise<{ status: number; connection: string | undefined }>((resolve, reject) => {
    const url = new URL(t.uploadUrl, base);
    const req = request({ host: url.hostname, port: url.port, path: url.pathname, method: 'PUT',
      headers: { origin: ADMIN_ORIGIN, cookie: cookies(editor), [CSRF_HEADER]: editor.client.csrf ?? '', ...t.requiredHeaders, 'transfer-encoding': 'chunked' } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection }));
    });
    req.on('error', reject);
    req.write(Buffer.concat([bytes, bytes]));
  });
  assert.deepEqual(cut, { status: 413, connection: 'close' });
  const { quarantine_key: key } = await row(t.mediaId);
  assert.equal(await store.open('quarantine', key), null);
  assert.deepEqual(await readdir(join(root, 'quarantine', key.slice(0, 2))).catch(() => []), []);

  // Süresi dolan bilet ve bozulan dosya.
  await asOwner(`UPDATE media.media SET upload_expires_at = now() - interval '1 second' WHERE id = $1`, [other.mediaId]);
  problem(await put(editor, other.uploadUrl, bytes, other.requiredHeaders), 409, 'invalid-state');
  assert.equal((await put(editor, t.uploadUrl, bytes, t.requiredHeaders)).status, 204);
  await store.remove('quarantine', key);
  await (await store.stage('quarantine', key, one(swapped), swapped.length)).commit();
  problem(await no(editor, 'POST', `media/${t.mediaId}/complete`), 409, 'invalid-state');
  assert.equal(await store.open('quarantine', key), null, 'uyuşmayan dosya silinir');
  assert.equal((await media(t.mediaId)).scanState, 'awaiting_upload');
});

test('kanıt: yalnız doğrulayıcı ve admin görür; dosya 60 saniyelik kişisel biletle ve kayıtla iner; silinemez (FIL-04, ADM-02 AC1)', async () => {
  const placeId = await newPlace();
  const bytes = await image('jpeg', 90, 30);
  const e = await upload(verifier, evidenceOf(placeId, bytes), bytes);
  assert.deepEqual([e.alt, e.sortOrder, e.rights], [null, null, null]);
  assert.equal((await photosOf(placeId)).photos.length, 0, 'kanıt taslağa girmez');
  await scan(e.id);
  const stored = await row(e.id);
  assert.equal(stored.final_prefix, 'private');
  assert.equal(await store.open('media', stored.final_key ?? ''), null, 'kanıt fotoğraf alanına yazılmaz');
  assert.equal((await media(e.id, boss)).storage, 'evidence');

  for (const who of [editor, moderator]) {
    problem(await no(who, 'GET', `media/${e.id}`), 404, 'not-found');
    assert.equal((await ok<{ items: Media[] }>(who, 'GET', `places/${placeId}/media`, null)).items.length, 0);
    assert.equal((await ok<Page<Media>>(who, 'GET', `media?placeId=${placeId}`, null)).items.length, 0);
    // Editörün rolü yok; moderatörün rolü var ama belge kanıtı ona görünmez (AZ-04).
    if (who === editor) problem(await no(who, 'POST', `media/${e.id}/download-url`), 403, 'forbidden');
    else problem(await no(who, 'POST', `media/${e.id}/download-url`), 404, 'not-found');
  }
  // Moderatör yalnız resmî yazıyı açar, başkasının yüklediğini de (ADM-06); editör hiçbirini.
  const own = await upload(moderator, evidenceOf(placeId, bytes, 'official_notice_evidence'), bytes);
  await scan(own.id);
  assert.equal((await media(own.id, moderator)).scanState, 'clean');
  problem(await no(moderator, 'GET', `media/${own.id}/content`), 404, 'not-found');
  const letter = await upload(verifier, evidenceOf(placeId, bytes, 'official_notice_evidence'), bytes);
  await scan(letter.id);
  assert.deepEqual((await ok<Page<Media>>(moderator, 'GET', `media?placeId=${placeId}`, null)).items.map((m) => m.id), [letter.id, own.id]);
  assert.equal((await ok<Page<Media>>(editor, 'GET', `media?placeId=${placeId}`, null)).items.length, 0);
  for (const id of [letter.id, own.id]) {
    const { url } = await ok<{ url: string }>(moderator, 'POST', `media/${id}/download-url`, 'SignedDownload', undefined, 201);
    assert.equal((await fetch(`${base}${url}`, { headers: { cookie: cookies(moderator) } })).status, 200);
    assert.deepEqual((await audit('media.evidence.download', id)).slice(0, 1).map((a) => [a.outcome, a.actor_id]), [['success', moderator.id]]);
  }

  // Biletsiz erişim 404 ve kayda geçer.
  problem(await no(verifier, 'GET', `media/${e.id}/content`), 404, 'not-found');
  assert.deepEqual((await audit('media.evidence.download', e.id)).map((a) => [a.outcome, a.reason]), [['denied', 'ticket_invalid']]);
  const link = await ok<{ url: string; expiresAt: string }>(verifier, 'POST', `media/${e.id}/download-url`, 'SignedDownload', undefined, 201);
  const left = new Date(link.expiresAt).getTime() - Date.now();
  assert.ok(left > 55_000 && left <= 60_000, String(left));
  assert.equal((await audit('media.evidence.link', e.id))[0]?.actor_id, verifier.id);
  const got = await fetch(`${base}${link.url}`, { headers: { cookie: cookies(verifier) } });
  assert.equal(got.status, 200);
  assert.match(got.headers.get('content-disposition') ?? '', /^attachment; /);
  assert.equal((await sharp(Buffer.from(await got.arrayBuffer())).metadata()).width, 90);
  assert.deepEqual((await audit('media.evidence.download', e.id)).slice(0, 1).map((a) => [a.outcome, a.actor_id]), [['success', verifier.id]]);
  // Bilet kişiye bağlı; oturumsuz kullanılamaz; süresi dolan ve başka medyanın bileti geçmez.
  for (const who of [verifier2, boss, editor]) problem(await no(who, 'GET', link.url.slice('/admin/v1/'.length)), 404, 'not-found');
  assert.equal((await fetch(`${base}${link.url}`)).status, 401);
  const tickets = new MediaTickets(mediaTicketKey(PEPPER));
  const expired = tickets.download({ mediaId: e.id, adminId: verifier.id }, new Date(Date.now() - 61_000)).ticket;
  const wrong = tickets.download({ mediaId: own.id, adminId: verifier.id }).ticket;
  for (const ticket of [expired, wrong]) problem(await no(verifier, 'GET', `media/${e.id}/content?ticket=${ticket}`), 404, 'not-found');
  problem(await no(verifier, 'GET', `media/${e.id}/content?ticket=kisa`), 422, 'validation-failed', '#/query/ticket');

  // Kanıt silinmez, düzenlenmez; fotoğraf için indirme adresi üretilmez.
  const doc = await upload(editor, evidenceOf(placeId, bytes, 'rights_document'), bytes);
  problem(await no(editor, 'DELETE', `media/${doc.id}?version=${doc.version}`), 409, 'invalid-state');
  problem(await no(editor, 'PATCH', `media/${doc.id}`, { alt: 'x', version: doc.version }), 409, 'invalid-state');
  problem(await no(editor, 'DELETE', `media/${e.id}?version=${e.version}`), 404, 'not-found');
  const photo = await upload(editor, describe(placeId, bytes), bytes);
  await scan(photo.id);
  problem(await no(verifier, 'POST', `media/${photo.id}/download-url`), 404, 'not-found');
});

test('kanıtın silinmesi: yalnız yeniden doğrulamış yönetici, gerekçeyle; kullanılan belge silinmez; satır ve kayıt kalır, dosya süpürmeyle gider (G-113; AZ-05, BUS-02, DAT-01, LOG-01)', async () => {
  const placeId = await newPlace();
  const bytes = await image('jpeg', 80, 40);
  const e = await upload(verifier, evidenceOf(placeId, bytes), bytes);
  await scan(e.id);
  const { version } = await media(e.id, boss);
  const body = { version, reason: 'Başka bir tesisin belgesi yanlışlıkla yüklenmiş' };
  for (const who of [editor, moderator, verifier]) problem(await no(who, 'POST', `media/${e.id}/erase`, body), 403, 'forbidden');
  problem(await no(boss, 'POST', `media/${e.id}/erase`, { ...body, reason: 'kısa' }), 422, 'validation-failed', '/reason');
  problem(await no(boss, 'POST', `media/${e.id}/erase`, body), 401, 'reauth-required');
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1', [boss.id]);
  problem(await no(boss, 'POST', `media/${e.id}/erase`, { ...body, version: version + 1 }), 409, 'version-conflict');
  problem(await no(boss, 'POST', `media/${randomUUID()}/erase`, body), 404, 'not-found');

  // Fotoğrafın dayandığı izin belgesi kullanımdadır; fotoğraf bu yolla silinmez.
  const permission = await upload(editor, evidenceOf(placeId, bytes, 'rights_document'), bytes);
  await scan(permission.id);
  const photo = await upload(editor, describe(placeId, bytes, { rights: { source: 'owner_written_permission', permissionDocumentMediaId: permission.id } }), bytes);
  await scan(photo.id);
  problem(await no(boss, 'POST', `media/${permission.id}/erase`, { ...body, version: (await media(permission.id, boss)).version }), 409, 'invalid-state');
  problem(await no(boss, 'POST', `media/${photo.id}/erase`, { ...body, version: (await media(photo.id, boss)).version }), 404, 'not-found');

  const { final_key: key } = await row(e.id);
  assert.notEqual(key, null);
  await ok(boss, 'POST', `media/${e.id}/erase`, null, body, 204);
  problem(await no(verifier, 'GET', `media/${e.id}`), 404, 'not-found');
  problem(await no(boss, 'POST', `media/${e.id}/erase`, { ...body, version: version + 1 }), 404, 'not-found');
  const [entry] = await audit('media.evidence.erase', e.id);
  assert.deepEqual([entry?.outcome, entry?.actor_id, entry?.reason], ['success', boss.id, body.reason]);
  await sweeper.run();
  assert.equal(await store.open('evidence', key ?? ''), null, 'dosya depodan kalkar');
  assert.ok((await row(e.id)).files_removed_at !== null, 'satır kalır, dosyanın kalktığı yazılır');
});

test('tarama: uyumsuz, bozuk ve kaybolan dosya nedeni ile reddedilir; sorun makinedeyse dosya reddedilmez (FIL-01, FIL-02)', async () => {
  const placeId = await newPlace();
  const png = await image('png');
  const jpeg = await image();
  const rejected = async (id: string, reason: string): Promise<void> => {
    const m = await media(id);
    assert.deepEqual([m.scanState, m.rejectionReason, m.storage, m.exifStripped], ['rejected', reason, 'quarantine', false]);
    const r = await row(id);
    assert.ok(r.files_removed_at instanceof Date && r.final_key === null);
    assert.equal(await store.open('quarantine', r.quarantine_key), null);
    assert.deepEqual((await audit('media.file.reject', id)).map((a) => a.after?.reason), [reason]);
    problem(await no(editor, 'GET', `media/${id}/content`), 404, 'not-found');
  };
  // PNG dosyası JPEG diye bildirildi: özet tutar, imza tutmaz.
  const disguised = await upload(editor, describe(placeId, png), png);
  await scan(disguised.id);
  await rejected(disguised.id, 'signature_mismatch');
  const half = jpeg.subarray(0, jpeg.length - 200);
  const broken = await upload(editor, describe(placeId, half), half);
  await scan(broken.id);
  await rejected(broken.id, 'decode_failed');

  // Dosya depoda yok: önce yeniden denenir, son denemede reddedilir.
  const lost = await upload(editor, describe(placeId, jpeg), jpeg);
  await store.remove('quarantine', (await row(lost.id)).quarantine_key);
  await assert.rejects(scan(lost.id), /media_file_missing/);
  assert.equal((await media(lost.id)).scanState, 'pending');
  await scan(lost.id, true);
  await rejected(lost.id, 'checksum_mismatch');

  // Alt süreç hiç açılamıyor: son denemede bile dosya suçlanmaz, kayıt bekler.
  class NoStart extends MediaImageProcessor {
    protected override budgets(): { startMs: number; jobMs: number } {
      return { startMs: 1, jobMs: 1 };
    }
  }
  const waiting = await upload(editor, describe(placeId, jpeg), jpeg);
  const ctx = { isFinalAttempt: true, signal: new AbortController().signal };
  await assert.rejects(new MediaProcessHandler(workerDb.db, store, new NoStart(), new AuditRecorder(), new JobRegistry()).handle({ mediaId: waiting.id }, ctx), /image_start_failed/);
  assert.equal((await media(waiting.id)).scanState, 'pending');
  await scan(waiting.id);
  assert.equal((await media(waiting.id)).scanState, 'clean');

  await assert.rejects(scan('0190a000-0000-7000-8000-000000000001'), /media_unknown/);
  // Taslaktan silinen, reddedilmiş fotoğraf.
  const m = await media(disguised.id);
  await ok(editor, 'DELETE', `media/${m.id}?version=${m.version}`, null, undefined, 204);
  assert.ok(!(await photosOf(placeId)).photos.some((x) => x.mediaId === m.id));
});

test('süpürme: terk edilen yükleme kapanır, takılan tarama saatte bir kuyruğa girer, artık dosyalar silinir (RES-01)', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const abandoned = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  assert.equal((await put(editor, abandoned.uploadUrl, bytes, abandoned.requiredHeaders)).status, 204);
  const fresh = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  const stuck = await upload(editor, describe(placeId, bytes), bytes);
  await asOwner(`UPDATE media.media SET upload_expires_at = now() - interval '61 minutes' WHERE id = $1`, [abandoned.mediaId]);
  await asOwner(`UPDATE media.media SET uploaded_at = now() - interval '16 minutes' WHERE id = $1`, [stuck.id]);
  const orphan = newQuarantineKey();
  await (await store.stage('quarantine', orphan, one(bytes), bytes.length)).commit();
  const past = new Date(Date.now() - 2 * 3_600_000);
  await utimes(join(root, 'quarantine', orphan), past, past);
  await utimes(join(root, 'quarantine', (await row(stuck.id)).quarantine_key), past, past);

  requeued = [];
  const r = await sweeper.run();
  assert.ok(r.abandoned >= 1 && r.requeued >= 1 && r.removed >= 1 && r.orphans === 1, JSON.stringify(r));
  const closed = await row(abandoned.mediaId);
  assert.ok(closed.deleted_at instanceof Date && closed.files_removed_at instanceof Date);
  assert.equal(await store.open('quarantine', closed.quarantine_key), null);
  problem(await no(editor, 'POST', `media/${abandoned.mediaId}/complete`), 404, 'not-found');
  assert.equal((await row(fresh.mediaId)).deleted_at, null);
  assert.equal(await store.open('quarantine', orphan), null);
  assert.notEqual(await store.digest('quarantine', (await row(stuck.id)).quarantine_key), null, 'bekleyen kaydın dosyası durur');
  const first = requeued.find((x) => x.mediaId === stuck.id);
  assert.ok(first && !first.jobId.includes(':'));
  assert.equal((await sweeper.run()).abandoned, 0);
});

test('yayın boyları: temiz fotoğrafla birlikte yazılır, eksilirse süpürme yeniden ürettirir, silinince gider; kanıtta hiç yok (PLC-01 AC3, FIL-04)', async () => {
  const placeId = await newPlace();
  const bytes = await image('jpeg', 2000, 1000);
  const photo = await upload(editor, describe(placeId, bytes), bytes);
  await scan(photo.id);
  const key = (await row(photo.id)).final_key ?? '';
  const sizes = () => Promise.all((['small', 'large'] as const).map((s) => store.has('media', variantKeyOf(key, s))));
  assert.deepEqual(await sizes(), [true, true]);
  const evidence = await upload(verifier, evidenceOf(placeId, bytes), bytes);
  await scan(evidence.id);
  const evidenceKey = (await row(evidence.id)).final_key ?? '';
  for (const bucket of ['media', 'evidence'] as const) assert.equal(await store.has(bucket, variantKeyOf(evidenceKey, 'small')), false);

  await store.remove('media', variantKeyOf(key, 'small'));
  requeued = [];
  assert.ok((await sweeper.run()).resized >= 1);
  assert.ok(requeued.some((x) => x.mediaId === photo.id && !x.jobId.includes(':')));
  const before = await media(photo.id);
  await scan(photo.id);
  assert.deepEqual(await sizes(), [true, true]);
  assert.equal((await media(photo.id)).version, before.version, 'karar ve satır değişmez');

  await ok(editor, 'DELETE', `media/${photo.id}?version=${before.version}`, null, undefined, 204);
  await sweeper.run();
  assert.deepEqual([...(await sizes()), await store.has('media', key)], [false, false, false]);
});

test('yayındaki fotoğraf: taslaktan çıkar ama onaya kadar yayında ve dosyası yerinde kalır', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const photo = await upload(editor, describe(placeId, bytes), bytes);
  await scan(photo.id);
  await asOwner(`INSERT INTO catalog.place_media (place_id, media_id, sort_order, is_cover, alt_text, added_by_admin_id) VALUES ($1, $2, 0, true, 'Yayındaki açıklama', $3)`, [placeId, photo.id, editor.id]);
  const current = await media(photo.id);
  const edited = await ok<Media>(editor, 'PATCH', `media/${photo.id}`, 'AdminMedia', { alt: 'Taslaktaki açıklama', version: current.version });
  const [live] = await asOwner<{ alt_text: string }>('SELECT alt_text FROM catalog.place_media WHERE media_id = $1', [photo.id]);
  assert.equal(live?.alt_text, 'Yayındaki açıklama');
  await ok(editor, 'DELETE', `media/${photo.id}?version=${edited.version}`, null, undefined, 204);
  assert.equal((await photosOf(placeId)).photos.length, 0);
  const after = await media(photo.id);
  assert.equal((await row(photo.id)).deleted_at, null);
  await sweeper.run();
  assert.equal((await fetch(`${base}/admin/v1/media/${photo.id}/content`, { headers: { cookie: cookies(editor) } })).status, 200);
  problem(await no(editor, 'DELETE', `media/${photo.id}?version=${after.version}`), 409, 'invalid-state');
});

test('sınır ve liste: tesis başına 40 fotoğraf; süzgeç, sayfalama ve kapalı parametreler (RES-01, INP-01)', async () => {
  const placeId = await newPlace();
  const bytes = await image();
  const list = async (who: Who, query: string): Promise<Page<Media>> => {
    const page = await ok<Page<Media>>(who, 'GET', `media?placeId=${placeId}${query}`, null);
    for (const m of page.items) assert.deepEqual(validate('#/components/schemas/AdminMedia', { ...m }), []);
    return page;
  };
  const a = await upload(editor, describe(placeId, bytes), bytes);
  const b = await upload(editor, describe(placeId, bytes), bytes);
  const open = await ok<Ticket>(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  const e = await upload(verifier, evidenceOf(placeId, bytes), bytes);
  await scan(a.id);
  assert.deepEqual((await photosOf(placeId)).photos.map((x) => [x.mediaId, x.sortOrder]), [[a.id, 0], [b.id, 1]]);
  assert.deepEqual((await list(verifier, '')).items.map((m) => m.id), [e.id, open.mediaId, b.id, a.id]);
  assert.deepEqual((await list(editor, '')).items.map((m) => m.id), [open.mediaId, b.id, a.id]);
  assert.deepEqual((await list(verifier, '&kind=license_evidence')).items.map((m) => m.id), [e.id]);
  assert.deepEqual((await list(verifier, '&scanState=awaiting_upload')).items.map((m) => m.id), [open.mediaId]);
  assert.deepEqual((await list(verifier, '&scanState=pending')).items.map((m) => m.id), [e.id, b.id]);
  assert.deepEqual((await list(verifier, '&scanState=clean')).items.map((m) => m.id), [a.id]);
  const first = await list(verifier, '&limit=3');
  assert.deepEqual([first.items.length, first.page.limit], [3, 3]);
  const rest = await list(verifier, `&limit=3&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`);
  assert.deepEqual([rest.items.map((m) => m.id), rest.page.nextCursor], [[a.id], null]);
  problem(await no(verifier, 'GET', `media?kind=place_photo&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`), 422, 'validation-failed', '#/query/cursor');
  problem(await no(verifier, 'GET', 'media?scanState=hepsi'), 422, 'validation-failed', '#/query/scanState');
  problem(await no(verifier, 'GET', 'media?sirala=ad'), 422, 'validation-failed', '#/query/sirala');
  problem(await no(verifier, 'GET', 'places/0190a000-0000-7000-8000-000000000001/media'), 404, 'not-found');
  problem(await no(verifier, 'GET', 'media/bozuk-kimlik'), 404, 'not-found');

  // Taslakta 38 fotoğraf ve bir açık yükleme: bir tane daha açılır, sonraki açılmaz.
  await asOwner(
    `UPDATE catalog.place_draft SET document = jsonb_set(document, '{photos}', (SELECT jsonb_agg(jsonb_build_object('mediaId', uuidv7(), 'alt', 'x', 'credit', NULL, 'sortOrder', n)) FROM generate_series(1, 38) n)), version = version + 1 WHERE place_id = $1`,
    [placeId]);
  await ok(editor, 'POST', 'media/uploads', 'UploadTicket', describe(placeId, bytes), 201);
  problem(await no(editor, 'POST', 'media/uploads', describe(placeId, bytes)), 422, 'validation-failed', '/placeId');
  assert.equal((await put(editor, open.uploadUrl, bytes, open.requiredHeaders)).status, 204);
  await asOwner(
    `UPDATE catalog.place_draft SET document = jsonb_set(document, '{photos}', (SELECT jsonb_agg(jsonb_build_object('mediaId', uuidv7(), 'alt', 'x', 'credit', NULL, 'sortOrder', n)) FROM generate_series(1, 40) n)), version = version + 1 WHERE place_id = $1`,
    [placeId]);
  problem(await no(editor, 'POST', `media/${open.mediaId}/complete`), 422, 'validation-failed', '/photos');
  assert.equal((await media(open.mediaId)).scanState, 'awaiting_upload', 'yarım tamamlama kalmaz');
});

test('uçtan uca: olay worker sürecinde işlenir ve fotoğraf kendiliğinden temizlenir', async () => {
  const placeId = await newPlace();
  const bytes = await image('webp');
  // Önceki testlerin olayları bu koşuya karışmasın.
  await asOwner(`UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL`);
  const { createWorkerApp } = await import('../src/worker-app.js');
  workerApp = await createWorkerApp();
  const m = await upload(editor, describe(placeId, bytes, { contentType: 'image/webp' }), bytes);
  const until = Date.now() + 30_000;
  let state = 'pending';
  while (state === 'pending' && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    state = (await media(m.id)).scanState;
  }
  assert.equal(state, 'clean');
});
