// Kapalı beta uçtan uca (ADM-09, ACC-03; A-12; 0079; 43-openapi-admin.yaml): davet kodu üretme, kullanma ve iptal; bekleme
// listesinden davet → worker → e-posta → kayıt; listeden çıkarma; davet zorunluluğunun bayrakla kalkması. Kod tahmin ve tekrar
// (AUT-03, BUS-04), yarış (BUS-02), gönderim anında yetki (BUS-05), kod ve adres sızıntısı (KEY-01, LOG-02, API-02).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { EmailSendHandler } from '../src/modules/notifications/email-send.handler.js';
import { WaitlistInviteHandler } from '../src/modules/notifications/waitlist-invite.js';
import type { WorkerConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { type Outbox } from '../src/platform/outbox.js';
import type { JobRegistry } from '../src/platform/worker/jobs.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { testMonitor } from './support/integrations.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const DAY = 86_400_000;
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let worker: INestApplicationContext | undefined;
let base = '';
let siteBase = '';
let mailDir = '';
interface Who { client: Client; id: string }
let boss: Who;
/** Yetkili ama son beş dakikada doğrulanmamış. */
let stalePerson: Who;
let support: Who;

interface Invite { id: string; codePrefix: string | null; maxUses: number; useCount: number; state: string; source: string; note: string | null; createdBy: string | null; revokedAt: string | null; code?: string }
interface Entry { id: string; emailMasked: string; status: string; marketing: string; inviteState: string | null; inviteExpiresAt: string | null; removedAt: string | null; invitedByName: string | null }
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }
interface Waitlist extends Page<Entry> { counts: { waiting: number; invited: number; joined: number; removed: number } }

async function person(label: string, role: string): Promise<Who> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const key = (): Record<string, string> => ({ 'idempotency-key': randomUUID() });
const no = (method: string, path: string, body?: unknown, extra: Record<string, string> = {}, who = boss) => call<Problem>(method, `/admin/v1/${path}`, who.client, body, extra);
async function ok<T>(method: string, path: string, body?: unknown, status = 200, extra: Record<string, string> = {}): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, boss.client, body, extra);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
const audits = (action: string, id: string) =>
  asOwner<{ outcome: string; after: Record<string, unknown> | null }>('SELECT outcome, after FROM platform.audit_log WHERE action = $1 AND object_id = $2 ORDER BY id', [action, id]);

const invites = async (query = ''): Promise<Page<Invite>> => {
  const p = await ok<Page<Invite>>('GET', `beta-invites?${query}`);
  for (const i of p.items) assert.deepEqual(validate('#/components/schemas/BetaInvite', { ...i }), []);
  return p;
};
const one = async (id: string): Promise<Invite> => (await invites('limit=100')).items.find((i) => i.id === id) as Invite;
const newInvite = (over: Record<string, unknown> = {}, extra = key()): Promise<Invite & { code: string }> =>
  ok('POST', 'beta-invites', { maxUses: 1, expiresAt: new Date(Date.now() + 7 * DAY).toISOString(), ...over }, 201, extra);
const waitlist = async (query = ''): Promise<Waitlist> => {
  const p = await ok<Waitlist>('GET', `waitlist?${query}`);
  for (const e of p.items) assert.deepEqual(validate('#/components/schemas/WaitlistEntryMasked', { ...e }), []);
  assert.deepEqual(validate('#/components/schemas/WaitlistCounts', { ...p.counts }), []);
  return p;
};
const entry = async (id: string): Promise<Entry> => (await waitlist('limit=100')).items.find((e) => e.id === id) as Entry;
const address = (label: string) => `beta.${label}.${run}@example.test`;
async function join_(label: string): Promise<string> {
  const [r] = await asOwner<{ id: string }>(`INSERT INTO identity.waitlist_entry (email_normalized, city, source) VALUES ($1, 'Sakarya', 'web') RETURNING id`, [address(label)]);
  return r?.id ?? '';
}

// ---- Site tarafı ----

