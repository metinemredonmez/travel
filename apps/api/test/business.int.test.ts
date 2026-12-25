// İşletme başvurusu, tesis yönetimi ve işletmenin önerileri uçtan uca (G-107; docs/58; 0095, 0096). Gerçek PostgreSQL + Valkey, iki uygulama (site API'si ve
// yönetim API'si), gerçek dosya deposu ve bildirim zinciri. Sınanan kontroller: AZ-01/AZ-02/AZ-04 (yalnız kendi başvurusu),
// AUT-05 (yakın giriş), AZ-05 ve LOG-01 (yönetim rolü, kayıt), FIL-01/FIL-02/FIL-04 (belge), BUS-01/BUS-02/BUS-05 (karar kuralı,
// sürüm, itiraz), RES-01 (sınırlar), DAT-01/MAIL-01 (e-postada içerik yok). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { MediaImageProcessor } from '../src/modules/media/image-processor.js';
import { MediaProcessHandler } from '../src/modules/media/media-process.handler.js';
import { FileMediaStore } from '../src/modules/media/media-store.js';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import type { MailTransport, OutgoingEmail } from '../src/modules/notifications/mail-transport.js';
import { NoticeMailer } from '../src/modules/notifications/notice-mailer.js';
import { NotifyFanoutHandler } from '../src/modules/notifications/notify-fanout.handler.js';
import { PushDispatcher } from '../src/modules/notifications/push-dispatcher.js';
import { DisabledPushTransport } from '../src/modules/notifications/push-transport.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { AuditRecorder } from '../src/platform/audit.js';
import type { WorkerConfig } from '../src/platform/config.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import { createDatabase, type Db } from '../src/platform/database.js';
import type { EventType } from '../src/platform/events.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { Outbox } from '../src/platform/outbox.js';
import { DATABASE } from '../src/platform/tokens.js';
import { JobRegistry } from '../src/platform/worker/jobs.js';
import { type Account, ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { testMonitor } from './support/integrations.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const client = responseValidator(loadSpec('43-openapi.yaml'));
const admin = responseValidator(loadSpec('43-openapi-admin.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => adminBase);
let site: NestExpressApplication | undefined;
let panel: NestExpressApplication | undefined;
let base = '';
let adminBase = '';
let root = '';
let store: FileMediaStore;
let worker: ReturnType<typeof createDatabase>;
let processor: MediaProcessHandler;
let fanout: NotifyFanoutHandler;
let email: EmailSendHandler;
const sent: OutgoingEmail[] = [];

interface Who { account: Account; client: Client; id: string }
let verifier: Who;
let verifier2: Who;
let boss: Who;
let editor: Who;
let moderator: Who;

interface Actor { userId: string; email: string; cookie: string; csrf: string }
interface Doc { id: string; type: string; state: string; rejectReason: string | null }
interface Claim {
  id: string; status: string; placeId: string | null; placeName: string | null; disputed: boolean; rejectCode: string | null; message: string | null;
  canAppeal: boolean; version: number; documents: Doc[]; phone: string; businessName: string; licenseNumber: string | null; statement: string | null;
}
interface AdminClaim extends Claim {
  signals: { emailDomain: boolean; licenseMatch: boolean; phoneListed: boolean; cleanDocuments: number }; canDecide: boolean; decidableAt: string | null; applicantEmail: string;
  currentOwner: { email: string; isApplicant: boolean } | null; phoneCheck: { result: string } | null;
}
interface Member { id: string; placeId: string; role: string; version: number; revokedAt: string | null }
interface Res<T> { status: number; body: T; headers: Headers }

async function person(label: string, domain = 'example.test', session: { authenticated?: boolean; passwordOnly?: boolean } = { authenticated: true }): Promise<Actor> {
  const address = `isletme.${label}.${run}@${domain}`;
  const [u] = await asOwner<{ id: string }>("INSERT INTO identity.app_user (email_normalized, signup_via, email_verified_at) VALUES ($1, 'admin_seed', now()) RETURNING id", [address]);
  assert.ok(u && site);
  const app = site;
  const s = await app.get<Db>(DATABASE).transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined, session));
  const token = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, email: address, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${token}`, csrf: token };
}

async function api<T = Problem>(actor: Actor | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res<T>> {
  const headers: Record<string, string> = { origin: ORIGIN, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extra };
  if (actor !== null) Object.assign(headers, { cookie: actor.cookie, ...(method === 'GET' ? {} : { [CSRF_HEADER]: actor.csrf }) });
  const res = await fetch(`${base}/v1/${path}`, { method, headers, body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text === '' ? {} : JSON.parse(text)) as T, headers: res.headers };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function good<T>(actor: Actor, method: string, path: string, schema: string, body?: unknown, status = 200, extra: Record<string, string> = {}): Promise<T> {
  const r = await api<T & Problem>(actor, method, path, body, extra);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  assert.deepEqual(client(`#/components/schemas/${schema}`, r.body), [], `${method} ${path}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const input = (over: Record<string, unknown> = {}) => ({
  placeId: S.placeBungalow, businessName: 'Deneme Turizm Ltd.', applicantName: 'Deneme Kişi', applicantRole: 'owner', phone: '+90 555 000 00 01', ...over,
});
const start = async (who: Actor, over: Record<string, unknown> = {}): Promise<Claim> => {
  const { id } = await good<{ id: string }>(who, 'POST', 'business/claims', 'BusinessClaimCreated', input(over), 201, key());
  return claimOf(who, id);
};
const claimOf = (who: Actor, id: string): Promise<Claim> => good<Claim>(who, 'GET', `business/claims/${id}`, 'BusinessClaim');
const claimsOf = async (who: Actor): Promise<Claim[]> => (await api<{ items: Claim[] }>(who, 'GET', 'business/claims')).body.items;
const placesOf = async (who: Actor): Promise<Record<string, unknown>[]> => (await api<{ items: Record<string, unknown>[] }>(who, 'GET', 'business/places')).body.items;

let seq = 0;
const photo = (): Promise<Buffer> =>
  sharp({ create: { width: 80, height: 60, channels: 3, background: { r: (++seq * 41) % 255, g: 120, b: 60 } } }).withExif({ IFD0: { Make: 'GizliMarka' } }).jpeg().toBuffer();
const upload = (who: Actor, id: string, bytes: Uint8Array, type = 'tax_plate', headers: Record<string, string> = { 'content-type': 'image/jpeg' }) =>
  api<Claim & Problem>(who, 'POST', `business/claims/${id}/documents?type=${type}`, bytes, headers);
const scan = (mediaId: string): Promise<void> => processor.handle({ mediaId }, { isFinalAttempt: false, signal: new AbortController().signal });
/** Belgeli ve gönderilmiş başvuru. */
async function submitted(who: Actor, over: Record<string, unknown> = {}): Promise<Claim> {
  const c = await start(who, over);
  const up = await upload(who, c.id, await photo());
  assert.equal(up.status, 201, JSON.stringify(up.body));
  await scan(up.body.documents[0]?.id ?? '');
  return good<Claim>(who, 'POST', `business/claims/${c.id}/submit`, 'BusinessClaim', { version: c.version });
}

