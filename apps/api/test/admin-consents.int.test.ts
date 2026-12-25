// Pazarlama izni işletmesi uçtan uca (A-19; G-07, G-26; 0087; 43-openapi-admin.yaml adminCreateIysCommand, adminLookupMarketingDecision,
// adminListIysDeliveries, adminListPushDeliveries): İYS'nin geri çevirdiği karar beşincide elle çözüm bekler, ulaşılamayan İYS sayılmaz;
// geçersiz saymayı isteyen onaylayamaz (BUS-01); yalnız yönetici (AZ-05); adres maskeli ve her sorgu kayıtta (LOG-01, LOG-02).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas } from '@travel/contract';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { IysSyncHandler } from '../src/modules/identity/iys-sync.handler.js';
import type { IysConsent, IysTransport } from '../src/modules/identity/iys-transport.js';
import { createDatabase } from '../src/platform/database.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { testMonitor } from './support/integrations.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Iys = AdminSchemas['IysDelivery'];
type Lookup = AdminSchemas['MarketingDecisions'];
const spec = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const REASON = 'İYS adres biçimini hatalı diye geri çeviriyor.';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let base = '';
let boss: Client;
let second: Client;
let editor: Client;
const people: string[] = [];

async function person(label: string, role: string): Promise<{ client: Client; id: string }> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  people.push(me.id);
  return { client, id: me.id };
}
const http = <T = unknown>(who: Client, method: string, path: string, body?: unknown) => call<T & Omit<Problem, 'status'>>(method, `/admin/v1/deliveries${path}`, who, body);
const address = (label: string) => `${label}.${run}@example.test`;
async function decide(label: string, ...actions: ('granted' | 'withdrawn')[]): Promise<string[]> {
  const [u] = await asOwner<{ id: string }>(
    `INSERT INTO identity.app_user (email_normalized, email_verified_at, display_name, signup_via) VALUES ($1, now(), 'Deneme', 'admin_seed') RETURNING id`, [address(label)]);
  const ids: string[] = [];
  for (const action of actions) {
    const [c] = await asOwner<{ id: string }>(
      `INSERT INTO identity.consent_record (subject_type, subject_id, purpose, action, document_code, document_version, channel, iys_status)
       VALUES ('user', $1, 'marketing_email', $2, 'pazarlama', 'test', 'web', 'pending') RETURNING id`, [u?.id, action]);
    ids.push(c?.id ?? '');
  }
  return ids;
}
const row = async (who: Client, id: string, status = ''): Promise<Iys | undefined> => {
  const res = await http<{ items: Iys[] }>(who, 'GET', `/iys?limit=100${status === '' ? '' : `&status=${status}`}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const found = res.body.items.find((x) => x.id === id);
  if (found !== undefined) assert.deepEqual(spec('#/components/schemas/IysDelivery', { ...found }), []);
  return found;
};
const command = (who: Client, id: string, kind: string, reason = REASON) => http<Iys>(who, 'POST', `/iys/${id}/commands`, { kind, reason });

class FakeIys implements IysTransport {
  readonly enabled = true;
  readonly reject = new Set<string>();
  fail = false;
  sent: string[] = [];
  send(batch: readonly IysConsent[]) {
    this.sent = batch.map((c) => c.id);
    if (this.fail) return Promise.reject(new Error('iys_unreachable'));
    return Promise.resolve({ accepted: this.sent.filter((id) => !this.reject.has(id)), rejected: this.sent.filter((id) => this.reject.has(id)) });
  }
}

test('takılan karar (G-26; BUS-01, BUS-02, AZ-05, LOG-01): beş ret sonrası elle çözüm bekler, kesinti sayılmaz, sonraki karar bekler; iki yönetici geçersiz sayar; yeniden deneme sayacı sıfırlar', async () => {
  const [first = '', next = ''] = await decide('takilan', 'granted', 'withdrawn');
  const [other = ''] = await decide('yeniden', 'withdrawn');
  const { db, pool } = createDatabase(process.env.DATABASE_URL_WORKER_TEST as string, 'worker');
  const iys = new FakeIys();
  const job = new IysSyncHandler(db, iys, { register: () => undefined } as unknown as JobRegistry, testMonitor());
  try {
    iys.reject.add(first).add(other);
    for (let i = 0; i < 4; i++) await job.run();
    iys.fail = true;
    for (let i = 0; i < 3; i++) await job.run();
    iys.fail = false;
    assert.deepEqual([(await row(boss, first))?.attempts, (await row(boss, first))?.needsDecision], [4, false], 'ulaşılamayan İYS sayılmaz');
    assert.deepEqual([(await command(boss, first, 'retry')).status, (await command(boss, first, 'retry')).body.code], [401, 'reauth-required']);
    await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = ANY($1::uuid[]) AND revoked_at IS NULL', [people]);
    assert.deepEqual([(await command(boss, first, 'retry')).status, (await command(boss, first, 'retry')).body.code], [409, 'invalid-state']);
    await job.run();
    const held = await row(boss, first, 'held');
    assert.deepEqual([held?.attempts, held?.needsDecision, held?.waitingBehind, held?.voidRequest, held?.status], [5, true, 1, null, 'failed']);
    iys.reject.clear();
    iys.sent = [];
    await job.run();
    assert.ok(![first, next, other].some((id) => iys.sent.includes(id)), 'takılan karar da sonrakiler de gitmez');
    const summary = await http<AdminSchemas['DeliverySummary']>(boss, 'GET', '/summary');
    assert.deepEqual(spec('#/components/schemas/DeliverySummary', { ...summary.body }), []);
    assert.ok(summary.body.iys.held >= 2);

    // Geçersiz sayma: isteyen onaylayamaz, talep ikinci kez açılmaz, editör hiçbirini yapamaz.
    assert.equal((await command(editor, first, 'request_void')).status, 403);
    assert.equal((await command(boss, first, 'request_void', 'kısa')).status, 422);
    assert.deepEqual([(await command(boss, first, 'approve_void')).body.code], ['invalid-state'], 'açık talep yok');
    const asked = await command(boss, first, 'request_void');
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.equal(asked.body.voidRequest?.reason, REASON);
    assert.equal((await command(second, first, 'request_void')).body.code, 'invalid-state');
    const own = await command(boss, first, 'approve_void');
    assert.deepEqual([own.status, own.body.code], [403, 'four-eyes-violation']);
    assert.equal((await command(boss, first, 'reject_void')).body.voidRequest, null);
    assert.equal((await command(second, first, 'request_void')).status, 200);
    const voided = await command(boss, first, 'approve_void');
    assert.deepEqual([voided.status, voided.body.status, voided.body.needsDecision, voided.body.voidRequest], [200, 'not_applicable', false, null]);
    await job.run();
    assert.ok(iys.sent.includes(next) && !iys.sent.includes(first), 'sıradaki kararın yolu açıldı');
    assert.equal((await row(boss, next))?.status, 'synced');
    assert.equal((await asOwner<{ ok: boolean }>('SELECT identity.marketing_email_allowed($1) AS ok', [address('takilan')]))[0]?.ok, false, 'izin değişmez');

    // Yeniden deneme: sayaç sıfırlanır, karar yeniden gider.
    const again = await command(second, other, 'retry');
    assert.deepEqual([again.status, again.body.attempts, again.body.needsDecision], [200, 0, false]);
    await job.run();
    assert.equal((await row(boss, other))?.status, 'synced');
    assert.equal((await command(boss, '01900000-0000-7000-8000-00000000dead', 'retry')).status, 404);

    const audit = await asOwner<{ action: string; outcome: string }>('SELECT action, outcome FROM platform.audit_log WHERE object_id = $1 ORDER BY occurred_at, id', [first]);
    assert.deepEqual(audit.map((a) => `${a.action} ${a.outcome}`), [
      'identity.iys.request_void success', 'identity.iys.approve_void denied', 'identity.iys.reject_void success', 'identity.iys.request_void success', 'identity.iys.approve_void success',
    ]);
  } finally {
    await db.destroy();
    await pool.end().catch(() => undefined);
  }
});

test('adrese göre pazarlama kararı (G-07; AZ-05, LOG-01, LOG-02): son karar önce; bilinmeyen adres boş; adres yanıtta ve kayıtta açık durmaz; yalnız yönetici', async () => {
  await decide('sorgu', 'granted', 'withdrawn', 'granted');
  const email = address('sorgu');
  const res = await http<Lookup>(boss, 'POST', '/marketing-decision', { email: ` ${email.toUpperCase()} ` });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(spec('#/components/schemas/MarketingDecisions', { ...res.body }), []);
  assert.deepEqual([res.body.allowed, res.body.decisions.map((d) => d.decision), res.body.awaitingConfirmationUntil], [true, ['granted', 'withdrawn', 'granted'], null]);
  const none = await http<Lookup>(boss, 'POST', '/marketing-decision', { email: address('hic-yok') });
  assert.deepEqual([none.status, none.body.allowed, none.body.decisions], [200, false, []]);
  assert.ok(!JSON.stringify([res.body, none.body]).includes(run), 'açık adres dönmez');
  assert.equal((await http(boss, 'POST', '/marketing-decision', { email: 'adres değil' })).status, 422);
  assert.equal((await http(editor, 'POST', '/marketing-decision', { email })).status, 403);
  const audit = await asOwner<{ after: { address: string; found: boolean } }>(
    `SELECT after FROM platform.audit_log WHERE action = 'identity.marketing.lookup' AND outcome = 'success' ORDER BY occurred_at DESC, id DESC LIMIT 2`);
  assert.deepEqual(audit.map((a) => a.after.found), [false, true]);
  assert.ok(!JSON.stringify(audit).includes(run));
});

test('telefon bildirimi listesi (G-07; AZ-05, LOG-02): süzgeç ve imleç; metin ve cihaz anahtarı dönmez', async () => {
  const res = await http<{ items: AdminSchemas['PushDelivery'][] }>(boss, 'GET', '/push?limit=5');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  for (const item of res.body.items) assert.deepEqual(spec('#/components/schemas/PushDelivery', { ...item }), []);
  assert.equal((await http(boss, 'GET', '/push?status=yok')).status, 422);
  assert.equal((await http(editor, 'GET', '/push')).status, 403);
});

before(async () => {
  await migrateTestDb();
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-izn-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  ({ client: boss } = await person('izin-bir', 'admin'));
  ({ client: second } = await person('izin-iki', 'admin'));
  ({ client: editor } = await person('izin-ed', 'ops_editor'));
});
after(async () => {
  await app?.close();
});
