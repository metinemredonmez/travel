// Bildirim kuyruğu uçtan uca (ADM-06; A-09; 0078; 43-openapi-admin.yaml): tek öncelikli kuyruk, resmî yazı ve 24 saat, üstlenme ve
// karar, toplu acil kaldırma, ekibe giden uyarılar ve bildiren kişiye sonuç. Rol sunucuda (AZ-01, AZ-05), karar kuralları (BUS-01),
// sürüm (BUS-02), tekrar anahtarı (BUS-04), yeniden doğrulama (SES-03), denetim kaydı (LOG-01), kişisel veri yok (DAT-01).
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import type { MailTransport, OutgoingEmail } from '../src/modules/notifications/mail-transport.js';
import { NoticeMailer } from '../src/modules/notifications/notice-mailer.js';
import { NotifyFanoutHandler } from '../src/modules/notifications/notify-fanout.handler.js';
import { PushDispatcher } from '../src/modules/notifications/push-dispatcher.js';
import { DisabledPushTransport } from '../src/modules/notifications/push-transport.js';
import { ReportAlertHandler, ReportAlerts, ReportSlaWatchHandler } from '../src/modules/notifications/report-alerts.js';
import type { WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { Outbox } from '../src/platform/outbox.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
const PLACES = [S.placeBungalow, S.placeCamp, S.placeAtv, S.placeCafe, S.placeTrail, S.placeGlamping];
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
let siteBase = '';
interface Who { account: Account; client: Client; id: string }
let moderator: Who;
let moderator2: Who;
let verifier: Who;
let boss: Who;
let editor: Who;
let support: Who;

let worker: ReturnType<typeof createDatabase>;
let alerts: ReportAlerts;
let email: EmailSendHandler;
let fanout: NotifyFanoutHandler;
const sent: OutgoingEmail[] = [];
const transport: MailTransport = {
  send: (mail) => {
    sent.push(mail);
    return Promise.resolve({ providerMessageId: `t-${mail.id}`, duplicate: false });
  },
};

interface Report {
  id: string; kind: string; placeId: string; placeName: string; placeStatus: string; reason: string | null; description: string | null; reporterKind: string | null;
  reporterRef: string | null; priority: string; status: string; receivedAt: string; slaDueAt: string; slaState: string; assigneeAdminId: string | null;
  assigneeName: string | null; officialReference: string | null; attachmentMediaId: string | null; resolution: string | null; resolutionNote: string | null;
  resolvedAt: string | null; resolvedByName: string | null; otherOpenReports: number; alerts: { kind: string; at: string; state: string }[]; takedowns: { placeId: string; placeStatus: string }[]; version: number;
}
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

async function person(label: string, ...roles: string[]): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  for (const role of roles) await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { account, client, id: me.id };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200, extra: Record<string, string> = {}): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body, extra);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (who: Who, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => call<Problem>(method, `/admin/v1/${path}`, who.client, body, extra);
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const audit = (action: string, objectId: string) =>
  asOwner<{ actor_id: string; outcome: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(
    'SELECT actor_id, outcome, reason, before, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id DESC', [action, objectId]);
const events = (type: string, id: string) => asOwner<{ payload: Record<string, unknown> }>('SELECT payload FROM platform.outbox WHERE event_type = $1 AND aggregate_id = $2 ORDER BY id', [type, id]);

/** Kullanıcı bildirimi; site ucu ayrı testte (report.int). `hoursAgo`: geldiği an. */
async function userReport(placeId: string, reason: string, over: { hoursAgo?: number; userId?: string; description?: string } = {}): Promise<string> {
  const at = new Date(Date.now() - (over.hoursAgo ?? 1) * 3_600_000).toISOString();
  const [r] = await asOwner<{ id: string }>(
    `INSERT INTO catalog.report (id, place_id, source, reason, description, priority, reporter_user_id, reporter_rate_key, received_at, created_at)
     VALUES (uuidv7(), $1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
    [placeId, over.userId === undefined ? 'anonymous' : 'user', reason, over.description ?? null, reason === 'license' ? 'p1' : 'p2', over.userId ?? null, randomBytes(32), at]);
  return r?.id ?? '';
}
const official = (label: string, over: Record<string, unknown> = {}) => ({
  placeId: S.placeCamp, receivedAt: new Date(Date.now() - 3_600_000).toISOString(), reference: `E-${run}-${label} (kurgusal)`, summary: 'Belge numarasının kaydı bulunamadı.', ...over,
});
const report = (id: string, who = moderator): Promise<Report> => ok<Report>(who, 'GET', `reports/${id}`, 'AdminReport');
const patch = (who: Who, id: string, body: Record<string, unknown>): Promise<Report> => ok<Report>(who, 'PATCH', `reports/${id}`, 'AdminReport', body);
async function list(who: Who, query: string): Promise<Page<Report>> {
  const page = await ok<Page<Report>>(who, 'GET', `reports?${query}`, null);
  for (const r of page.items) assert.deepEqual(validate('#/components/schemas/AdminReport', { ...r }), []);
  return page;
}
/** Tesisler yeniden yayında: testler birbirinden etkilenmesin. */
const republish = () => asOwner(`UPDATE catalog.place SET status = 'published', suspended_at = NULL, suspension_reason = NULL WHERE id = ANY($1::uuid[]) AND status = 'suspended'`, [PLACES]);
/** Yeniden doğrulama gerçekte şifre ve kodla yapılır (admin-outbound.int); burada yalnız damgası verilir. */
const reauth = (who: Who, fresh: boolean) =>
  asOwner('UPDATE identity.admin_session SET last_reauth_at = CASE WHEN $2::boolean THEN now() END WHERE admin_user_id = $1 AND revoked_at IS NULL', [who.id, fresh]);

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-rep-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;

  worker = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  const keys = { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string };
  const registry = { register: () => undefined } as unknown as JobRegistry;
  alerts = new ReportAlerts(worker.db, keys, new Outbox());
  email = new EmailSendHandler(worker.db, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://yonetim.ornek.app', retryBaseMs: 1 } as unknown as WorkerConfig, keys, transport, registry, testMonitor());
  fanout = new NotifyFanoutHandler(worker.db, registry, new NoticeMailer(keys, new Outbox()), new PushDispatcher(new DisabledPushTransport(), new Outbox()));

  // Önceki koşuların bildirimleri kuyruğun sırasını ve sayısını etkilemesin.
  await asOwner('DELETE FROM catalog.report');
  await republish();
  moderator = await person('mod', 'moderator');
  moderator2 = await person('mod2', 'moderator');
  verifier = await person('ver', 'ops_verifier');
  boss = await person('yon', 'admin');
  editor = await person('ed', 'ops_editor');
  support = await person('des', 'support');
});

after(async () => {
  await asOwner('DELETE FROM catalog.report');
  await republish();
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL`, [[moderator, moderator2, verifier, boss, editor, support].map((w) => w.id)]);
  await asOwner('UPDATE platform.outbox SET published_at = now() WHERE published_at IS NULL');
  await app?.close();
  await site?.close();
  await worker.db.destroy();
});

test('roller: girişsiz 401; editör ve destek hiçbirini, doğrulayıcı yalnız okur; kararı moderatör ve admin verir (AZ-05)', async () => {
  const id = await userReport(S.placeBungalow, 'license');
  assert.equal((await call<Problem>('GET', '/admin/v1/reports', browser())).status, 401);
  const writes: [string, string, unknown][] = [
    ['POST', 'reports', official('rol')], ['PATCH', `reports/${id}`, { status: 'in_progress', version: 1 }],
    ['POST', 'takedowns/bulk', { placeIds: [S.placeAtv], reason: 'other', note: 'Deneme.' }], ['GET', 'reports/assignees', undefined],
  ];
  for (const who of [editor, support]) {
    for (const path of ['reports', `reports/${id}`]) problem(await no(who, 'GET', path), 403, 'forbidden');
    for (const [m, path, body] of writes) problem(await no(who, m, path, body, key()), 403, 'forbidden');
  }
  assert.equal((await list(verifier, `placeId=${S.placeBungalow}`)).items[0]?.id, id);
  assert.equal((await report(id, verifier)).status, 'open');
  for (const [m, path, body] of writes) problem(await no(verifier, m, path, body, key()), 403, 'forbidden');
  const people = await ok<{ items: { id: string; displayName: string }[] }>(moderator, 'GET', 'reports/assignees', null);
  const mine = people.items.filter((x) => [moderator, moderator2, boss, verifier, editor, support].some((w) => w.id === x.id));
  assert.deepEqual(mine.map((x) => x.id).sort(), [moderator, moderator2, boss].map((w) => w.id).sort());
  assert.ok(!JSON.stringify(people).includes('@'), 'e-posta listede yok');
  problem(await no(moderator, 'GET', 'reports/bozuk'), 404, 'not-found');
  problem(await no(moderator, 'GET', `reports/${S.placeAtv}`), 404, 'not-found');
});

test('resmî yazı: p0 ve 24 saat; yinelenen kayıt, geçersiz tarih ve başka tesisin belgesi kabul edilmez; tekrar anahtarı ikinci kayıt açmaz', async () => {
  const k = key();
  const body = official('kayit');
  const r = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', body, 201, k);
  assert.deepEqual([r.kind, r.priority, r.status, r.reason, r.reporterRef, r.reporterKind, r.slaState, r.officialReference, r.description], ['official_notice', 'p0', 'open', null, null, null, 'on_time', body.reference, body.summary]);
  assert.equal(new Date(r.slaDueAt).getTime() - new Date(r.receivedAt).getTime(), 24 * 3_600_000);
  assert.equal(r.receivedAt, body.receivedAt);
  assert.deepEqual((await events('report.official_received', r.id)).map((e) => e.payload), [{ reportId: r.id, slaDueAt: r.slaDueAt }]);
  const [kayit] = await audit('catalog.report.official_notice', r.id);
  assert.deepEqual([kayit?.actor_id, kayit?.outcome, kayit?.after?.officialReference], [moderator.id, 'success', body.reference]);

  assert.equal((await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', body, 201, k)).id, r.id, 'aynı anahtar aynı kaydı döndürür');
  problem(await no(moderator, 'POST', 'reports', body), 409, 'invalid-state');
  problem(await no(moderator, 'POST', 'reports', { ...body, reference: String(body.reference).toUpperCase() }), 409, 'invalid-state');
  // Aynı yazı başka bir tesis için kaydedilebilir.
  const other = await ok<Report>(boss, 'POST', 'reports', 'AdminReport', { ...body, placeId: S.placeAtv, receivedAt: new Date(Date.now() - 13 * 3_600_000).toISOString() }, 201);
  assert.equal(other.slaState, 'warning');

  const bad = async (over: Record<string, unknown>, pointer: string): Promise<void> => problem(await no(moderator, 'POST', 'reports', official('hata', over)), 422, 'validation-failed', pointer);
  await bad({ placeId: '0190a000-0000-7000-8000-000000000001' }, '/placeId');
  await bad({ receivedAt: new Date(Date.now() + 3_600_000).toISOString() }, '/receivedAt');
  await bad({ receivedAt: new Date(Date.now() - 91 * 86_400_000).toISOString() }, '/receivedAt');
  await bad({ receivedAt: 'dün' }, '/receivedAt');
  await bad({ reference: '   ' }, '/reference');
  await bad({ summary: 'a\u202Eb' }, '/summary');
  await bad({ priority: 'p2' }, '/priority');
  const media = async (placeId: string, kind: string, state: string): Promise<string> => {
    const [m] = await asOwner<{ id: string }>(
      `INSERT INTO media.media (id, kind, quarantine_key, uploaded_by_admin_id, place_id, declared_mime, extension, size_bytes, sha256, uploaded_at)
       SELECT x, $2, 'q/' || x::text, $3, $1, 'image/png', 'png', 1000, sha256(x::text::bytea), now() FROM (SELECT uuidv7() AS x) t RETURNING id`, [placeId, kind, moderator.id]);
    if (state === 'clean') {
      await asOwner(`UPDATE media.media SET state = 'clean', final_key = 'e/' || id::text, final_prefix = 'private', sniffed_mime = 'image/png', width = 800, height = 600,
         exif_stripped = true, scanned_at = now(), processed_at = now() WHERE id = $1`, [m?.id]);
    }
    return m?.id ?? '';
  };
  await bad({ attachmentMediaId: await media(S.placeAtv, 'official_notice_evidence', 'clean') }, '/attachmentMediaId');
  await bad({ attachmentMediaId: await media(S.placeCamp, 'license_evidence', 'clean') }, '/attachmentMediaId');
  await bad({ attachmentMediaId: await media(S.placeCamp, 'official_notice_evidence', 'pending') }, '/attachmentMediaId');
  const good = await media(S.placeCamp, 'official_notice_evidence', 'clean');
  assert.equal((await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('belge', { attachmentMediaId: good }), 201)).attachmentMediaId, good);
});

test('kuyruk: resmî yazı, belge sorunu, ötekiler; süresi en az kalan önce; süzgeç, arama ve sayfalama (ADM-06 AC1, API-05)', async () => {
  await asOwner('DELETE FROM catalog.report');
  const late = await userReport(S.placeAtv, 'price', { hoursAgo: 30 });
  const price = await userReport(S.placeAtv, 'price', { hoursAgo: 2, description: 'Fiyat 2.000 TL yazıyor.' });
  const license = await userReport(S.placeBungalow, 'license', { hoursAgo: 3 });
  const notice = (await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('kuyruk', { receivedAt: new Date(Date.now() - 21 * 3_600_000).toISOString() }), 201)).id;
  const done = await userReport(S.placeCafe, 'other', { hoursAgo: 40 });
  await patch(moderator, done, { status: 'rejected', resolution: 'duplicate', version: 1 });

  const all = await list(moderator, 'limit=100');
  assert.deepEqual(all.items.map((r) => r.id), [notice, license, late, price, done]);
  assert.deepEqual(all.items.map((r) => r.slaState), ['critical', 'on_time', 'breached', 'on_time', 'missed']);
  const [, , , user] = all.items;
  assert.match(user?.reporterRef ?? '', /^rpt_[0-9a-f]{8}$/);
  assert.deepEqual([user?.otherOpenReports, user?.reporterKind, user?.description], [1, 'anonymous', 'Fiyat 2.000 TL yazıyor.']);

  const ids = async (q: string, who = moderator): Promise<string[]> => (await list(who, q)).items.map((r) => r.id);
  assert.deepEqual(await ids('closed=false'), [notice, license, late, price]);
  assert.deepEqual(await ids('closed=true'), [done]);
  assert.deepEqual(await ids('status=rejected'), [done]);
  assert.deepEqual(await ids('priority=p1'), [license]);
  assert.deepEqual(await ids('kind=official_notice'), [notice]);
  assert.deepEqual(await ids('reason=price'), [late, price]);
  assert.deepEqual(await ids('slaBreached=true'), [late]);
  assert.deepEqual(await ids(`placeId=${S.placeCafe}`), [done]);
  assert.deepEqual(await ids('assignee=me'), [done], 'kapatan kişi bildirimi üstlenmiş sayılır');
  assert.deepEqual(await ids('assignee=me', moderator2), []);
  assert.deepEqual(await ids('assignee=none'), [notice, license, late, price]);
  assert.deepEqual(await ids(`q=${encodeURIComponent(`E-${run}-KUYRUK`)}`), [notice]);
  const name = all.items.find((r) => r.id === price)?.placeName ?? '';
  assert.deepEqual(await ids(`q=${encodeURIComponent(name.toLocaleUpperCase('tr'))}`), [late, price]);
  assert.deepEqual(await ids('q=%25%25'), [], 'joker karakter düz metindir');

  const first = await list(moderator, 'closed=false&limit=3');
  assert.deepEqual(first.items.map((r) => r.id), [notice, license, late]);
  const cursor = encodeURIComponent(first.page.nextCursor ?? '');
  const rest = await list(moderator, `closed=false&limit=3&cursor=${cursor}`);
  assert.deepEqual([rest.items.map((r) => r.id), rest.page.nextCursor], [[price], null]);
  problem(await no(moderator, 'GET', `reports?closed=true&cursor=${cursor}`), 422, 'validation-failed', '#/query/cursor');
  for (const [q, field] of [['status=kapali', 'status'], ['closed=evet', 'closed'], ['q=a', 'q'], ['placeId=1', 'placeId'], ['email=x', 'email'], ['assignee=biri', 'assignee']] as const) {
    problem(await no(moderator, 'GET', `reports?${q}`), 422, 'validation-failed', `#/query/${field}`);
  }
});

test('üstlenme ve karar: devir kuralı, sürüm çakışması, sonuç ile durum uyumu, zorunlu not; kapanan bildirim değişmez (BUS-01, BUS-02)', async () => {
  const id = await userReport(S.placeAtv, 'price');
  let r = await patch(moderator, id, { status: 'in_progress', version: 1 });
  assert.deepEqual([r.status, r.assigneeAdminId, r.version], ['in_progress', moderator.id, 2]);
  const conflict = await no(moderator2, 'PATCH', `reports/${id}`, { status: 'in_progress', version: 1 });
  problem(conflict, 409, 'version-conflict');
  assert.equal((conflict.body as Problem & { current?: Report }).current?.assigneeAdminId, moderator.id);
  problem(await no(moderator2, 'PATCH', `reports/${id}`, { status: 'in_progress', version: 2 }), 409, 'invalid-state');

  // Başkasının üzerindeki işi moderatör yalnız kendine alır; üçüncü bir kişiye yalnız admin verir.
  problem(await no(moderator2, 'PATCH', `reports/${id}`, { assigneeAdminId: boss.id, version: 2 }), 403, 'forbidden');
  assert.deepEqual((await audit('catalog.report.assign', id)).map((a) => [a.outcome, a.actor_id]), [['denied', moderator2.id]]);
  assert.equal((await patch(moderator2, id, { assigneeAdminId: moderator2.id, version: 2 })).assigneeAdminId, moderator2.id);
  assert.equal((await patch(boss, id, { assigneeAdminId: moderator.id, version: 3 })).assigneeAdminId, moderator.id);
  r = await patch(moderator, id, { assigneeAdminId: null, version: 4 });
  assert.deepEqual([r.assigneeAdminId, r.assigneeName, r.status, r.version], [null, null, 'in_progress', 5]);
  for (const who of [verifier, editor]) problem(await no(boss, 'PATCH', `reports/${id}`, { assigneeAdminId: who.id, version: 5 }), 422, 'validation-failed', '/assigneeAdminId');

  const bad = async (body: Record<string, unknown>, pointer: string): Promise<void> => problem(await no(moderator, 'PATCH', `reports/${id}`, { version: 5, ...body }), 422, 'validation-failed', pointer);
  await bad({ status: 'resolved' }, '/resolution');
  await bad({ status: 'resolved', resolution: 'duplicate' }, '/resolution');
  await bad({ status: 'rejected', resolution: 'data_corrected' }, '/resolution');
  await bad({ status: 'rejected', resolution: 'no_action' }, '/resolutionNote');
  await bad({ status: 'rejected', resolution: 'no_action', resolutionNote: '   ' }, '/resolutionNote');
  await bad({ status: 'resolved', resolution: 'content_removed' }, '/resolution');
  await bad({ resolutionNote: 'Yalnız not.' }, '/resolution');
  assert.equal((await report(id)).version, 5, 'reddedilen karar kaydı değiştirmez');
  r = await patch(moderator, id, { status: 'resolved', resolution: 'data_corrected', resolutionNote: 'Fiyat gözlemi eklendi.', version: 5 });
  assert.deepEqual([r.status, r.resolution, r.resolutionNote, r.slaState, r.assigneeAdminId], ['resolved', 'data_corrected', 'Fiyat gözlemi eklendi.', 'met', moderator.id]);
  assert.ok(r.resolvedAt !== null && r.resolvedByName !== null);
  const [kapanis] = await audit('catalog.report.close', id);
  assert.deepEqual([kapanis?.actor_id, kapanis?.reason, kapanis?.before?.status, kapanis?.after?.resolution], [moderator.id, 'Fiyat gözlemi eklendi.', 'in_progress', 'data_corrected']);
  assert.deepEqual((await events('report.closed', id)).map((e) => e.payload), [{ reportId: id }]);
  for (const body of [{ status: 'in_progress' }, { assigneeAdminId: moderator.id }]) problem(await no(moderator, 'PATCH', `reports/${id}`, { ...body, version: 6 }), 409, 'invalid-state');

  // Resmî yazıda her sonuç not ister.
  const n = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('not', { placeId: S.placeCafe }), 201);
  problem(await no(moderator, 'PATCH', `reports/${n.id}`, { status: 'resolved', resolution: 'data_corrected', version: 1 }), 422, 'validation-failed', '/resolutionNote');
  assert.equal((await patch(moderator, n.id, { status: 'resolved', resolution: 'data_corrected', resolutionNote: 'Belge numarası düzeltildi.', version: 1 })).status, 'resolved');
});

