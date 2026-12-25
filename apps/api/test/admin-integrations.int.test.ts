// Bağlantı durumu ve güvenlik olayları uçtan uca (ADM-12; A-16; 0082; 43-openapi-admin.yaml): süreçlerin yazdığı durum, panelden girilen ayar,
// olay listesi, özet ve tek olay. Yalnız admin (AZ-01, AZ-05); anahtar ve maskesiz adres yok (KEY-01, LOG-02); sorgu denetim kaydında (LOG-03).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { IntegrationMonitor, INTEGRATIONS } from '../src/platform/integration-monitor.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const REQ = `baglanti-${run}`;
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let base = '';
interface Who { client: Client; id: string }
let boss: Who;
const others: Record<string, Who> = {};
const [API, WORKER] = [randomUUID(), randomUUID()];

async function person(label: string, role: string): Promise<Who> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const no = (path: string, who = boss) => call<Problem>('GET', `/admin/v1/${path}`, who.client);
async function ok<T>(path: string, schema: string | null): Promise<T> {
  const r = await no(path);
  assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], path);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body as unknown as T;
}
type Page = { items: Schemas['SecurityEvent'][]; page: { nextCursor: string | null; limit: number } };
const range = (hours = 24) => `from=${new Date(Date.now() - hours * 3_600_000).toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`;
const events = async (query: string): Promise<Page> => {
  const p = await ok<Page>(`security-events?${range()}&${query}`, null);
  for (const e of p.items) assert.deepEqual(validate('#/components/schemas/SecurityEvent', { ...e }), []);
  return p;
};
const status = async (): Promise<Map<string, Schemas['IntegrationStatus']>> =>
  new Map((await ok<Schemas['IntegrationStatusList']>('integrations/status', 'IntegrationStatusList')).items.map((i) => [i.integration, i]));
const audits = (action: string) =>
  asOwner<{ after: Record<string, unknown> | null; object_id: string | null }>('SELECT after, object_id FROM platform.audit_log WHERE action = $1 AND actor_id = $2 ORDER BY occurred_at DESC, id DESC', [action, boss.id]);

const report = (service: 'api' | 'worker', instance: string, states: object[]) =>
  asOwner(`SELECT platform.record_${service}_integrations($1::uuid, $2::jsonb)`, [instance, JSON.stringify(states.map((s) => ({ breaker: null, failures: 0, lastOkMs: null, lastErrorMs: null, lastErrorCode: null, ...s })))]);
interface Event { type: string; severity?: string; decision?: string | null; reason?: string | null; kind?: string | null; actor?: string | null; who?: string | null; ip?: string; request?: string; minutes?: number }
const emit = (e: Event) =>
  asOwner(
    `INSERT INTO platform.security_event (occurred_at, event_type, severity, decision, reason_code, actor_kind, actor_id, subject_hmac, peer_ip, request_id, route)
     VALUES (now() - make_interval(mins => $1), $2, $3, $4, $5, $6, $7, sha256(convert_to($8, 'UTF8')), $9, $10, '/v1/deneme')`,
    [e.minutes ?? 5, e.type, e.severity ?? 'low', e.decision === undefined ? 'deny' : e.decision, e.reason ?? null, e.kind ?? null, e.actor ?? null, e.who ?? null, e.ip ?? '198.51.100.24', e.request ?? REQ],
  );

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ RATE_LIMIT_KEY: `test-only-rate-limit-key-bg-${run}-0123456789` });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-bg-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  await asOwner('DELETE FROM platform.integration_state');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  boss = await person('bga', 'admin');
  for (const [i, role] of ['ops_editor', 'ops_verifier', 'moderator', 'support'].entries()) others[role] = await person(`bg${i}`, role);
});

after(async () => {
  await app?.close();
  await asOwner('DELETE FROM platform.integration_state');
});