// ---- İşletmenin önerileri (0096) ----
interface Change {
  id: string; kind: string; status: string; fields: Record<string, unknown> | null; before: Record<string, unknown> | null; alt: string | null; docType: string | null;
  acceptedFields: string[] | null; rejectCode: string | null; message: string | null; live: boolean; mine: boolean; canWithdraw: boolean;
  file: { state: string; rejectReason: string | null } | null; version: number;
}
interface AdminChange extends Change {
  current: Record<string, unknown> | null; media: { id: string; available: boolean } | null; proposer: { email: string; role: string | null } | null;
  license: { number: string } | null; internalNote: string | null; decidedBy: string | null; canDecide: boolean;
}
interface Detail {
  placeId: string; role: string; info: Record<string, unknown> & { contacts: { type: string; value: string }[]; tags: string[] }; photos: { mediaId: string; alt: string; url: string }[];
  license: { number: string } | null; openInfo: Change | null; pending: Record<string, number>;
}
interface Draft { version: number; name: string; tags: string[]; capacityTotal: number | null; sources: Record<string, { source: string; note?: string }>; }
const join_ = async (who: Actor, role: string, place: string = S.placeBungalow): Promise<Actor> => {
  await asOwner('INSERT INTO catalog.place_member (place_id, user_id, role) VALUES ($1, $2, $3)', [place, who.userId, role]);
  return who;
};
const detail = (who: Actor, place: string = S.placeBungalow) => good<Detail>(who, 'GET', `business/places/${place}`, 'BusinessPlaceDetail');
const changes = async (who: Actor, query = '', place: string = S.placeBungalow): Promise<Change[]> => {
  const r = await api<{ items: Change[] } & Problem>(who, 'GET', `business/places/${place}/changes${query}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  for (const x of r.body.items) assert.deepEqual(client('#/components/schemas/BusinessChange', x), []);
  return r.body.items;
};
const propose = (who: Actor, fields: Record<string, unknown>, note?: string, place: string = S.placeBungalow, extra = key()) =>
  api<Change & Problem>(who, 'POST', `business/places/${place}/changes`, { fields, ...(note === undefined ? {} : { note }) }, extra);
const JPEG = { 'content-type': 'image/jpeg' };
const addPhoto = (who: Actor, bytes: Uint8Array, query: { alt?: string; rights?: string } = {}, place: string = S.placeBungalow, headers: Record<string, string> = JPEG) =>
  api<Change & Problem>(who, 'POST', `business/places/${place}/photos?${new URLSearchParams({ alt: 'Göle bakan teras', rights: 'own', ...query }).toString()}`, bytes, headers);
const addDocument = (who: Actor, bytes: Uint8Array, type = 'license', place: string = S.placeBungalow) =>
  api<Change & Problem>(who, 'POST', `business/places/${place}/documents?type=${type}`, bytes, JPEG);
const mediaOf = async (changeId: string): Promise<string> => (await asOwner<{ media_id: string }>('SELECT media_id FROM catalog.business_change WHERE id = $1', [changeId]))[0]?.media_id ?? '';
const change = (id: string, who = editor): Promise<AdminChange> => ok<AdminChange>(who, 'GET', `business-changes/${id}`, 'AdminBusinessChange');
const settle = (who: Who, c: { id: string; version: number }, body: Record<string, unknown>) =>
  call<AdminChange & Problem>('POST', `/admin/v1/business-changes/${c.id}/decision`, who.client, { note: 'Kontrol edildi.', version: c.version, ...body });
const draftOf = (place: string = S.placeBungalow) => ok<Draft>(editor, 'GET', `places/${place}`, 'AdminPlace');

async function staff(label: string, ...roles: string[]): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client: jar, me } = await signIn(account, PASSWORD);
  for (const role of roles) await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(jar);
  return { account, client: jar, id: me.id };
}
const no = (who: Who, method: string, path: string, body?: unknown) => call<Problem>(method, `/admin/v1/${path}`, who.client, body);
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(admin(`#/components/schemas/${schema}`, r.body), [], `${method} ${path}`);
  return r.body;
}
/** Yeniden doğrulama gerçekte şifre ve kodla yapılır (admin-outbound.int); burada yalnız damgası verilir. */
const reauth = (who: Who) => asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [who.id]);
const review = (id: string, who = verifier): Promise<AdminClaim> => ok<AdminClaim>(who, 'GET', `business-claims/${id}`, 'AdminBusinessClaim');
const decide = (who: Who, c: { id: string; version: number }, body: Record<string, unknown>) =>
  call<AdminClaim & Problem>('POST', `/admin/v1/business-claims/${c.id}/decision`, who.client, { note: 'Belgeler incelendi.', version: c.version, ...body });
const phoneOk = async (id: string, who = verifier): Promise<AdminClaim> =>
  ok<AdminClaim>(who, 'POST', `business-claims/${id}/phone-check`, 'AdminBusinessClaim', { result: 'confirmed', source: 'official_list', note: 'Santraldan arandı, başvuru doğrulandı.', version: (await review(id, who)).version });