test('toplu acil kaldırma: yeniden doğrulama ve anahtar ister; öğe bazlı sonuç; tesis siteden hemen kalkar; bildirime bağlanır (ADM-06 AC2, ADM-07 AC2, BUS-04)', async () => {
  const notice = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('kaldir', { placeId: S.placeTrail }), 201);
  const missing = '0190a000-0000-7000-8000-0000000000aa';
  const body = { placeIds: [S.placeTrail, missing, S.placeDraft, S.placeCafe], reason: 'official_notice', note: 'Resmî yazıyla kaldırıldı.', reportId: notice.id };
  await reauth(moderator, false);
  problem(await no(moderator, 'POST', 'takedowns/bulk', body, key()), 401, 'reauth-required');
  await reauth(moderator, true);
  problem(await no(moderator, 'POST', 'takedowns/bulk', body), 400, 'idempotency-key-missing');
  const k = key();
  const out = await ok<{ results: { placeId: string; outcome: string }[] }>(moderator, 'POST', 'takedowns/bulk', 'BulkTakedownResult', body, 200, k);
  assert.deepEqual(out.results.map((x) => [x.placeId, x.outcome]), [[S.placeTrail, 'suspended'], [missing, 'not_found'], [S.placeDraft, 'not_published'], [S.placeCafe, 'suspended']]);
  assert.deepEqual(await ok(moderator, 'POST', 'takedowns/bulk', null, body, 200, k), out, 'aynı anahtar ilk yanıtı verir');
  const again = await ok<typeof out>(moderator, 'POST', 'takedowns/bulk', null, body, 200, key());
  assert.deepEqual(again.results.map((x) => x.outcome), ['already_suspended', 'not_found', 'not_published', 'already_suspended']);

  for (const id of [S.placeTrail, S.placeCafe]) {
    assert.equal((await fetch(`${siteBase}/v1/places/${id}`)).status, 404);
    assert.deepEqual((await events('place.unpublished', id)).at(-1)?.payload, { placeId: id, reason: 'official_notice' });
    const [a] = await audit('catalog.place.suspend', id);
    assert.deepEqual([a?.actor_id, a?.reason, a?.after?.status, a?.after?.reportId], [moderator.id, 'Resmî yazıyla kaldırıldı.', 'suspended', notice.id]);
  }
  const r = await report(notice.id);
  assert.deepEqual([r.placeStatus, r.takedowns.map((t) => [t.placeId, t.placeStatus]).sort()], ['suspended', [[S.placeCafe, 'suspended'], [S.placeTrail, 'suspended']].sort()]);
  assert.equal((await patch(moderator, notice.id, { status: 'resolved', resolution: 'content_removed', resolutionNote: 'İki tesis kaldırıldı.', version: r.version })).resolution, 'content_removed');

  problem(await no(moderator, 'POST', 'takedowns/bulk', { ...body, placeIds: [S.placeAtv] }, key()), 409, 'invalid-state');
  assert.equal((await fetch(`${siteBase}/v1/places/${S.placeAtv}`)).status, 200, 'kapanmış bildirimle kaldırma yapılmaz');
  problem(await no(moderator, 'POST', 'takedowns/bulk', { ...body, reportId: missing }, key()), 422, 'validation-failed', '/reportId');
  for (const [over, pointer] of [[{ placeIds: [] }, '/placeIds'], [{ placeIds: [S.placeAtv, S.placeAtv] }, '/placeIds'], [{ note: '' }, '/note'], [{ reason: 'closed' }, '/reason']] as const) {
    problem(await no(moderator, 'POST', 'takedowns/bulk', { ...body, reportId: undefined, ...over }, key()), 422, 'validation-failed', pointer);
  }

  // Ortada beklenmeyen hata: hiçbir tesis kalkmaz, kayıt ve olay kalmaz; aynı istek sonra yeniden çalışır (BUS-04).
  await republish();
  const three = { placeIds: [S.placeAtv, S.placeCafe, S.placeTrail], reason: 'other', note: 'Ortada hata.' };
  const last = [...three.placeIds].sort().at(-1) ?? '';
  const retry = key();
  await asOwner(`CREATE FUNCTION public.test_break() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id = '${last}' THEN RAISE EXCEPTION 'deneme hatası'; END IF; RETURN NEW; END $$`);
  await asOwner('CREATE TRIGGER test_break BEFORE UPDATE ON catalog.place FOR EACH ROW EXECUTE FUNCTION public.test_break()');
  const trace = async () => [(await audit('catalog.place.suspend', S.placeAtv)).length, (await events('place.unpublished', S.placeAtv)).length];
  const untouched = await trace();
  try {
    assert.equal((await no(moderator, 'POST', 'takedowns/bulk', three, retry)).status, 500);
  } finally {
    await asOwner('DROP TRIGGER test_break ON catalog.place');
    await asOwner('DROP FUNCTION public.test_break()');
  }
  assert.deepEqual(await asOwner('SELECT DISTINCT status FROM catalog.place WHERE id = ANY($1::uuid[])', [three.placeIds]), [{ status: 'published' }]);
  assert.deepEqual(await trace(), untouched, 'yarım kalan işlemden iz yok');
  assert.deepEqual((await ok<typeof out>(moderator, 'POST', 'takedowns/bulk', null, three, 200, retry)).results.map((x) => x.outcome), ['suspended', 'suspended', 'suspended']);

  // Aynı tesisleri aynı anda kaldıran iki istek kilitlenmez, her tesis bir kez kaldırılır (BUS-02).
  await republish();
  const both = [S.placeAtv, S.placeCafe, S.placeTrail];
  await reauth(boss, true);
  const races = await Promise.all([[moderator, both], [boss, [...both].reverse()]].map(([who, placeIds]) => ok<typeof out>(who as Who, 'POST', 'takedowns/bulk', null, { placeIds, reason: 'other', note: 'Yarış.' }, 200, key())));
  assert.equal(races.flatMap((x) => x.results).filter((x) => x.outcome === 'suspended').length, 3);
  assert.deepEqual(await asOwner('SELECT DISTINCT suspension_reason FROM catalog.place WHERE id = ANY($1::uuid[])', [both]), [{ suspension_reason: 'ops' }]);
  await republish();
});