test('yetki: bağlantı durumu ve güvenlik olayları yalnız admin; öteki roller ve oturumsuz istek geçmez (AZ-01, AZ-05)', async () => {
  await emit({ type: 'auth.otp.failed' });
  const id = (await events(`requestId=${REQ}`)).items[0]?.id ?? '';
  const paths = ['integrations/status', `security-events?${range()}`, 'security-events/summary', `security-events/${id}`];
  for (const [role, who] of Object.entries(others)) {
    for (const path of paths) {
      const r = await no(path, who);
      assert.deepEqual([r.status, r.body.code], [403, 'forbidden'], `${role} ${path}`);
    }
  }
  for (const path of paths) assert.equal((await fetch(`${base}/admin/v1/${path}`)).status, 401, path);
});

test('durum: panel süreci kendi bağlantılarını yazar, bildirmeyen süreç bilinmiyor; açılan bağlantı ve hata sürecin yazdığından (ARC-05, EXC-01)', async () => {
  await (app as NestExpressApplication).get(IntegrationMonitor, { strict: false }).report();
  let s = await status();
  assert.deepEqual([...s.keys()], [...INTEGRATIONS]);
  assert.deepEqual([s.get('admin_sso')?.state, s.get('admin_sso')?.offReason, s.get('admin_google')?.state], ['off', 'server', 'off']);
  assert.deepEqual([s.get('weather')?.state, s.get('weather')?.mode, s.get('email')?.state], ['unknown', null, 'unknown'], 'site sunucusu ve arka plan işçisi bildirmedi');

  const now = Date.now();
  await report('api', API, [{ integration: 'weather', provider: 'open_meteo', mode: 'live', breaker: 'open', failures: 6, lastOkMs: now - 600_000, lastErrorMs: now - 5000, lastErrorCode: 'http_503' }, { integration: 'captcha', provider: 'turnstile', mode: 'live', lastOkMs: now - 1000 }]);
  await report('worker', WORKER, [
    { integration: 'weather', provider: 'open_meteo', mode: 'live', breaker: 'closed', lastOkMs: now - 60_000 }, { integration: 'email', provider: 'sendmail', mode: 'live', failures: 3, lastErrorMs: now - 9000, lastErrorCode: 'sendmail_exit_75' },
    { integration: 'sms', provider: 'panel', mode: 'panel' }, { integration: 'push', provider: 'file', mode: 'test' }, { integration: 'offers', provider: 'panel', mode: 'panel' }]);
  s = await status();
  const of = (id: string) => { const i = s.get(id); return [i?.state, i?.mode, i?.provider, i?.lastErrorCode]; };
  assert.deepEqual(of('weather'), ['down', 'live', 'open_meteo', 'http_503']);
  assert.deepEqual(s.get('weather')?.processes.map((p) => [p.service, p.breaker, p.failures]), [['api', 'open', 6], ['worker', 'closed', 0]]);
  assert.deepEqual([of('captcha'), of('email'), of('push')], [['ok', 'live', 'turnstile', null], ['failing', 'live', 'sendmail', 'sendmail_exit_75'], ['idle', 'test', 'file', null]]);
  assert.deepEqual([s.get('sms')?.offReason, s.get('offers')?.offReason], ['panel', 'panel']);
  assert.deepEqual((await ok<Schemas['AdminOverview']>('overview', 'AdminOverview')).integrations, { failing: 2 });

  // Panelden girilen ayar: açık ama eksik bağlantı kapalı sayılır.
  await asOwner(`UPDATE platform.integration_state SET reported_at = now() - interval '2 minutes' WHERE instance_id = $1`, [WORKER]);
  s = await status();
  assert.deepEqual([s.get('email')?.state, s.get('email')?.lastErrorCode, s.get('email')?.processes[0]?.instances], ['unknown', 'sendmail_exit_75', 0], 'bildirim durunca son bilinen kalır, durum bilinmiyor');
  assert.equal(s.get('weather')?.state, 'down');
});