const seen = new Set<string>();
/** Adrese gelen, daha önce okunmamış ve kalıba uyan ileti. */
async function mail(email: string, pattern: RegExp): Promise<{ value: string; text: string }> {
  for (let i = 0; i < 400; i++) {
    for (const f of (await readdir(mailDir)).filter((x) => x.endsWith('.eml') && !seen.has(x))) {
      const text = await readFile(join(mailDir, f), 'utf8');
      const value = pattern.exec(text)?.[1];
      if (text.includes(`To: ${email}\r\n`) && value !== undefined) {
        seen.add(f);
        return { value, text };
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`E-posta bulunamadı: ${email}`);
}
async function post(path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(`${siteBase}${path}`, { method: 'POST', headers: { origin: 'http://127.0.0.1:3000', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}
/** Giriş kodu istenir ve doğrulama isteği hazırlanır; `betaInviteCode` verilirse kayıtta kullanılır. */
async function signup(email: string): Promise<(betaInviteCode?: string) => Promise<{ status: number; body: Record<string, unknown> }>> {
  const r = await post('/v1/auth/otp/request', { email, purpose: 'login' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const { value } = await mail(email, /Giriş kodunuz: ([0-9]{6})/);
  return (betaInviteCode) => post('/v1/auth/otp/verify', { challengeId: r.body.challengeId, code: value, client: 'web', ...(betaInviteCode === undefined ? {} : { betaInviteCode }) });
}
const signupVia = async (email: string) => (await asOwner<{ signup_via: string }>('SELECT signup_via FROM identity.app_user WHERE email_normalized = $1', [email]))[0]?.signup_via;

/** Kod hiçbir tabloda düz hâliyle durmaz (KEY-01, LOG-02). */
async function nowhere(code: string): Promise<void> {
  const [r] = await asOwner<{ n: number }>(
    `SELECT (SELECT count(*) FROM platform.audit_log a WHERE a::text LIKE $1) + (SELECT count(*) FROM platform.idempotency_key k WHERE k::text LIKE $1)
          + (SELECT count(*) FROM platform.outbox o WHERE o::text LIKE $1) + (SELECT count(*) FROM notifications.email_outbox e WHERE e::text LIKE $1)
          + (SELECT count(*) FROM identity.beta_invite b WHERE b::text LIKE $1) AS n`, [`%${code.slice(10)}%`]);
  assert.equal(Number(r?.n), 0);
}

before(async () => {
  await migrateTestDb();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-beta-mail-'));
  useTestEnv({ MAIL_FILE_DIR: mailDir });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-bet-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive', 'auth-otp-request', 'auth-otp-verify'].map((k) => [k, [{ limit: 5000, windowSeconds: 600 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  const r = new Redis(process.env.VALKEY_URL as string);
  await r.flushdb();
  r.disconnect();
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  await site.listen(0, '127.0.0.1');
  siteBase = `http://127.0.0.1:${(site.getHttpServer().address() as AddressInfo).port}`;
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  boss = await person('bya', 'admin');
  stalePerson = await person('byd', 'admin');
  support = await person('bys', 'support');
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [boss.id]);
});

after(async () => {
  await asOwner(`UPDATE platform.feature_flag SET enabled = true WHERE key = 'beta.invite_required'`);
  await app?.close();
  await site?.close();
  await worker?.close();
});

test('davet kodu: bir kez gösterilir, hesap açar; sınırı aşılmaz, iptal edilen ve dolan kod ayırt edilmez (AUT-03, BUS-02, BUS-04, KEY-01)', async () => {
  const body = { maxUses: 1, expiresAt: new Date(Date.now() + 7 * DAY).toISOString() };
  problem(await no('POST', 'beta-invites', body), 400, 'idempotency-key-missing');
  problem(await no('POST', 'beta-invites', body, key(), support), 403, 'forbidden');
  problem(await no('POST', 'beta-invites', body, key(), stalePerson), 401, 'reauth-required');
  problem(await no('POST', 'beta-invites', { ...body, maxUses: 0 }, key()), 422, 'validation-failed', '/maxUses');
  problem(await no('POST', 'beta-invites', { ...body, expiresAt: new Date(Date.now() - 1000).toISOString() }, key()), 422, 'validation-failed', '/expiresAt');
  problem(await no('POST', 'beta-invites', { ...body, expiresAt: new Date(Date.now() + 400 * DAY).toISOString() }, key()), 422, 'validation-failed', '/expiresAt');
  // PostgreSQL bunları da tarih sayar; ham metin veritabanına gitmez (INP-01).
  for (const expiresAt of ['infinity', 'tomorrow', '2027-01-15']) problem(await no('POST', 'beta-invites', { ...body, expiresAt }, key()), 422, 'validation-failed', '/expiresAt');
  problem(await no('POST', 'beta-invites', { ...body, code: 'BETA-SEC-ILMI-SKOD' }, key()), 422, 'validation-failed', '/code');

  const k = key();
  const made = await newInvite({ ...body, note: 'Sapanca pilotu' }, k);
  assert.deepEqual(validate('#/components/schemas/BetaInviteCreated', { ...made }), []);
  assert.match(made.code, /^BETA(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
  assert.deepEqual([made.codePrefix, made.state, made.source, made.createdBy, made.note], [made.code.slice(5, 9), 'active', 'panel', boss.id, 'Sapanca pilotu']);
  assert.deepEqual(await newInvite({ ...body, note: 'Sapanca pilotu' }, k), made, 'aynı anahtar ilk yanıtı döner, ikinci kod üretmez');
  problem(await no('POST', 'beta-invites', { ...body, maxUses: 2 }, k), 422, 'idempotency-key-reused');
  assert.ok(!('code' in (await one(made.id))));
  await nowhere(made.code);

  // Tek kullanımlık koda aynı anda iki kayıt: yalnız biri geçer.
  const [a, b] = await Promise.all([signup(address('yaris1')), signup(address('yaris2'))]);
  const both = await Promise.all([a(made.code), b(made.code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 403]);
  const refused = both.find((r) => r.status === 403)?.body;
  assert.equal(refused?.code, 'beta-invite-required');
  const used = await one(made.id);
  assert.deepEqual([used.useCount, used.state], [1, 'used_up']);

  const other = await newInvite({ maxUses: 5 });
  await ok('DELETE', `beta-invites/${other.id}`, undefined, 204);
  await ok('DELETE', `beta-invites/${other.id}`, undefined, 204);
  assert.equal((await audits('identity.beta_invite.revoke', other.id)).length, 1);
  assert.equal((await one(other.id)).state, 'revoked');
  const third = await signup(address('iptal'));
  const late = await third(other.code);
  assert.deepEqual([late.status, late.body.code, late.body.detail], [403, 'beta-invite-required', refused?.detail]);
  problem(await no('DELETE', `beta-invites/${randomUUID()}`), 404, 'not-found');

  const active = await invites('state=active&source=panel&limit=1');
  assert.ok(active.items.every((i) => i.state === 'active' && i.source === 'panel'));
  problem(await no('GET', 'beta-invites?state=hepsi'), 422, 'validation-failed', '#/query/state');
});

test('bekleme listesi: adres maskeli; davet worker üzerinden e-postayla gider, kod kaydı açar, tekrar çalışan iş ikinci kod üretmez (BUS-04, LOG-02)', async () => {
  const waiting = await join_('bekleyen');
  const removed = await join_('cikan');
  const member = await join_('uye');
  await asOwner(`INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed')`, [address('uye')]);
  await ok('DELETE', `waitlist/${removed}`, undefined, 204);
  const page = await waitlist('limit=100');
  assert.ok(!JSON.stringify(page).includes(run), 'adres hiçbir alanda açık değil (API-02)');
  assert.ok(page.counts.waiting >= 2 && page.counts.removed >= 1);
  problem(await no('GET', 'waitlist?q=beta'), 422, 'validation-failed');

  const body = { entryIds: [waiting, removed, member, uuidv7()] };
  problem(await no('POST', 'waitlist/invitations', body), 400, 'idempotency-key-missing');
  problem(await no('POST', 'waitlist/invitations', body, key(), stalePerson), 401, 'reauth-required');
  problem(await no('POST', 'waitlist/invitations', { entryIds: [] }, key()), 422, 'validation-failed', '/entryIds');
  problem(await no('POST', 'waitlist/invitations', { entryIds: [waiting, waiting] }, key()), 422, 'validation-failed', '/entryIds');
  problem(await no('POST', 'waitlist/invitations', { ...body, validDays: 90 }, key()), 422, 'validation-failed', '/validDays');
  const k = key();
  const sent = await ok<{ results: { id: string; outcome: string }[] }>('POST', 'waitlist/invitations', body, 200, k);
  assert.deepEqual(validate('#/components/schemas/WaitlistInviteResult', { ...sent }), []);
  assert.deepEqual(sent.results.map((r) => r.outcome), ['invited', 'removed', 'has_account', 'not_found']);
  assert.deepEqual(await ok('POST', 'waitlist/invitations', body, 200, k), sent, 'aynı anahtar ikinci davet göndermez');
  assert.deepEqual((await ok<typeof sent>('POST', 'waitlist/invitations', { entryIds: [waiting] }, 200, key())).results[0]?.outcome, 'already_invited');

  const { value: code, text } = await mail(address('bekleyen'), /Davet kodunuz: (BETA-[0-9A-Z-]{19})\r\n/);
  assert.match(text, /\/giris\r\n/);
  await nowhere(code);
  const now = await entry(waiting);
  assert.deepEqual([now.status, now.inviteState], ['invited', 'active']);
  assert.ok(now.invitedByName && Math.abs(Date.parse(now.inviteExpiresAt ?? '') - Date.now() - 14 * DAY) < DAY);
  assert.deepEqual((await audits('identity.waitlist.invite', waiting)).map((x) => [x.outcome, x.after?.validDays]), [['success', 14]]);
  const [invite] = (await invites('source=waitlist&limit=1')).items;
  assert.deepEqual([invite?.codePrefix, invite?.maxUses, invite?.createdBy], [code.slice(5, 9), 1, boss.id]);
  await worker?.get(WaitlistInviteHandler, { strict: false }).handle({ waitlistEntryId: waiting });
  assert.equal((await asOwner(`SELECT 1 FROM notifications.email_outbox WHERE template_code = 'waitlist_invite' AND to_address = $1`, [address('bekleyen')])).length, 1);

  const verify = await signup(address('bekleyen'));
  assert.equal((await verify(code)).status, 200);
  assert.equal(await signupVia(address('bekleyen')), 'beta_invite');
  assert.equal((await entry(waiting)).inviteState, 'used');
  assert.ok((await waitlist()).counts.joined >= 1);
});

test('listeden çıkarılana bekleyen davet gönderilmez, kodu iptal olur; geri alınan yeniden davet edilebilir (BUS-05)', async () => {
  const id = await join_('vazgecen');
  const email = address('vazgecen');
  // İş ve gönderim elle çalıştırılır: arada kişi listeden çıkarılabilsin.
  await asOwner(`UPDATE identity.waitlist_entry SET status = 'invited', invited_at = now(), invited_by_admin_id = $2, invite_valid_days = 7 WHERE id = $1`, [id, boss.id]);
  const handle = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  const registry = { register: () => undefined } as unknown as JobRegistry;
  const keys = { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string };
  /** Kuyruğa olay yazmaz: iletiyi bu test gönderir. */
  const silent = { add: () => Promise.resolve() } as unknown as Outbox;
  const sent: string[] = [];
  try {
    await new WaitlistInviteHandler(handle.db, keys, silent, registry).handle({ waitlistEntryId: id });
    const [row] = await asOwner<{ id: string }>(`SELECT id FROM notifications.email_outbox WHERE to_address = $1`, [email]);
    problem(await no('DELETE', `waitlist/${id}`, undefined, {}, stalePerson), 401, 'reauth-required');
    await ok('DELETE', `waitlist/${id}`, undefined, 204);
    await ok('DELETE', `waitlist/${id}`, undefined, 204);
    const send = new EmailSendHandler(handle.db, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: null, retryBaseMs: 1 } as unknown as WorkerConfig, keys, {
      send: (m) => {
        sent.push(m.id);
        return Promise.resolve({ providerMessageId: 't', duplicate: false });
      },
    }, registry, testMonitor());
    await send.handle({ emailOutboxId: row?.id ?? '' }, { attempt: 1, maxAttempts: 5 } as never);
    assert.deepEqual(sent, []);
    const [state] = await asOwner<{ status: string; last_error_code: string }>('SELECT status, last_error_code FROM notifications.email_outbox WHERE id = $1', [row?.id]);
    assert.deepEqual([state?.status, state?.last_error_code], ['expired', 'scope_lost']);
  } finally {
    await handle.pool.end();
  }
  const gone = await entry(id);
  assert.deepEqual([gone.status, gone.inviteState], ['removed', null]);
  assert.ok(gone.removedAt);
  assert.equal((await audits('identity.waitlist.remove', id)).length, 1);
  assert.equal((await invites('source=waitlist&state=revoked&limit=100')).items.some((i) => i.createdBy === boss.id), true);
  await ok('POST', `waitlist/${id}/restore`, undefined, 204);
  assert.equal((await entry(id)).status, 'waiting');
  assert.equal((await ok<{ results: { outcome: string }[] }>('POST', 'waitlist/invitations', { entryIds: [id], validDays: 3 }, 200, key())).results[0]?.outcome, 'invited');
  await mail(email, /Davet kodunuz: (BETA-[0-9A-Z-]{19})\r\n/);
  problem(await no('POST', `waitlist/${randomUUID()}/restore`), 404, 'not-found');
});

test('daveti gönderen yönetici yetkisini kaybederse yazılmış ileti gitmez, kod iptal olur ve kişi yeniden bekler (AZ-05, BUS-05)', async () => {
  const id = await join_('yetkisiz');
  const leaver = await person('byl', 'admin');
  await asOwner(`UPDATE identity.waitlist_entry SET status = 'invited', invited_at = now(), invited_by_admin_id = $2, invite_valid_days = 7 WHERE id = $1`, [id, leaver.id]);
  const handle = createDatabase(process.env.DATABASE_URL_WORKER_TEST ?? '', 'worker');
  const registry = { register: () => undefined } as unknown as JobRegistry;
  const keys = { secretKek: process.env.EMAIL_SECRET_KEK as string, secretKekVersion: 1, addressHmacKey: process.env.EMAIL_ADDRESS_HMAC_KEY as string };
  const silent = { add: () => Promise.resolve() } as unknown as Outbox;
  let sent = 0;
  try {
    await new WaitlistInviteHandler(handle.db, keys, silent, registry).handle({ waitlistEntryId: id });
    const [row] = await asOwner<{ id: string }>(`SELECT id FROM notifications.email_outbox WHERE to_address = $1`, [address('yetkisiz')]);
    assert.ok(row);
    await asOwner(`UPDATE identity.admin_role_assignment SET revoked_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL`, [leaver.id]);
    const send = new EmailSendHandler(handle.db, { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: null, retryBaseMs: 1 } as unknown as WorkerConfig, keys, {
      send: () => Promise.resolve({ providerMessageId: `t${String(++sent)}`, duplicate: false }),
    }, registry, testMonitor());
    await send.handle({ emailOutboxId: row.id }, { attempt: 1, maxAttempts: 5 } as never);
  } finally {
    await handle.pool.end();
  }
  assert.equal(sent, 0);
  const back = await entry(id);
  assert.deepEqual([back.status, back.inviteState], ['waiting', null]);
  assert.equal((await audits('identity.waitlist.invite_returned', id)).length, 1);
});

test('davet zorunluluğu bayrakla kalkar ve geri gelir; davetsiz hesap `open` yazılır, verilen kod harcanmaz (ACC-03)', async () => {
  const flags = site?.get(FeatureFlags, { strict: false });
  const flip = async (enabled: boolean): Promise<void> => {
    const { items } = await ok<{ items: { key: string; version: number }[] }>('GET', 'flags');
    const version = items.find((f) => f.key === 'beta.invite_required')?.version;
    await ok('PUT', 'flags/beta.invite_required', { enabled, reason: 'Deneme: kayıt durumu', version });
    flags?.invalidate();
  };
  const invite = await newInvite();
  const closed = await signup(address('kapali'));
  assert.equal((await closed()).body.code, 'beta-invite-required');
  await flip(false);
  const [open, withCode] = await Promise.all([signup(address('acik')), signup(address('kodlu'))]);
  assert.equal((await open()).status, 200);
  assert.equal((await withCode(invite.code)).status, 200);
  assert.deepEqual([await signupVia(address('acik')), await signupVia(address('kodlu')), (await one(invite.id)).useCount], ['open', 'open', 0]);
  await flip(true);
  const again = await signup(address('kapali2'));
  assert.equal((await again()).body.code, 'beta-invite-required');
});