test('uyarılar: karar verebilenlere hemen, 12. ve 20. saatte, süre dolunca; bir kez; sonuçlanan ya da yetkisi kalkan gitmez (ADM-06 AC3, BUS-05)', async () => {
  await asOwner('DELETE FROM catalog.report');
  interface Mail { id: string; to_address: string; status: string; last_error_code: string | null; payload: { alerts: { reportId: string; alert: string; official: boolean }[]; more: number }; hours: number }
  const mails = () => asOwner<Mail>(
    `SELECT id, to_address, status, last_error_code, payload, round(extract(epoch FROM not_after - created_at) / 3600)::integer AS hours FROM notifications.email_outbox
      WHERE template_code = 'admin_report_alert' AND to_address LIKE $1 ORDER BY created_at, id`, [`rc.%.${run}@example.test`]);
  const send = (id: string) => email.handle({ emailOutboxId: id }, { attempt: 1, maxAttempts: 5 } as never);
  const registry = { register: () => undefined } as unknown as JobRegistry;
  const now = new ReportAlertHandler(alerts, registry);
  const watch = new ReportSlaWatchHandler(alerts, registry);

  // Fiyat bildirimi (p2) haber üretmez; belge sorunu ve resmî yazı üretir.
  await now.handle({ reportId: await userReport(S.placeAtv, 'price') });
  assert.equal((await mails()).length, 0);
  const license = await userReport(S.placeBungalow, 'license');
  await now.handle({ reportId: license });
  await now.handle({ reportId: license });
  let all = await mails();
  assert.deepEqual(all.map((m) => m.to_address.split('.')[1]).sort(), ['mod', 'mod2', 'yon'], 'doğrulayıcı, editör ve destek almaz');
  assert.ok(all.every((m) => m.hours === 4 && m.payload.alerts.length === 1 && m.payload.alerts[0]?.alert === 'received'));
  const queued = await asOwner<{ n: number }>(`SELECT count(*)::integer AS n FROM platform.outbox WHERE event_type = 'email.queued' AND aggregate_id = ANY($1::uuid[])`, [all.map((m) => m.id)]);
  assert.equal(queued[0]?.n, 3);

  // Belge bildirimi herkese açıktır: art arda gelenler tek iletide toplanır (RES-01, LOG-03).
  const flood = [await userReport(S.placeBungalow, 'license'), await userReport(S.placeCamp, 'license')];
  for (const reportId of flood) await now.handle({ reportId });
  assert.equal((await mails()).length, 3);
  assert.deepEqual((await report(license)).alerts.map((a) => [a.kind, a.state]), [['received', 'sending']]);
  await asOwner(`UPDATE catalog.report SET status = 'rejected', resolution = 'no_action', resolved_at = now(), resolved_by_admin_id = $2 WHERE id = ANY($1::uuid[])`, [flood, moderator.id]);

  const notice = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('uyari'), 201);
  await now.handle({ reportId: notice.id });
  await watch.handle();
  all = (await mails()).slice(3);
  assert.equal(all.length, 3, 'süresi yaklaşmayan yazı için ikinci ileti yok');
  const toMod = all.find((m) => m.to_address.startsWith('rc.mod.'));
  sent.length = 0;
  await send(toMod?.id ?? '');
  assert.equal(sent[0]?.subject, 'Bildirim: Resmî yazı, yeni');
  assert.ok(sent[0]?.text.includes(`https://yonetim.ornek.app/bildirimler#${notice.id}`));
  for (const gizli of [notice.placeName, notice.officialReference ?? '', notice.description ?? '']) assert.ok(!sent[0]?.text.includes(gizli), 'tesis adı, yazı numarası ve özet iletide yok (DAT-01)');

  const steps: [number, string][] = [[13, 'warning'], [21, 'alarm'], [25, 'breached']];
  for (const [hours, kind] of steps) {
    await asOwner(`UPDATE catalog.report SET received_at = now() - make_interval(hours => $2), sla_due_at = now() - make_interval(hours => $2) + interval '24 hours', created_at = now() - make_interval(hours => $2) WHERE id = $1`, [notice.id, hours]);
    await watch.handle();
    await watch.handle();
    const last = (await mails()).slice(-3);
    assert.deepEqual([...new Set(last.map((m) => m.payload.alerts.map((a) => a.alert).join()))], [kind]);
  }
  assert.equal((await mails()).length, 15, 'her uyarı kişi başına bir kez');
  assert.deepEqual((await report(notice.id)).alerts.map((a) => a.kind), ['received', 'warning', 'alarm', 'breached']);

  // İki eşiği birden geçmiş yazıda tek ileti: en ilerisi.
  const old = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('eski', { receivedAt: new Date(Date.now() - 22 * 3_600_000).toISOString() }), 201);
  await watch.handle();
  const pending = (await mails()).slice(-3);
  assert.deepEqual(pending.map((m) => m.payload.alerts.map((a) => [a.reportId, a.alert])), [0, 1, 2].map(() => [[old.id, 'alarm']]));
  // Yetkisi kalkana gitmez; bildirim sonuçlanınca kimseye gitmez.
  const byWho = (label: string): string => pending.find((m) => m.to_address.startsWith(`rc.${label}.`))?.id ?? '';
  await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL`, [moderator2.id]);
  sent.length = 0;
  await send(byWho('mod2'));
  await send(byWho('mod'));
  assert.equal(sent.length, 1);
  await patch(moderator, old.id, { status: 'rejected', resolution: 'no_action', resolutionNote: 'Belge geçerli.', version: 1 });
  await send(byWho('yon'));
  assert.equal(sent.length, 1);
  const after = new Map((await mails()).map((m) => [m.id, [m.status, m.last_error_code]]));
  assert.deepEqual([after.get(byWho('mod')), after.get(byWho('mod2')), after.get(byWho('yon'))], [['sent', null], ['expired', 'scope_lost'], ['expired', 'scope_lost']]);

  // Hiçbir alıcıya gidemeyen uyarı kaybolmaz: panelde görünür, on beş dakika sonra yeniden yazılır.
  const lost = await ok<Report>(moderator, 'POST', 'reports', 'AdminReport', official('gitmeyen'), 201);
  await now.handle({ reportId: lost.id });
  const count = (await mails()).length;
  await asOwner(`UPDATE notifications.email_outbox SET status = 'failed', attempts = 5 WHERE template_code = 'admin_report_alert' AND payload::text LIKE $1`, [`%${lost.id}%`]);
  assert.deepEqual((await report(lost.id)).alerts.map((a) => a.state), ['failed']);
  await watch.handle();
  assert.equal((await mails()).length, count);
  await asOwner(`UPDATE catalog.report_alert SET claimed_at = now() - interval '15 minutes' WHERE report_id = $1`, [lost.id]);
  await asOwner(`UPDATE catalog.report SET created_at = created_at - interval '15 minutes' WHERE id = $1`, [lost.id]);
  await watch.handle();
  assert.equal((await mails()).length, count + 2, 'yetkisi kalkan moderatör dışında iki kişi');
  assert.deepEqual((await report(lost.id)).alerts.map((a) => a.state), ['sending']);
});

test('sonuç bildiren kişiye uygulama içinde gider; kimliksiz bildirim ve ikinci çalışma satır üretmez (PLC-04, G-05)', async () => {
  const [u] = await asOwner<{ id: string }>(`INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deneme Bildiren', 'admin_seed') RETURNING id`, [`bildiren.${run}@example.test`]);
  const userId = u?.id ?? '';
  const mine = await userReport(S.placeAtv, 'price', { userId });
  const guest = await userReport(S.placeAtv, 'price');
  for (const [id, body] of [[mine, { status: 'resolved', resolution: 'data_corrected' }], [guest, { status: 'rejected', resolution: 'duplicate' }]] as const) await patch(moderator, id, { ...body, version: 1 });
  const eventId = randomUUID();
  for (const id of [mine, guest, mine]) await fanout.handle({ eventId, eventType: 'report.closed', payload: { reportId: id } });
  const rows = await asOwner<{ type: string; title: string; body: string; trip_id: string | null; subject_id: string }>(
    `SELECT type, title, body, trip_id, subject_id FROM notifications.notification WHERE recipient_user_id = $1`, [userId]);
  const { placeName } = await report(mine);
  assert.deepEqual(rows, [{ type: 'report_reviewed', title: placeName, body: 'Bildirimin incelendi: bilgi düzeltildi. Teşekkürler.', trip_id: null, subject_id: mine }]);
  assert.equal((await asOwner(`SELECT 1 FROM notifications.notification WHERE type = 'report_reviewed' AND subject_id = $1`, [guest])).length, 0);
});