test('liste: süzgeçler, sıralama ve imleç; IP maskeli, adres özeti yok; sorgu denetim kaydında (LOG-02, LOG-03)', async () => {
  const actor = randomUUID();
  const tag = `${REQ}-liste`;
  await emit({ type: 'auth.admin_password.failed', reason: 'wrong_password', kind: 'anonymous', who: `x-${run}`, request: tag, minutes: 9 });
  await emit({ type: 'auth.admin_password.failed', reason: 'unknown_account', kind: 'anonymous', who: `x-${run}`, request: tag, minutes: 8, ip: '2001:db8:4f1:9::21' });
  await emit({ type: 'ledger.payout_info.viewed', severity: 'info', decision: 'allow', kind: 'user', actor, request: tag, minutes: 7 });
  await emit({ type: 'support.user.unmasked', severity: 'medium', decision: 'allow', kind: 'admin', actor: boss.id, request: tag, minutes: 6 });
  await emit({ type: 'auth.refresh.reuse_detected', severity: 'high', kind: 'user', actor, request: tag, minutes: 5 });
  await emit({ type: 'eski.surum', severity: 'critical', decision: null, request: tag, minutes: 4 });
  const types = async (q: string) => (await events(`requestId=${tag}&${q}`)).items.map((e) => e.type);
  const all = await events(`requestId=${tag}`);
  assert.deepEqual(all.items.map((e) => [e.type, e.category]), [['eski.surum', 'other'], ['auth.refresh.reuse_detected', 'session'], ['support.user.unmasked', 'unmask'], ['ledger.payout_info.viewed', 'payout'],
    ['auth.admin_password.failed', 'login_failed'], ['auth.admin_password.failed', 'login_failed']]);
  assert.deepEqual(all.items.slice(4).map((e) => e.peerIpMasked), ['2001:db8:4f1::x', '198.51.100.x']);
  assert.ok(!JSON.stringify(all).includes('198.51.100.24') && !/hmac/i.test(JSON.stringify(all)));
  assert.deepEqual(await types('category=login_failed'), ['auth.admin_password.failed', 'auth.admin_password.failed']);
  assert.deepEqual(await types('category=other'), ['eski.surum']);
  assert.deepEqual(await types('type=ledger.payout_info.viewed'), ['ledger.payout_info.viewed']);
  assert.deepEqual(await types('minSeverity=high'), ['eski.surum', 'auth.refresh.reuse_detected']);
  assert.deepEqual(await types('decision=allow'), ['support.user.unmasked', 'ledger.payout_info.viewed']);
  assert.deepEqual(await types(`actorId=${actor}&minSeverity=low`), ['auth.refresh.reuse_detected']);
  const key = all.items[4]?.subjectKey ?? '';
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.equal((await events(`subjectKey=${key}`)).items.length, 2);

  // İmleç: aynı süzgeçle sürer, başka süzgeçle geçmez.
  const seen: string[] = [];
  const window = range();
  let cursor: string | null = null;
  do {
    const p: Page = await ok<Page>(`security-events?${window}&requestId=${tag}&limit=4${cursor === null ? '' : `&cursor=${cursor}`}`, null);
    seen.push(...p.items.map((e) => e.id));
    cursor = p.page.nextCursor;
  } while (cursor !== null);
  assert.deepEqual(seen, all.items.map((e) => e.id));
  const first = await ok<Page>(`security-events?${window}&requestId=${tag}&limit=1`, null);
  const crossed = await no(`security-events?${window}&requestId=${tag}&decision=deny&limit=1&cursor=${first.page.nextCursor ?? ''}`);
  assert.equal(crossed.status, 422, JSON.stringify(crossed.body));

  const before = (await audits('backoffice.security_event.queried')).length;
  await events(`requestId=${tag}&category=payout`);
  const written = await audits('backoffice.security_event.queried');
  assert.deepEqual([written.length, written[0]?.after?.['category'], written[0]?.after?.['returned']], [before + 1, 'payout', 1]);
});