async function approve(id: string, who = verifier): Promise<AdminClaim> {
  const c = await phoneOk(id, who);
  await reauth(who);
  const r = await decide(who, c, { action: 'approve', proofs: ['document_reviewed', 'phone_call'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}
const events = (type: string, id: string) =>
  asOwner<{ id: string; payload: Record<string, unknown> }>('SELECT id, payload FROM platform.outbox WHERE event_type = $1 AND aggregate_id = $2 ORDER BY id', [type, id]);
/** Olayı bildirim işçisi gibi işler; ikinci çalışma aynı satırları üretmez. */
async function deliver(type: string, id: string): Promise<void> {
  for (const e of await events(type, id)) for (let i = 0; i < 2; i++) await fanout.handle({ eventId: e.id, eventType: type as EventType, payload: e.payload });
}
const notices = (userId: string) =>
  asOwner<{ type: string; title: string; body: string; trip_id: string | null }>('SELECT type, title, body, trip_id FROM notifications.notification WHERE recipient_user_id = $1 ORDER BY id', [userId]);
const mails = (userId: string) => asOwner<{ id: string; template_code: string; status: string }>('SELECT id, template_code, status FROM notifications.email_outbox WHERE scope_user_id = $1 ORDER BY id', [userId]);
async function flag(on: boolean): Promise<void> {
  await asOwner(`UPDATE platform.feature_flag SET enabled = $1 WHERE key = 'business.enabled'`, [on]);
  site?.get(FeatureFlags, { strict: false }).invalidate();
}
async function wipe(): Promise<void> {
  await asOwner(`UPDATE media.media SET deleted_at = coalesce(deleted_at, now()) WHERE uploader_kind = 'business'`);
  await asOwner('DELETE FROM catalog.business_change');
  await asOwner('DELETE FROM catalog.place_member');
  await asOwner('DELETE FROM catalog.business_claim');
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  root = await mkdtemp(join(tmpdir(), 'travel-business-int-'));
  useTestEnv({ MEDIA_STORE_DIR: root });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  const wide = ['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive', 'business-write', 'business-upload'];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-isl-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(wide.map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  panel = await createAdminApp();
  await panel.listen(0, '127.0.0.1');
  adminBase = `http://127.0.0.1:${(panel.getHttpServer().address() as AddressInfo).port}`;

  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  store = new FileMediaStore(root, 0);
  processor = new MediaProcessHandler(worker.db, store, new MediaImageProcessor(), new AuditRecorder(), new JobRegistry());
  const keys = { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string };
  const transport: MailTransport = {
    send: (mail) => {
      sent.push(mail);
      return Promise.resolve({ providerMessageId: `t-${mail.id}`, duplicate: false });
    },
  };
  email = new EmailSendHandler(worker.db, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://yonetim.ornek.app', retryBaseMs: 1 } as unknown as WorkerConfig, keys, transport, new JobRegistry(), testMonitor());
  fanout = new NotifyFanoutHandler(worker.db, new JobRegistry(), new NoticeMailer(keys, new Outbox()), new PushDispatcher(new DisabledPushTransport(), new Outbox()));
  await wipe();
  verifier = await staff('isl-ver', 'ops_verifier');
  verifier2 = await staff('isl-ver2', 'ops_verifier');
  boss = await staff('isl-yon', 'admin');
  editor = await staff('isl-ed', 'ops_editor');
  moderator = await staff('isl-mod', 'moderator');
  await flag(true);
});

after(async () => {
  await flag(false).catch(() => undefined);
  await wipe().catch(() => undefined);
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [[verifier, verifier2, boss, editor, moderator].map((w) => w.id)]).catch(() => undefined);
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL').catch(() => undefined);
  await site?.close();
  await panel?.close();
  await worker.db.destroy();
  await rm(root, { recursive: true, force: true });
});

test('bayrak kapalıyken bütün uçlar 404; açıkken girişsiz istek 401 ve CSRF zorunlu', async () => {
  const a = await person('bayrak');
  const id = '01900000-0000-7000-8000-0000000000aa';
  const all: [string, string, unknown?][] = [
    ['GET', 'business/places'], ['GET', 'business/claims'], ['GET', `business/claims/${id}`], ['POST', 'business/claims', input()],
    ['PATCH', `business/claims/${id}`, { businessName: 'Deneme', applicantName: 'Deneme', applicantRole: 'owner', phone: '+905550000001', version: 1 }],
    ['DELETE', `business/claims/${id}/documents/${id}`], ['POST', `business/claims/${id}/submit`, { version: 1 }], ['POST', `business/claims/${id}/withdraw`, { version: 1 }],
    ['POST', `business/claims/${id}/appeal`, { version: 1, text: 'Belgem geçerli, yeniden bakın.' }],
    ['GET', `business/places/${id}`], ['GET', `business/places/${id}/changes`], ['POST', `business/places/${id}/changes`, { fields: { name: 'Yeni Ad' } }],
    ['POST', `business/changes/${id}/withdraw`, { version: 1 }], ['GET', `business/changes/${id}/photo`],
  ];
  await flag(false);
  assert.equal((await api<{ businessPanel: boolean }>(null, 'GET', 'client-config')).body.businessPanel, false);
  for (const [m, path, body] of all) problem(await api(a, m, path, body, key()), 404, 'not-found');
  problem(await upload(a, id, await photo()), 404, 'not-found');
  problem(await addPhoto(a, await photo(), {}, id), 404, 'not-found');
  problem(await addDocument(a, await photo(), 'license', id), 404, 'not-found');
  await flag(true);
  assert.equal((await api<{ businessPanel: boolean }>(null, 'GET', 'client-config')).body.businessPanel, true);
  for (const [m, path, body] of all) assert.equal((await api(null, m, path, body, key())).status, 401, `${m} ${path}`);
  problem(await api({ ...a, csrf: 'yanlis' }, 'POST', 'business/claims', input(), key()), 403, 'csrf-failed');
  assert.equal((await claimsOf(a)).length, 0);
});

test('başvurudan yönetime: belge taranır, iki kanıtla onaylanır, tesis panelde görünür, erişim kaldırılınca kapanır', async () => {
  const a = await person('sahip');
  const c = await start(a, { licenseNumber: ' syn-000001 ', statement: 'Tesisi <b>biz</b> işletiyoruz.\r\nTeşekkürler.' });
  assert.deepEqual([c.status, c.placeId, c.phone, c.licenseNumber, c.statement, c.disputed], ['draft', S.placeBungalow, '+905550000001', 'syn-000001', 'Tesisi <b>biz</b> işletiyoruz.\nTeşekkürler.', false]);
  assert.deepEqual(await placesOf(a), [], 'başvuru yetki vermez (AZ-01)');
  // Gönderilmemiş başvuru yönetime görünmez.
  problem(await no(verifier, 'GET', `business-claims/${c.id}`), 404, 'not-found');
  problem(await api(a, 'POST', `business/claims/${c.id}/submit`, { version: 1 }), 422, 'validation-failed', '/documents');

  const up = await upload(a, c.id, await photo(), 'license');
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.deepEqual(client('#/components/schemas/BusinessClaim', up.body), []);
  const doc = up.body.documents[0] as Doc;
  assert.deepEqual([doc.type, doc.state], ['license', 'pending']);
  problem(await api(a, 'POST', `business/claims/${c.id}/submit`, { version: 1 }), 422, 'validation-failed', '/documents');
  assert.deepEqual((await events('media.uploaded', doc.id)).map((e) => e.payload), [{ mediaId: doc.id }]);
  await scan(doc.id);
  const [m] = await asOwner<{ state: string; final_prefix: string; exif_stripped: boolean; uploaded_by_admin_id: string | null; uploaded_by_user_id: string }>(
    'SELECT state, final_prefix, exif_stripped, uploaded_by_admin_id, uploaded_by_user_id FROM media.media WHERE id = $1', [doc.id]);
  assert.deepEqual(m, { state: 'clean', final_prefix: 'private', exif_stripped: true, uploaded_by_admin_id: null, uploaded_by_user_id: a.userId });
  assert.equal((await api(a, 'GET', `photos/${doc.id}/small`)).status, 404, 'belge herkese açık adresten sunulmaz (FIL-04)');

  const s = await good<Claim>(a, 'POST', `business/claims/${c.id}/submit`, 'BusinessClaim', { version: 1 });
  assert.equal(s.status, 'submitted');
  problem(await upload(a, c.id, await photo()), 409, 'invalid-state');
  problem(await api(a, 'PATCH', `business/claims/${c.id}`, { businessName: 'Yeni Ad', applicantName: 'Deneme Kişi', applicantRole: 'owner', phone: '+905550000001', version: s.version }), 409, 'invalid-state');

  // Yönetim: yalnız doğrulayıcı ve yönetici okur (AZ-05); kararı yalnız doğrulayıcı verir.
  for (const who of [editor, moderator]) {
    for (const path of ['business-claims', `business-claims/${c.id}`, 'business-members']) problem(await no(who, 'GET', path), 403, 'forbidden');
    problem(await no(who, 'GET', `media/${doc.id}`), 404, 'not-found');
  }
  problem(await decide(boss, s, { action: 'reject', rejectCode: 'document_unreadable' }), 403, 'forbidden');
  const list = await ok<{ items: { id: string; signals: AdminClaim['signals'] }[] }>(boss, 'GET', 'business-claims?status=submitted', null);
  assert.ok(list.items.some((x) => x.id === c.id));
  let v = await review(c.id);
  assert.deepEqual(v.signals, { emailDomain: false, licenseMatch: true, phoneListed: false, cleanDocuments: 1 });
  assert.ok(!JSON.stringify(v).includes(a.email), 'e-posta maskeli (DAT-01)');

  // Belge: doğrulayıcı kişiye bağlı biletle açar; editör ve moderatör bilet alamaz (FIL-04).
  const ticket = await ok<{ url: string }>(verifier, 'POST', `media/${doc.id}/download-url`, null, undefined, 201);
  const jar = (who: Who): Record<string, string> => ({ cookie: [...who.client.jar].map(([k, x]) => `${k}=${x}`).join('; ') });
  const file = await fetch(`${adminBase}${ticket.url}`, { headers: jar(verifier) });
  assert.deepEqual([file.status, file.headers.get('content-type')], [200, 'image/jpeg']);
  assert.ok(!Buffer.from(await file.arrayBuffer()).includes('GizliMarka'), 'konum ve cihaz bilgisi silinmiş (FIL-02)');
  assert.equal((await fetch(`${adminBase}${ticket.url}`, { headers: jar(boss) })).status, 404, 'bilet başkasında geçmez');
  for (const who of [editor, moderator]) assert.ok([403, 404].includes((await no(who, 'POST', `media/${doc.id}/download-url`)).status));
  problem(await decide(verifier, v, { action: 'approve', proofs: ['license_match', 'phone_call'] }), 401, 'reauth-required');
  await reauth(verifier);
  problem(await decide(verifier, v, { action: 'approve', proofs: ['license_match'] }), 422, 'validation-failed', '/proofs');
  problem(await decide(verifier, v, { action: 'approve', proofs: ['document_reviewed', 'phone_call'] }), 422, 'validation-failed', '/proofs');
  problem(await decide(verifier, v, { action: 'approve', proofs: ['license_match', 'email_domain'] }), 422, 'validation-failed', '/proofs');
  v = await phoneOk(c.id);
  assert.equal(v.phoneCheck?.result, 'confirmed');
  problem(await decide(verifier, { id: c.id, version: v.version - 1 }, { action: 'approve', proofs: ['license_match', 'phone_call'] }), 409, 'version-conflict');
  const done = await decide(verifier, v, { action: 'approve', proofs: ['license_match', 'phone_call'] });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'approved');

  const places = await placesOf(a);
  assert.equal(places.length, 1);
  assert.deepEqual(client('#/components/schemas/BusinessPlace', places[0]), []);
  assert.deepEqual([places[0]?.placeId, places[0]?.role, places[0]?.licenseState], [S.placeBungalow, 'owner', 'verified']);
  assert.ok(Date.parse(places[0]?.restrictedUntil as string) > Date.now() + 6 * 86_400_000, 'yeni sahip 7 gün kısıtlı');

  // Haber: uygulama içi tek satır; e-postada tesis adı ve karar yok, giriş adresi var (MAIL-01, DAT-01).
  assert.deepEqual((await events('business.claim_decided', c.id)).map((e) => e.payload), [{ claimId: c.id, outcome: 'approved' }]);
  await deliver('business.claim_decided', c.id);
  const inbox = await notices(a.userId);
  assert.equal(inbox.length, 1);
  assert.deepEqual([inbox[0]?.type, inbox[0]?.trip_id], ['business_claim', null]);
  const [mail, ...extra] = await mails(a.userId);
  assert.ok(mail && extra.length === 0);
  assert.equal(mail.template_code, 'business_notice');
  sent.length = 0;
  await email.handle({ emailOutboxId: mail.id }, { isFinalAttempt: false } as never);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.text.match(/https?:\/\/\S+/g), ['https://ornek.app/isletme/giris', 'https://ornek.app/iletisim'], 'iletide başka bağlantı yok');
  assert.ok(!sent[0]?.text.includes(inbox[0]?.title ?? '-'), 'tesis adı e-postada yok');

  // Erişim: yönetici gerekçeyle ve yeniden doğrulamayla kaldırır; doğrulayıcı kaldıramaz.
  const members = await ok<{ items: Member[] }>(boss, 'GET', `business-members?placeId=${S.placeBungalow}&state=active`, null);
  const mine = members.items[0] as Member;
  const revoke = (who: Who, version = mine.version) => no(who, 'POST', `business-members/${mine.id}/revoke`, { reason: 'Sahiplik belgesi geçersiz çıktı.', version });
  problem(await revoke(boss), 401, 'reauth-required');
  problem(await revoke(verifier), 403, 'forbidden');
  await reauth(boss);
  problem(await revoke(boss, 9), 409, 'invalid-state');
  assert.equal((await placesOf(a)).length, 1);
  assert.equal((await revoke(boss)).status, 204);
  problem(await revoke(boss), 409, 'invalid-state');
  assert.deepEqual(await placesOf(a), []);
  await deliver('business.access_ended', S.placeBungalow);
  assert.deepEqual((await notices(a.userId)).map((n) => n.type), ['business_claim', 'business_access']);
  // Veri dökümü (ACC-07): başvuru ve biten üyelik kişinin kendi dökümünde; iç not yok.
  const [dump] = await asOwner<{ d: { businessClaims: Record<string, unknown>[]; placeMemberships: Record<string, unknown>[] } }>('SELECT identity.data_export_document($1) AS d', [a.userId]);
  assert.deepEqual(client('#/components/schemas/DataExportDocument', dump?.d), []);
  assert.deepEqual([dump?.d.businessClaims.length, dump?.d.placeMemberships[0]?.revokeReason], [1, 'admin']);
  assert.ok(!JSON.stringify(dump?.d).includes('Sahiplik belgesi geçersiz çıktı.'));
  const log = await asOwner<{ action: string; outcome: string }>(
    `SELECT action, outcome FROM platform.audit_log WHERE action LIKE 'catalog.business_claim.%' AND object_id = $1 AND outcome = 'success' ORDER BY id`, [c.id]);
  assert.deepEqual(log.map((x) => x.action.split('.')[2]), ['start', 'add_document', 'submit', 'phone_check', 'approve']);
});

test('başkasının başvurusu olmayan başvuruyla aynı: her uçta 404, hiçbir şey değişmez (AZ-02, AZ-04)', async () => {
  const a = await person('bola-a');
  const b = await person('bola-b');
  const c = await start(a, { placeId: S.placeCamp });
  const up = await upload(a, c.id, await photo());
  const doc = up.body.documents[0]?.id ?? '';
  const ghost = '01900000-0000-7000-8000-0000000000ff';
  const update = { businessName: 'Ele Geçirildi', applicantName: 'Başka Biri', applicantRole: 'owner', phone: '+905550000009', version: 1 };
  for (const id of [c.id, ghost, 'bozuk']) {
    problem(await api(b, 'GET', `business/claims/${id}`), 404, 'not-found');
    problem(await api(b, 'PATCH', `business/claims/${id}`, update), 404, 'not-found');
    problem(await api(b, 'DELETE', `business/claims/${id}/documents/${doc}`), 404, 'not-found');
    problem(await upload(b, id, await photo()), 404, 'not-found');
    for (const [action, body] of [['submit', { version: 1 }], ['withdraw', { version: 1 }], ['appeal', { version: 1, text: 'Bu başvuru bana ait değil.' }]] as const) {
      problem(await api(b, 'POST', `business/claims/${id}/${action}`, body), 404, 'not-found');
    }
  }
  // Kendi başvurusundan başkasının belgesi silinemez.
  const own = await start(b, { placeId: S.placeAtv });
  problem(await api(b, 'DELETE', `business/claims/${own.id}/documents/${doc}`), 404, 'not-found');
  assert.deepEqual((await claimsOf(b)).map((x) => x.id), [own.id]);
  const still = await claimOf(a, c.id);
  assert.deepEqual([still.status, still.businessName, still.version, still.documents.map((d) => d.id)], ['draft', 'Deneme Turizm Ltd.', 1, [doc]]);
});

test('belge: yalnız görsel, 10 MiB ve 6 dosya; yarıda kalan ya da sahte dosya iz bırakmaz (FIL-01, FIL-02, RES-01)', async () => {
  const a = await person('belge');
  const c = await start(a, { placeId: S.placeCafe });
  const bytes = await photo();
  const files = async () => (await readdir(join(root, 'quarantine'), { recursive: true }).catch(() => [])).filter((n) => /\/[0-9a-f]{48}/.test(n)).length;
  const before = await files();
  problem(await upload(a, c.id, bytes, 'tax_plate', { 'content-type': 'application/pdf' }), 415, 'unsupported-media-type');
  problem(await upload(a, c.id, bytes, 'tax_plate', { 'content-type': 'image/svg+xml' }), 415, 'unsupported-media-type');
  problem(await upload(a, c.id, bytes, 'tax_plate', { 'content-type': 'image/jpeg', 'content-encoding': 'gzip' }), 415, 'unsupported-media-type');
  problem(await upload(a, c.id, bytes, 'pasaport'), 422, 'validation-failed', '#/query/type');
  problem(await api(a, 'POST', `business/claims/${c.id}/documents`, bytes, { 'content-type': 'image/jpeg' }), 422, 'validation-failed', '#/query/type');
  problem(await upload(a, c.id, new Uint8Array(0)), 422, 'validation-failed');
  // Bildirilen boyut sınırın üstünde: gövde hiç okunmaz.
  assert.equal(await rawUpload(a, c.id, { 'content-length': String(10 * 1024 * 1024 + 1) }, Buffer.alloc(1024)), 413);
  // Bildirilenden kısa kesilen gövde: kayıt ve dosya kalmaz.
  await rawUpload(a, c.id, { 'content-length': '50000' }, Buffer.alloc(1000), true);
  for (let i = 0; i < 40 && (await claimOf(a, c.id)).documents.length > 0; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual((await claimOf(a, c.id)).documents, []);
  assert.equal(await files(), before, 'karantinada dosya kalmadı');

  // Görsel gibi gösterilen başka dosya taramada reddedilir ve gönderimi açmaz.
  const fake = await upload(a, c.id, new Uint8Array(randomBytes(4096)));
  assert.equal(fake.status, 201);
  const bad = fake.body.documents[0] as Doc;
  await scan(bad.id);
  assert.equal((await claimOf(a, c.id)).documents[0]?.state, 'rejected');
  problem(await api(a, 'POST', `business/claims/${c.id}/submit`, { version: c.version }), 422, 'validation-failed', '/documents');
  assert.equal((await api(a, 'DELETE', `business/claims/${c.id}/documents/${bad.id}`)).status, 204);

  for (let i = 0; i < 6; i++) assert.equal((await upload(a, c.id, bytes)).status, 201);
  problem(await upload(a, c.id, bytes), 422, 'validation-failed', '/documents');
  assert.equal((await claimOf(a, c.id)).documents.length, 6);
});

test('itiraz: bugünkü sahibe haber gider, 7 gün dolmadan karar yok; el değişince eski sahibin erişimi biter (BUS-05)', async () => {
  const a = await person('eski-sahip');
  const b = await person('yeni-sahip');
  await approve((await submitted(a, { placeId: S.placeTrail })).id);
  problem(await api(a, 'POST', 'business/claims', input({ placeId: S.placeTrail }), key()), 409, 'invalid-state');

  const c = await submitted(b, { placeId: S.placeTrail, phone: '+905550000002' });
  assert.equal(c.disputed, true);
  assert.ok(!JSON.stringify(c).includes(a.userId) && !JSON.stringify(c).includes(a.email), 'bugünkü sahibin kim olduğu söylenmez');
  await deliver('business.claim_disputed', c.id);
  assert.deepEqual((await notices(a.userId)).map((n) => n.type), ['business_dispute']);
  assert.equal((await mails(a.userId)).length, 1);
  // Geri çekip yeniden göndermek sahibe ikinci e-posta göndermez (RES-01).
  await good(b, 'POST', `business/claims/${c.id}/withdraw`, 'BusinessClaim', { version: c.version });
  const again = await submitted(b, { placeId: S.placeTrail, phone: '+905550000002' });
  await deliver('business.claim_disputed', again.id);
  assert.equal((await notices(a.userId)).length, 2);
  assert.equal((await mails(a.userId)).length, 1, 'günde en çok bir e-posta');

  let v = await phoneOk(again.id);
  assert.deepEqual([v.currentOwner?.isApplicant, v.decidableAt !== null], [false, true]);
  await reauth(verifier);
  const yes = { action: 'approve', proofs: ['document_reviewed', 'phone_call'] };
  problem(await decide(verifier, v, yes), 422, 'validation-failed', '/action');
  await asOwner(`UPDATE catalog.business_claim SET owner_notified_at = now() - interval '7 days 1 minute' WHERE id = $1`, [again.id]);
  v = await review(again.id);
  const done = await decide(verifier, v, yes);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([(await placesOf(a)).length, (await placesOf(b)).length], [0, 1]);
  assert.deepEqual((await events('business.access_ended', S.placeTrail)).map((e) => e.payload), [{ placeId: S.placeTrail, userId: a.userId, reason: 'replaced' }]);
});

test('ret ve itiraz: neden görünür, itiraza başka kişi bakar, ikinci itiraz yok (BUS-01, AZ-05)', async () => {
  const a = await person('ret');
  const c = await submitted(a, { placeId: S.placeGlamping });
  problem(await decide(verifier, c, { action: 'reject' }), 422, 'validation-failed', '/rejectCode');
  problem(await decide(verifier, c, { action: 'request_info' }), 422, 'validation-failed', '/message');
  const asked = await decide(verifier, c, { action: 'request_info', message: 'Vergi levhasının okunaklı bir fotoğrafını yükle.' });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  let mine = await claimOf(a, c.id);
  assert.deepEqual([mine.status, mine.message], ['info_requested', 'Vergi levhasının okunaklı bir fotoğrafını yükle.']);
  mine = await good<Claim>(a, 'POST', `business/claims/${c.id}/submit`, 'BusinessClaim', { version: mine.version });
  // Bilgi haberi geç işlenirse gitmez: başvuru yeniden gönderildi.
  await deliver('business.claim_decided', c.id);
  assert.deepEqual(await notices(a.userId), []);

  assert.equal((await decide(verifier, mine, { action: 'reject', rejectCode: 'document_unreadable', message: 'Belgede işletme adı okunmuyor.' })).status, 200);
  mine = await claimOf(a, c.id);
  assert.deepEqual([mine.status, mine.rejectCode, mine.canAppeal], ['rejected', 'document_unreadable', true]);
  assert.ok(!JSON.stringify(mine).includes('Belgeler incelendi.'), 'iç not başvurana gitmez');
  problem(await api(a, 'POST', `business/claims/${c.id}/appeal`, { version: mine.version, text: '   kısa   ' }), 422, 'validation-failed', '/text');
  mine = await good<Claim>(a, 'POST', `business/claims/${c.id}/appeal`, 'BusinessClaim', { version: mine.version, text: 'Belgede işletme adı sağ üstte yazıyor.' });
  assert.equal(mine.status, 'submitted');
  assert.equal((await review(c.id)).canDecide, false);
  problem(await decide(verifier, mine, { action: 'reject', rejectCode: 'document_unreadable' }), 403, 'four-eyes-violation');
  assert.equal((await decide(verifier2, mine, { action: 'reject', rejectCode: 'not_authorized' })).status, 200);
  mine = await claimOf(a, c.id);
  assert.equal(mine.canAppeal, false);
  problem(await api(a, 'POST', `business/claims/${c.id}/appeal`, { version: mine.version, text: 'Bir kez daha bakmanızı istiyorum.' }), 409, 'invalid-state');
});

test('göndermek yakın zamanda kodla giriş ister; şifreyle açılan ya da eski oturum yetmez (AUT-05)', async () => {
  const pw = await person('sifre', 'example.test', { authenticated: true, passwordOnly: true });
  const old = await person('eski');
  for (const who of [pw, old]) {
    const c = await start(who, { placeId: S.placeCafe });
    if (who === old) await asOwner(`UPDATE identity.session SET authenticated_at = now() - interval '11 minutes' WHERE user_id = $1`, [who.userId]);
    problem(await api(who, 'POST', `business/claims/${c.id}/submit`, { version: 1 }), 401, 'reauth-required');
    problem(await api(who, 'POST', `business/claims/${c.id}/appeal`, { version: 1, text: 'Yeniden incelenmesini istiyorum.' }), 401, 'reauth-required');
  }
});

test('girdi: hatalar alan alan döner, tekrar anahtarı ikinci başvuru açmaz, sürüm çakışması güncel kaydı verir (INP-01, PRS-01, BUS-02)', async () => {
  const a = await person('girdi');
  const post = (body: unknown, extra = key()) => api<{ id: string } & Problem>(a, 'POST', 'business/claims', body, extra);
  problem(await post(input({ rol: 'admin' })), 422, 'validation-failed');
  problem(await post(input({ applicantUserId: '01900000-0000-7000-8000-0000000000aa' })), 422, 'validation-failed');
  const bad = await post(input({ businessName: 'Ad\u202Eters', applicantName: '  ', phone: '+90 000 11', licenseNumber: '--' }));
  assert.equal(bad.status, 422);
  assert.deepEqual(bad.body.errors?.map((e) => e.pointer).sort(), ['/applicantName', '/businessName', '/licenseNumber', '/phone']);
  problem(await post(input({ proposed: { name: 'Yeni', category: 'food', districtId: S.placeCamp } })), 422, 'validation-failed', '/placeId');
  problem(await post({ ...input(), placeId: undefined }), 422, 'validation-failed', '/placeId');
  problem(await post({ ...input(), placeId: undefined, proposed: { name: 'Yeni Kamp', category: 'accommodation', districtId: S.placeCamp } }), 422, 'validation-failed', '/proposed/districtId');
  problem(await post(input({ placeId: '01900000-0000-7000-8000-0000000000ff' })), 404, 'not-found');
  problem(await post(input({ placeId: '01900000-0000-7000-8000-000000000f07' })), 404, 'not-found');
  assert.equal((await api(a, 'POST', 'business/claims', input())).status, 400, 'tekrar anahtarı zorunlu');

  const k = key();
  const first = await post(input({ placeId: S.placeCafe }), k);
  const second = await post(input({ placeId: S.placeCafe }), k);
  assert.deepEqual([first.status, second.status, second.body.id, second.headers.get('idempotent-replayed')], [201, 201, first.body.id, 'true']);
  problem(await post(input({ placeId: S.placeCafe })), 409, 'invalid-state');

  const [d] = await asOwner<{ id: string }>('SELECT id FROM geo.v_district ORDER BY id LIMIT 1');
  const fresh = await start(a, { placeId: undefined, proposed: { name: 'Deneme Yeni Kamp', category: 'accommodation', districtId: d?.id, note: 'Köy yolunun sonu' } });
  assert.equal(fresh.placeId, null);
  const edit = { businessName: 'Deneme Kamp İşletmesi', applicantName: 'Deneme Kişi', applicantRole: 'authorized', phone: '+905550000003' };
  problem(await api(a, 'PATCH', `business/claims/${fresh.id}`, { ...edit, version: 1 }), 422, 'validation-failed', '/proposed');
  const proposed = { name: 'Deneme Yeni Kamp 2', category: 'accommodation', districtId: d?.id };
  const next = await good<Claim>(a, 'PATCH', `business/claims/${fresh.id}`, 'BusinessClaim', { ...edit, proposed, version: 1 });
  assert.deepEqual([next.version, next.businessName], [2, 'Deneme Kamp İşletmesi']);
  const stale = await api<Problem & { currentVersion: number; current: Claim }>(a, 'PATCH', `business/claims/${fresh.id}`, { ...edit, proposed, version: 1 });
  problem(stale, 409, 'version-conflict');
  assert.deepEqual([stale.body.currentVersion, stale.body.current.id], [2, fresh.id]);

  // Yeni tesiste karar, katalogda açılmış tesise bağlanarak verilir.
  const doc = await upload(a, fresh.id, await photo());
  await scan(doc.body.documents[0]?.id ?? '');
  await good(a, 'POST', `business/claims/${fresh.id}/submit`, 'BusinessClaim', { version: 2 });
  const v = await phoneOk(fresh.id);
  await reauth(verifier);
  const yes = { action: 'approve', proofs: ['document_reviewed', 'phone_call'] };
  problem(await decide(verifier, v, yes), 422, 'validation-failed', '/placeId');
  problem(await decide(verifier, v, { ...yes, placeId: '01900000-0000-7000-8000-0000000000ff' }), 422, 'validation-failed', '/placeId');
  assert.equal((await decide(verifier, v, { ...yes, placeId: '01900000-0000-7000-8000-000000000f07' })).status, 200);
  assert.deepEqual((await placesOf(a)).map((p) => [p.placeId, p.status]), [['01900000-0000-7000-8000-000000000f07', 'draft']]);
});

test('açık başvuru 5, gönderim günde 10 ile sınırlı; başarısız gönderim sayaca yazılmaz (RES-01)', async () => {
  const a = await person('sinir');
  const [d] = await asOwner<{ id: string }>('SELECT id FROM geo.v_district ORDER BY id LIMIT 1');
  const fresh = (i: number) => start(a, { placeId: undefined, proposed: { name: `Sınır Kampı ${i}`, category: 'accommodation', districtId: d?.id } });
  const [c] = [await fresh(0), await fresh(1), await fresh(2), await fresh(3), await fresh(4)];
  problem(await api(a, 'POST', 'business/claims', input(), key()), 422, 'validation-failed');
  for (let i = 0; i < 12; i++) problem(await api(a, 'POST', `business/claims/${c.id}/submit`, { version: 1 }), 422, 'validation-failed', '/documents');
  const up = await upload(a, c.id, await photo());
  await scan(up.body.documents[0]?.id ?? '');
  let version = c.version;
  for (let i = 0; i < 10; i++) {
    const s = await good<Claim>(a, 'POST', `business/claims/${c.id}/submit`, 'BusinessClaim', { version });
    await asOwner(`UPDATE catalog.business_claim SET status = 'info_requested', message = 'Deneme.' WHERE id = $1`, [c.id]);
    version = s.version;
  }
  const over = await api(a, 'POST', `business/claims/${c.id}/submit`, { version });
  problem(over, 429, 'rate-limited');
  assert.equal((await claimOf(a, c.id)).status, 'info_requested', 'sınırda işlem geri alınır');
});

/** `fetch` gövde boyunu yanlış bildiremez: ham HTTP. Yanıt gelmeden kapanırsa 0. */
function rawUpload(who: Actor, id: string, headers: Record<string, string>, body: Buffer, cut = false): Promise<number> {
  const url = new URL(`${base}/v1/business/claims/${id}/documents?type=other`);
  return new Promise((resolve) => {
    const req = request(
      { host: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, method: 'POST', headers: { origin: ORIGIN, cookie: who.cookie, [CSRF_HEADER]: who.csrf, 'content-type': 'image/jpeg', ...headers } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
        res.on('end', () => req.destroy());
      },
    );
    req.on('error', () => resolve(0));
    req.write(body);
    if (cut) setTimeout(() => req.destroy(), 150);
  });
}

test('bilgi önerisi: önceki değeri sunucu okur, yalnız değişen alan gider, seçilen alan taslağa kaynağıyla girer, yayın ikinci kişinin onayıyla (ADM-02, BUS-02)', async () => {
  await wipe();
  const owner = await join_(await person('oneri-sahip'), 'owner');
  const helper = await join_(await person('oneri-editor'), 'editor');
  const d = await detail(owner);
  assert.deepEqual([d.role, d.info.name, d.info.capacityTotal, d.openInfo, d.pending], ['owner', 'Göl Kenarı Bungalov', 16, null, { info: 0, photo: 0, document: 0 }]);
  problem(await propose(owner, { name: d.info.name, tags: [...d.info.tags].reverse(), petPolicy: d.info.petPolicy, seasons: d.info.seasons }), 422, 'validation-failed', '/fields');
  problem(await api(owner, 'POST', `business/places/${S.placeBungalow}/changes`, { fields: { capacityTotal: 18 } }), 400, 'idempotency-key-missing');

  const phone = d.info.contacts.find((c) => c.type === 'phone');
  assert.ok(phone);
  const contacts = [{ type: 'website', value: 'https://gol-kenari-bungalov.test/' }, { type: 'phone', value: '0264 000 00 07' }, phone];
  const k = key();
  const sent_ = { name: ' Göl Kenarı Bungalov ', capacityTotal: 18, tags: ['quiet', 'lakeside', 'parking'], contacts };
  const first = await propose(helper, sent_, 'Yeni ünite açtık.', S.placeBungalow, k);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const again = await propose(helper, sent_, 'Yeni ünite açtık.', S.placeBungalow, k);
  assert.deepEqual([again.body.id, again.headers.get('idempotent-replayed')], [first.body.id, 'true']);
  const c = first.body;
  assert.deepEqual(client('#/components/schemas/BusinessChange', c), []);
  assert.deepEqual(Object.keys(c.fields ?? {}).sort(), ['capacityTotal', 'contacts', 'tags'], 'aynı kalan ad gönderilmez');
  assert.deepEqual([c.before?.capacityTotal, c.fields?.tags], [16, ['lakeside', 'parking', 'quiet']]);
  problem(await propose(owner, { capacityTotal: 20 }), 409, 'invalid-state');
  assert.equal((await detail(owner)).openInfo?.id, c.id);
  assert.deepEqual((await asOwner<{ after: unknown }>(`SELECT after FROM platform.audit_log WHERE action = 'catalog.business_change.propose' AND object_id = $1`, [c.id])).map((x) => x.after),
    [{ placeId: S.placeBungalow, kind: 'info', fields: ['capacityTotal', 'contacts', 'tags'] }], 'kayda değer değil, alan adı yazılır (LOG-02)');

  // Yönetim: editör karar verir; doğrulayıcı ve yönetici okur, moderatör göremez (AZ-05).
  problem(await no(moderator, 'GET', 'business-changes'), 403, 'forbidden');
  problem(await no(moderator, 'GET', `business-changes/${c.id}`), 403, 'forbidden');
  for (const who of [verifier, boss]) {
    assert.equal((await change(c.id, who)).canDecide, false);
    problem(await settle(who, c, { action: 'accept', fields: ['tags'] }), 403, 'forbidden');
  }
  const before = await draftOf();
  const a = await change(c.id);
  assert.deepEqual([a.canDecide, a.proposer?.role, a.current?.capacityTotal], [true, 'editor', 16]);
  assert.ok(!JSON.stringify(a).includes(helper.email), 'e-posta maskeli (DAT-01)');
  problem(await settle(editor, a, { action: 'accept' }), 422, 'validation-failed', '/fields');
  problem(await settle(editor, a, { action: 'accept', fields: ['name'] }), 422, 'validation-failed', '/fields');
  problem(await settle(editor, a, { action: 'reject' }), 422, 'validation-failed', '/rejectCode');
  problem(await settle(editor, { ...a, version: 9 }, { action: 'accept', fields: ['tags'] }), 409, 'version-conflict');
  assert.equal((await draftOf()).version, before.version, 'başarısız karar taslağa dokunmaz');

  const done = await settle(editor, a, { action: 'accept', fields: ['capacityTotal', 'contacts'], message: 'Etiket değişmedi: sessizlik doğrulanamadı.' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.status, done.body.acceptedFields, done.body.live], ['accepted', ['capacityTotal', 'contacts'], false]);
  const draft = await draftOf();
  assert.deepEqual([draft.version, draft.capacityTotal, draft.tags.includes('pet_friendly')], [before.version + 1, 18, true]);
  assert.deepEqual([draft.sources['/capacityTotal']?.source, draft.sources['/capacityTotal']?.note], ['owner_document', 'Firma panelinden öneri']);
  const channels = (await ok<{ items: { type: string; value: string; verifiedAt: string | null }[] }>(editor, 'GET', `places/${S.placeBungalow}/contact-channels`, null)).items;
  const channel = (type: string, value: string) => channels.find((x) => x.type === type && x.value === value);
  assert.ok(channel('phone', phone.value)?.verifiedAt, 'kalan kanal doğrulanmış kalır');
  assert.equal(channel('phone', '+902640000007')?.verifiedAt, null, 'yeni kanal doğrulanmamış girer');
  assert.equal(channels.length, 3);
  assert.equal((await detail(owner)).info.capacityTotal, 16, 'yayındaki bilgi değişmedi');
  problem(await settle(editor, done.body, { action: 'accept', fields: ['tags'] }), 409, 'invalid-state');
  problem(await api(helper, 'POST', `business/changes/${c.id}/withdraw`, { version: done.body.version }), 409, 'invalid-state');

  // Haber yalnız önerene gider; e-postada tesis adı ve karar yok.
  assert.deepEqual((await events('business.change_decided', c.id)).map((e) => e.payload), [{ changeId: c.id, outcome: 'accepted' }]);
  await deliver('business.change_decided', c.id);
  const inbox = await notices(helper.userId);
  assert.deepEqual(inbox.map((n) => [n.type, n.title]), [['business_change', 'Göl Kenarı Bungalov']]);
  assert.match(inbox[0]?.body ?? '', /kabul edildi; son denetimden sonra/);
  assert.deepEqual([(await mails(helper.userId)).length, (await notices(owner.userId)).length], [1, 0]);

  // Kararı veren taslağın düzenleyicisidir: yayını başka biri onaylar.
  await asOwner(`UPDATE catalog.place_draft SET document = jsonb_set(document, '{contactChannels}', (SELECT jsonb_agg(c || '{"verifiedAt":"2026-12-01T00:00:00.000Z"}') FROM jsonb_array_elements(document -> 'contactChannels') c)) WHERE place_id = $1`, [S.placeBungalow]);
  const r = await ok<{ id: string; version: number }>(editor, 'POST', `places/${S.placeBungalow}/revisions`, 'Revision', { kind: 'update', placeVersion: draft.version }, 201);
  assert.equal((await changes(helper))[0]?.live, false);
  await ok(verifier, 'POST', `revisions/${r.id}/approve`, 'Revision', { revisionVersion: r.version });
  const [mine] = await changes(helper);
  assert.deepEqual([mine?.live, mine?.message, mine?.mine], [true, 'Etiket değişmedi: sessizlik doğrulanamadı.', true]);
  assert.ok(!JSON.stringify(mine).includes('Kontrol edildi.'), 'iç not işletmeye gitmez');
  assert.equal((await detail(owner)).info.capacityTotal, 18);
});

test('fotoğraf önerisi: beyanla yüklenir, taranınca kuyruğa girer, kabulde taslağa eklenir, rette dosya silinir (FIL-01, FIL-02, FIL-04)', async () => {
  await wipe();
  const owner = await join_(await person('foto-sahip'), 'owner');
  const helper = await join_(await person('foto-editor'), 'editor');
  problem(await addPhoto(helper, await photo(), { rights: '' }), 422, 'validation-failed', '#/query/rights');
  problem(await addPhoto(helper, await photo(), { alt: 'x' }), 422, 'validation-failed', '#/query/alt');
  problem(await addPhoto(helper, Buffer.from('metin'), {}, S.placeBungalow, { 'content-type': 'text/plain' }), 415, 'unsupported-media-type');
  assert.equal((await changes(helper)).length, 0, 'reddedilen istek kayıt bırakmaz');

  const up = await addPhoto(helper, await photo());
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.deepEqual([up.body.kind, up.body.alt, up.body.file?.state], ['photo', 'Göle bakan teras', 'pending']);
  problem(await no(editor, 'GET', `business-changes/${up.body.id}`), 404, 'not-found');
  assert.equal((await api(helper, 'GET', `business/changes/${up.body.id}/photo`)).status, 404, 'taranmamış dosya sunulmaz');
  const media = await mediaOf(up.body.id);
  await scan(media);
  const [m] = await asOwner<Record<string, unknown>>('SELECT state, final_prefix, exif_stripped, rights_source, uploaded_by_admin_id FROM media.media WHERE id = $1', [media]);
  assert.deepEqual(m, { state: 'clean', final_prefix: 'public', exif_stripped: true, rights_source: 'business_declaration', uploaded_by_admin_id: null });

  // Önizleme üyelere açılır; herkese açık adresten sunulmaz.
  const seen = await fetch(`${base}/v1/business/changes/${up.body.id}/photo`, { headers: { cookie: owner.cookie } });
  assert.deepEqual([seen.status, seen.headers.get('content-type'), seen.headers.get('cache-control'), seen.headers.get('x-content-type-options')], [200, 'image/webp', 'private, no-store', 'nosniff']);
  assert.match(seen.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal((await sharp(Buffer.from(await seen.arrayBuffer())).metadata()).format, 'webp');
  assert.equal((await api(null, 'GET', `photos/${media}/small`)).status, 404);

  const a = await change(up.body.id);
  assert.deepEqual([a.media?.id, a.media?.available, a.canDecide], [media, true, true]);
  problem(await settle(verifier, a, { action: 'accept' }), 403, 'forbidden');
  // Karar verilmeden tesisin fotoğraf listesine girmez ve oradan silinemez.
  const library = async () => (await ok<{ items: { id: string; alt: string | null; rights: { source: string } }[] }>(editor, 'GET', `places/${S.placeBungalow}/media`, null)).items;
  assert.ok((await library()).every((x) => x.id !== media));
  problem(await no(editor, 'DELETE', `media/${media}?version=2`), 409, 'invalid-state');
  const done = await settle(editor, a, { action: 'accept' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const inDraft = (await library()).find((x) => x.id === media);
  assert.deepEqual([inDraft?.rights.source, inDraft?.alt], ['business_declaration', 'Göle bakan teras']);

  const second = (await addPhoto(owner, await photo(), { alt: 'Kalabalık kahvaltı salonu' })).body;
  const media2 = await mediaOf(second.id);
  await scan(media2);
  const no2 = await settle(editor, await change(second.id), { action: 'reject', rejectCode: 'people_visible', message: 'Fotoğrafta tanınabilir kişiler var.' });
  assert.deepEqual([no2.status, no2.body.status, no2.body.media?.available], [200, 'rejected', false]);
  assert.ok((await asOwner<{ d: string | null }>('SELECT deleted_at AS d FROM media.media WHERE id = $1', [media2]))[0]?.d, 'reddedilen dosya silinir');
  const mine = (await changes(owner, '?kind=photo')).find((x) => x.id === second.id);
  assert.deepEqual([mine?.rejectCode, mine?.message, mine?.file?.state], ['people_visible', 'Fotoğrafta tanınabilir kişiler var.', 'removed']);
  assert.equal((await api(owner, 'GET', `business/changes/${second.id}/photo`)).status, 404);

  // Sahte imza: tarama reddeder, yönetime düşmez; işletme nedenini görür.
  const fake = (await addPhoto(owner, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(4000)]))).body;
  await scan(await mediaOf(fake.id));
  assert.equal((await changes(owner)).find((x) => x.id === fake.id)?.file?.state, 'rejected');
  problem(await no(editor, 'GET', `business-changes/${fake.id}`), 404, 'not-found');
});

test('belge ve roller: editör belge gönderemez, başkasının önerisini çekemez; belgeyi doğrulayıcı inceler; üye olmayan için hiçbiri yok (AZ-02, AZ-04, AZ-05)', async () => {
  await wipe();
  const owner = await join_(await person('belge-sahip'), 'owner');
  const helper = await join_(await person('belge-editor'), 'editor');
  const other = await join_(await person('belge-baska'), 'owner', S.placeCamp);
  problem(await addDocument(helper, await photo()), 403, 'forbidden');
  problem(await addDocument(owner, await photo(), 'pasaport'), 422, 'validation-failed', '#/query/type');
  const c = (await addDocument(owner, await photo(), 'license')).body;
  assert.deepEqual([c.kind, c.docType, c.canWithdraw], ['document', 'license', true]);
  const media = await mediaOf(c.id);
  await scan(media);
  assert.equal((await api(owner, 'GET', `business/changes/${c.id}/photo`)).status, 404, 'belge yükleyene de geri verilmez (FIL-04)');

  const missing = '01900000-0000-7000-8000-0000000000ff';
  for (const id of [c.id, missing, 'bozuk']) {
    problem(await api(other, 'POST', `business/changes/${id}/withdraw`, { version: 1 }), 404, 'not-found');
    problem(await api(other, 'GET', `business/changes/${id}/photo`), 404, 'not-found');
  }
  for (const place of [S.placeBungalow, missing, 'bozuk']) {
    problem(await api(other, 'GET', `business/places/${place}`), 404, 'not-found');
    problem(await api(other, 'GET', `business/places/${place}/changes`), 404, 'not-found');
    problem(await propose(other, { capacityTotal: 5 }, undefined, place), 404, 'not-found');
    problem(await addPhoto(other, await photo(), {}, place), 404, 'not-found');
    problem(await addDocument(other, await photo(), 'license', place), 404, 'not-found');
  }
  problem(await api(helper, 'POST', `business/changes/${c.id}/withdraw`, { version: 1 }), 403, 'forbidden');
  assert.equal((await changes(helper)).find((x) => x.id === c.id)?.canWithdraw, false);
  assert.equal((await changes(other, '', S.placeCamp)).length, 0);

  // Belgeyi editör açamaz ve karara bağlayamaz; kuyruk sayısı genel bakışta görünür.
  const queue = () => ok<{ business: { claims: number; changes: number } }>(boss, 'GET', 'overview', 'AdminOverview').then((o) => o.business.changes);
  assert.equal(await queue(), 1);
  problem(await settle(editor, c, { action: 'accept' }), 403, 'forbidden');
  assert.ok([403, 404].includes((await no(editor, 'POST', `media/${media}/download-url`)).status));
  await ok(verifier, 'POST', `media/${media}/download-url`, null, undefined, 201);
  const seen = await change(c.id, verifier);
  assert.deepEqual([seen.license?.number, seen.canDecide], ['SYN-000001', true]);
  const draft = await draftOf();
  const done = await settle(verifier, seen, { action: 'accept' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([(await draftOf()).version, await queue()], [draft.version, 0], 'belge kabulü taslağı değiştirmez');
  await deliver('business.change_decided', c.id);
  assert.match((await notices(owner.userId))[0]?.body ?? '', /belge incelendi ve kabul edildi/);

  // Editör kendi önerisini, sahip herkesinkini geri çeker.
  const p1 = (await propose(helper, { capacityTotal: 22 })).body;
  const w = await good<Change>(helper, 'POST', `business/changes/${p1.id}/withdraw`, 'BusinessChange', { version: p1.version });
  assert.equal(w.status, 'withdrawn');
  const p2 = (await addPhoto(helper, await photo())).body;
  problem(await api(owner, 'POST', `business/changes/${p2.id}/withdraw`, { version: 7 }), 409, 'version-conflict');
  assert.equal((await good<Change>(owner, 'POST', `business/changes/${p2.id}/withdraw`, 'BusinessChange', { version: p2.version })).file?.state, 'removed');
  const list = await ok<{ items: AdminChange[] }>(boss, 'GET', 'business-changes', null);
  assert.ok(list.items.every((x) => ![p1.id, p2.id].includes(x.id)), 'geri çekilen öneri yönetimde görünmez');

  // Üyelik bitince erişim biter ve haber gitmez.
  const p3 = (await propose(helper, { capacityTotal: 23 })).body;
  await asOwner(`UPDATE catalog.place_member SET revoked_at = now(), revoke_reason = 'removed' WHERE user_id = $1`, [helper.userId]);
  problem(await api(helper, 'GET', `business/places/${S.placeBungalow}`), 404, 'not-found');
  assert.equal((await settle(editor, await change(p3.id), { action: 'reject', rejectCode: 'unconfirmed' })).status, 200);
  await deliver('business.change_decided', p3.id);
  assert.equal((await notices(helper.userId)).filter((n) => n.type === 'business_change').length, 0);
  // Veri dökümü (ACC-07): kişinin kendi önerileri; iç not yok.
  const [dump] = await asOwner<{ d: { businessChanges: Record<string, unknown>[] } }>('SELECT identity.data_export_document($1) AS d', [helper.userId]);
  assert.deepEqual(client('#/components/schemas/DataExportDocument', dump?.d), []);
  assert.equal(dump?.d.businessChanges.length, 3);
  assert.ok(!JSON.stringify(dump?.d).includes('Kontrol edildi.'));
});

test('öneri girdisi ve sınırlar: hata alanıyla döner, günde 10 bilgi önerisi, bekleyen 20 fotoğraf (INP-01, PRS-01, RES-01)', async () => {
  await wipe();
  const owner = await join_(await person('oneri-sinir'), 'owner', S.placeCamp);
  const at = async (fields: Record<string, unknown>, pointer: string) => problem(await propose(owner, fields, undefined, S.placeCamp), 422, 'validation-failed', pointer);
  await at({ name: 'Ad\u202Eters' }, '/fields/name');
  await at({ price: 100 }, '/fields/price');
  await at({ contacts: [{ type: 'website', value: 'javascript:alert(1)' }] }, '/fields/contacts/0/value');
  await at({ contacts: [{ type: 'phone', value: '0264 000 00 07' }, { type: 'phone', value: '+902640000007' }] }, '/fields/contacts/1');
  await at({ seasons: [{ from: '2026-10-01', to: '2026-05-01', recurring: false, state: 'open' }] }, '/fields/seasons/0/to');
  await at({ location: { lat: 10, lon: 30 } }, '/fields/location/lat');
  assert.equal((await propose(owner, { seasons: [{ from: '2026-12-01', to: '2026-03-01', recurring: true, state: 'closed' }] }, undefined, S.placeCamp)).status, 201, 'her yıl tekrarlanan sezon yılı aşar');
  for (let i = 0; i < 9; i++) {
    const [open] = await changes(owner, '?kind=info', S.placeCamp);
    await good(owner, 'POST', `business/changes/${open?.id}/withdraw`, 'BusinessChange', { version: open?.version });
    assert.equal((await propose(owner, { capacityTotal: 90 + i }, undefined, S.placeCamp)).status, 201);
  }
  const [last] = await changes(owner, '?kind=info', S.placeCamp);
  await good(owner, 'POST', `business/changes/${last?.id}/withdraw`, 'BusinessChange', { version: last?.version });
  await at({ capacityTotal: 120 }, '/fields');

  await asOwner(
    `WITH m AS (INSERT INTO media.media (id, kind, quarantine_key, uploader_kind, uploaded_by_user_id, place_id, declared_mime, extension, size_bytes, sha256, uploaded_at, rights_source, created_at)
       SELECT uuidv7(), 'place_photo', 'q/' || gen_random_uuid(), 'business', $1, $2, 'image/jpeg', 'jpg', 1000, sha256(gen_random_uuid()::text::bytea), now(), 'business_declaration', now() - interval '2 days'
         FROM generate_series(1, 20) RETURNING id)
     INSERT INTO catalog.business_change (place_id, kind, proposed_by_user_id, media_id, alt_text) SELECT $2, 'photo', $1, id, 'Deneme fotoğraf' FROM m`, [owner.userId, S.placeCamp]);
  problem(await addPhoto(owner, await photo(), {}, S.placeCamp), 422, 'validation-failed', '/photos');
});