test('girdi: aralık zorunlu ve en çok 31 gün; bilinmeyen süzgeç ve bozuk değer reddedilir (INP-01)', async () => {
  const bad = async (path: string, pointer?: string) => {
    const r = await no(path);
    assert.equal(r.status, 422, `${path} ${JSON.stringify(r.body)}`);
    if (pointer !== undefined) assert.ok(r.body.errors?.some((e) => e.pointer.includes(pointer)), JSON.stringify(r.body));
  };
  await bad('security-events', 'from');
  await bad(`security-events?${range(32 * 24)}`, 'to');
  await bad(`security-events?from=${new Date().toISOString()}&to=${new Date(Date.now() - 1000).toISOString()}`, 'to');
  for (const [q, p] of [['category=hepsi', 'category'], ['type=Auth', 'type'], ['type=auth.%25', 'type'], ['minSeverity=5', 'minSeverity'], ['decision=yes', 'decision'], ['actorId=1', 'actorId'], ['subjectKey=XYZ', 'subjectKey'], ['limit=0', 'limit'], ['cursor=abc', 'cursor']] as const) await bad(`security-events?${range()}&${q}`, p);
  assert.ok([400, 422].includes((await no(`security-events?${range()}&ip=198.51.100.24`)).status), 'IP ile arama yok');
  await bad('security-events/summary?days=90', 'days');
  assert.ok([400, 404, 422].includes((await no('security-events/kimlik-degil')).status));
  assert.equal((await no(`security-events/${randomUUID()}`)).status, 404);
});

test('özet: günler boşluksuz, grup ve önem toplamı aynı; önemli olay genel bakışta sayılır', async () => {
  const at = async (days: number) => ok<Schemas['SecuritySummary']>(`security-events/summary?days=${days}`, 'SecuritySummary');
  const before = await at(7);
  const overview = async () => (await ok<Schemas['AdminOverview']>('overview', 'AdminOverview')).security.importantLast24h;
  const important = await overview();
  await emit({ type: 'support.user.unmasked', severity: 'medium', decision: 'allow', kind: 'admin', actor: boss.id, minutes: 0 });
  await emit({ type: 'auth.refresh.reuse_detected', severity: 'high', minutes: 0 });
  const s = await at(7);
  assert.deepEqual([s.days, s.byDay.length, s.total - before.total], [7, 7, 2]);
  assert.equal(s.byDay.reduce((n, d) => n + d.total, 0), s.total);
  assert.equal(s.byCategory.reduce((n, c) => n + c.total, 0), s.total);
  assert.equal(Object.values(s.bySeverity).reduce((n, c) => n + c, 0), s.total);
  const count = (x: Schemas['SecuritySummary'], c: string) => x.byCategory.find((r) => r.category === c)?.last24h ?? 0;
  assert.equal(count(s, 'unmask') - count(before, 'unmask'), 1);
  assert.equal((s.byDay.at(-1)?.important ?? 0) - (before.byDay.at(-1)?.important ?? 0), 1);
  assert.equal(await overview() - important, 1);
  assert.deepEqual([(await at(1)).byDay.length, (await at(30)).byDay.length], [1, 30]);
});

test('tek olay: ilişkili sayılar ve denetim kaydı; ayrıntıda maskesiz adres yok (LOG-02, LOG-03)', async () => {
  const tag = `${REQ}-tek`;
  const [actor, who] = [randomUUID(), `tek-${run}`];
  await emit({ type: 'auth.otp.failed', kind: 'user', actor, who, request: tag, minutes: 3 });
  await emit({ type: 'auth.otp.failed', kind: 'user', actor, who, request: `${tag}-2`, minutes: 2 });
  await emit({ type: 'ratelimit.exceeded', reason: 'auth-otp-verify', request: tag, minutes: 1 });
  const id = (await events(`requestId=${tag}&type=auth.otp.failed`)).items[0]?.id ?? '';
  const d = await ok<Schemas['SecurityEventDetail']>(`security-events/${id}`, 'SecurityEventDetail');
  assert.deepEqual([d.event.id, d.related], [id, { sameActor: 1, sameSubject: 1, sameRequest: 1 }]);
  assert.ok(!JSON.stringify(d).includes('198.51.100.24'));
  assert.equal((await audits('backoffice.security_event.viewed'))[0]?.object_id, id);
});
