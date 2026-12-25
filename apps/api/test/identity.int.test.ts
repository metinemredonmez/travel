// Giriş akışı uçtan uca (ACC-01, ACC-03; 43-api §3; AUT-02, AUT-03, SES-01, SES-02, SES-04, WEB-03, PRS-01).
// Gerçek PostgreSQL + Valkey; e-posta yerel dosya taşıyıcısından okunur. Her yanıt spec şemasıyla doğrulanır.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { betaCodeHmac } from '../src/modules/identity/credentials.js';
import { asOwner, dbNow, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const PEPPER = 'test-only-identity-pepper-0123456789ab';
const run = Date.now().toString(36);
let base = '';
let mailDir = '';
let app: NestExpressApplication;
let worker: INestApplicationContext;

interface Call {
  status: number;
  body: Record<string, unknown>;
  headers: Headers;
  cookies: string[];
}

async function call(
  method: string,
  path: string,
  opts: { body?: unknown; raw?: string; type?: string; cookie?: string; origin?: string | null; headers?: Record<string, string> } = {},
): Promise<Call> {
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  if (opts.cookie) headers.cookie = opts.cookie;
  let payload: string | undefined;
  if (opts.raw !== undefined || opts.body !== undefined) {
    payload = opts.raw ?? JSON.stringify(opts.body);
    headers['content-type'] = opts.type ?? 'application/json';
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: payload });
  const text = await res.text();
  return {
    status: res.status,
    body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    headers: res.headers,
    cookies: res.headers.getSetCookie(),
  };
}

function cookieHeader(setCookies: string[]): string {
  return setCookies.map((c) => c.split(';')[0]).join('; ');
}

function cookieValue(setCookies: string[], name: string): string | undefined {
  return setCookies.find((c) => c.startsWith(`${name}=`))?.split(';')[0]?.slice(name.length + 1);
}

async function readCode(email: string, after: number): Promise<string> {
  // Kod e-postasını worker gönderir (outbox → kuyruk → dosya); birkaç yüz ms sürebilir.
  for (let i = 0; i < 300; i++) {
    const files = (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
    for (const f of files.sort().reverse()) {
      const text = await readFile(join(mailDir, f), 'utf8');
      const m = /Giriş kodun: ([0-9]{6})/.exec(text);
      if (text.includes(`To: ${email}\r\n`) && m?.[1] && !seen.has(f) && Number.isFinite(after)) {
        seen.add(f);
        return m[1];
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Kod e-postası bulunamadı: ${email}`);
}
const seen = new Set<string>();

/** Giriş kodu e-postasındaki kod ve tek kullanımlık bağlantı (D2-01). */
async function readLinkMail(email: string): Promise<{ code: string; link: string }> {
  for (let i = 0; i < 300; i++) {
    const files = (await readdir(mailDir)).filter((f) => f.endsWith('.eml'));
    for (const f of files.sort().reverse()) {
      const text = await readFile(join(mailDir, f), 'utf8');
      const code = /Giriş kodun: ([0-9]{6})/.exec(text)?.[1];
      const link = /\/giris\/baglanti#([A-Za-z0-9_-]{43})\r\n/.exec(text)?.[1];
      if (text.includes(`To: ${email}\r\n`) && code && link && !seen.has(f)) {
        seen.add(f);
        return { code, link };
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Bağlantılı kod e-postası bulunamadı: ${email}`);
}

async function requestCode(email: string): Promise<{ challengeId: string; code: string }> {
  const r = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'login' } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/OtpChallenge', r.body), []);
  return { challengeId: r.body.challengeId as string, code: await readCode(email.toLowerCase(), Date.now()) };
}

async function newInvite(maxUses = 1): Promise<string> {
  const code = `BETA-TEST-${run.toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  await asOwner('INSERT INTO identity.beta_invite (code_hmac, max_uses) VALUES ($1, $2)', [betaCodeHmac(PEPPER, code), maxUses]);
  return code;
}

async function seedUser(email: string): Promise<void> {
  await asOwner("INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed')", [email]);
}

async function login(email: string, cookie?: string): Promise<{ cookies: string[]; csrf: string; body: Record<string, unknown> }> {
  const { challengeId, code } = await requestCode(email);
  const r = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web' }, cookie });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { cookies: r.cookies, csrf: r.body.csrfToken as string, body: r.body };
}

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-mail-'));
  // IP boyutundaki sınırlar test sayısına göre yükseltilir; e-posta boyutu (auth-otp-email) varsayılanda kalır.
  useTestEnv({
    MAIL_FILE_DIR: mailDir,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'auth-otp-request': [{ limit: 1000, windowSeconds: 3600 }],
      'auth-otp-verify': [{ limit: 1000, windowSeconds: 600 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
  await worker.close();
});

test('yeni hesap: davet kodu zorunlu; kodla hesap açılır, __Host- çerezleri kurulur, /v1/me spec\'e uyar', async () => {
  const typed = `Yeni.${run}@Example.TEST`;
  const email = typed.toLowerCase();
  const { challengeId, code } = await requestCode(typed);

  // E-postadaki bağlantılar sabit origin'den (MAIL-01); giriş bağlantısı `#` sonrasında (D2-01).
  const files = await readdir(mailDir);
  const mails = await Promise.all(files.map((f) => readFile(join(mailDir, f), 'utf8')));
  const mail = mails.find((m) => m.includes(`To: ${email}\r\n`)) ?? '';
  assert.match(mail, /http:\/\/127\.0\.0\.1:3000\/giris\/baglanti#[A-Za-z0-9_-]{43}\r\n/);

  const noInvite = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web' } });
  assert.equal(noInvite.status, 403);
  assert.equal(noInvite.body.code, 'beta-invite-required');
  assert.deepEqual(validate('#/components/schemas/Problem', noInvite.body), []);
  const badInvite = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web', betaInviteCode: 'BETA-YOK-0000' } });
  assert.equal(badInvite.status, 403);
  assert.equal(badInvite.body.code, 'beta-invite-required');

  const invite = await newInvite(1);
  const ok = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web', betaInviteCode: invite } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', ok.body), []);
  assert.equal(ok.body.isNewUser, true);
  assert.equal((ok.body.user as Record<string, unknown>).email, email);
  assert.equal((ok.body.user as Record<string, unknown>).displayName, null);
  assert.equal(((ok.body.user as Record<string, unknown>).consents as Record<string, unknown>).privacyNoticeVersion, 'test-1');

  // SES-01: oturum çerezi HttpOnly + Secure + Lax; CSRF çerezi JS'e açık, Strict; ikisi de __Host- (Domain yok, Path=/).
  const sid = ok.cookies.find((c) => c.startsWith('__Host-sid='));
  const csrf = ok.cookies.find((c) => c.startsWith('__Host-csrf='));
  assert.ok(sid && csrf);
  assert.match(sid, /; Path=\/; Secure; SameSite=Lax; Max-Age=\d+; HttpOnly$/);
  assert.match(csrf, /; Path=\/; Secure; SameSite=Strict; Max-Age=\d+$/);
  assert.doesNotMatch(`${sid}${csrf}`, /Domain=/i);
  assert.equal(cookieValue(ok.cookies, '__Host-csrf'), ok.body.csrfToken);

  // Ham token veritabanında yok; yalnız SHA-256'sı var.
  const token = cookieValue(ok.cookies, '__Host-sid') ?? '';
  const rows = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM identity.session WHERE token_hash = $1', [
    createHash('sha256').update(token).digest(),
  ]);
  assert.equal(rows[0]?.n, '1');

  // Aynı kod ikinci kez kullanılamaz (AUT-03).
  const again = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web', betaInviteCode: invite } });
  assert.equal(again.status, 400);
  assert.equal(again.body.code, 'otp-invalid');

  // Tek kullanımlık davet doldu: başka e-posta aynı kodla hesap açamaz.
  const other = await requestCode(`baska.${run}@example.test`);
  const reused = await call('POST', '/v1/auth/otp/verify', { body: { ...other, client: 'web', betaInviteCode: invite } });
  assert.equal(reused.status, 403);

  const me = await call('GET', '/v1/me', { cookie: cookieHeader(ok.cookies), origin: null });
  assert.equal(me.status, 200);
  assert.deepEqual(validate('#/components/schemas/User', me.body), []);
  assert.equal(me.headers.get('cache-control'), 'private, no-store');

  const side = await asOwner<{ use_count: number; redeemed: string; consent: string; audit: string }>(
    `SELECT bi.use_count,
            (SELECT count(*)::text FROM identity.beta_invite_redemption r WHERE r.beta_invite_id = bi.id) AS redeemed,
            (SELECT count(*)::text FROM identity.consent_record c JOIN identity.app_user u ON u.id = c.subject_id
              WHERE u.email_normalized = $2 AND c.purpose = 'privacy_notice') AS consent,
            (SELECT count(*)::text FROM platform.audit_log a JOIN identity.app_user u ON u.id::text = a.object_id::text
              WHERE u.email_normalized = $2 AND a.action = 'identity.user.create') AS audit
       FROM identity.beta_invite bi WHERE bi.code_hmac = $1`,
    [betaCodeHmac(PEPPER, invite), email],
  );
  assert.deepEqual(side[0], { use_count: 1, redeemed: '1', consent: '1', audit: '1' });
});

test('5 yanlış denemede kod yanar; doğru kod da artık geçmez; olay yazılır (AUT-02)', async () => {
  const email = `deneme.${run}@example.test`;
  await seedUser(email);
  const since = await dbNow();
  const { challengeId, code } = await requestCode(email);
  const wrong = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code: wrong, client: 'web' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'otp-invalid');
  }
  const late = await call('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web' } });
  assert.equal(late.status, 400);
  assert.equal(late.body.code, 'otp-invalid');
  const events = await asOwner<{ n: string }>(
    "SELECT count(*)::text AS n FROM platform.security_event WHERE event_type = 'auth.otp.locked' AND occurred_at >= $1",
    [since],
  );
  assert.equal(events[0]?.n, '1');
});

test('girişte oturum yenilenir (SES-02); çıkış CSRF ister; çıkıştan sonra oturum geçersiz (SES-04)', async () => {
  const email = `mevcut.${run}@example.test`;
  await seedUser(email);
  const first = await login(email);
  assert.equal(first.body.isNewUser, false);
  const second = await login(email, cookieHeader(first.cookies));
  const old = await call('GET', '/v1/me', { cookie: cookieHeader(first.cookies), origin: null });
  assert.equal(old.status, 401, 'eski oturum yenilemeden sonra geçersiz olmalı');
  const reason = await asOwner<{ revoke_reason: string }>(
    `SELECT s.revoke_reason FROM identity.session s JOIN identity.app_user u ON u.id = s.user_id
      WHERE u.email_normalized = $1 ORDER BY s.created_at LIMIT 1`,
    [email],
  );
  assert.equal(reason[0]?.revoke_reason, 'rotated');

  const cookie = cookieHeader(second.cookies);
  // Spec: gövde zorunlu (LogoutInput; alanlar isteğe bağlı) → `{}`.
  const noToken = await call('POST', '/v1/auth/logout', { cookie, body: {} });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.body.code, 'csrf-failed');
  // Başka oturumun token'ı bu oturumda geçmez.
  const foreign = await call('POST', '/v1/auth/logout', { cookie, headers: { 'x-csrf-token': first.csrf }, body: {} });
  assert.equal(foreign.status, 403);
  // Çerez ile başlık farklıysa geçmez.
  const mismatch = await call('POST', '/v1/auth/logout', {
    cookie: cookie.replace(/__Host-csrf=[^;]+/, '__Host-csrf=x.y'),
    headers: { 'x-csrf-token': second.csrf },
    body: {},
  });
  assert.equal(mismatch.status, 403);

  const noBody = await call('POST', '/v1/auth/logout', { cookie, headers: { 'x-csrf-token': second.csrf } });
  assert.equal(noBody.status, 422);
  const out = await call('POST', '/v1/auth/logout', { cookie, headers: { 'x-csrf-token': second.csrf }, body: {} });
  assert.equal(out.status, 204);
  assert.ok(out.cookies.some((c) => c.startsWith('__Host-sid=;') && c.includes('Max-Age=0')));
  const after = await call('GET', '/v1/me', { cookie, origin: null });
  assert.equal(after.status, 401);
  assert.equal(after.body.code, 'unauthenticated');

  // scope=all: kullanıcının tüm oturumları kapanır.
  const a = await login(email);
  const b = await login(email);
  const all = await call('POST', '/v1/auth/logout', { cookie: cookieHeader(a.cookies), headers: { 'x-csrf-token': a.csrf }, body: { scope: 'all' } });
  assert.equal(all.status, 204);
  const bMe = await call('GET', '/v1/me', { cookie: cookieHeader(b.cookies), origin: null });
  assert.equal(bMe.status, 401);
});

test('Origin, Fetch Metadata ve kimlik bilgisi kuralları (WEB-03, SES-01)', async () => {
  const body = { email: `origin.${run}@example.test`, purpose: 'login' };
  const evil = await call('POST', '/v1/auth/otp/request', { body, origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.body.code, 'csrf-failed');
  const crossSite = await call('POST', '/v1/auth/otp/request', { body, headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(crossSite.status, 403);
  const both = await call('GET', '/v1/me', { cookie: '__Host-sid=abc', headers: { authorization: 'Bearer x' }, origin: null });
  assert.equal(both.status, 400);
  assert.equal(both.body.code, 'ambiguous-credentials');
  const bearer = await call('GET', '/v1/me', { headers: { authorization: 'Bearer x' }, origin: null });
  assert.equal(bearer.status, 401);
  assert.equal(bearer.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
  const none = await call('GET', '/v1/me', { origin: null });
  assert.equal(none.status, 401);
  const forged = await call('GET', '/v1/me', { cookie: `__Host-sid=${'A'.repeat(43)}`, origin: null });
  assert.equal(forged.status, 401);
  for (const r of [evil, crossSite, both, bearer, none]) assert.deepEqual(validate('#/components/schemas/Problem', r.body), []);
});

test('gövde spec şemasıyla doğrulanır: bilinmeyen alan 422, JSON dışı 415, desteklenmeyen akış 422 (INP-01)', async () => {
  const email = `govde.${run}@example.test`;
  const extra = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'login', admin: true } });
  assert.equal(extra.status, 422);
  assert.deepEqual(extra.body.errors, [{ pointer: '/admin', code: 'unknown_field', detail: 'Bu alan bu istekte kullanılamaz.' }]);
  const missing = await call('POST', '/v1/auth/otp/request', { body: { email } });
  assert.equal(missing.status, 422);
  assert.equal((missing.body.errors as { pointer: string }[])[0]?.pointer, '/purpose');
  const text = await call('POST', '/v1/auth/otp/request', { raw: 'email=x', type: 'text/plain' });
  assert.equal(text.status, 415);
  assert.equal(text.body.code, 'unsupported-media-type');
  const guest = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'guest_upgrade' } });
  assert.equal(guest.status, 422);
  const badEmail = await call('POST', '/v1/auth/otp/request', { body: { email: 'çağrı@example.test', purpose: 'login' } });
  assert.equal(badEmail.status, 422);
  assert.equal((badEmail.body.errors as { pointer: string }[])[0]?.pointer, '/email');
  const mobile = await call('POST', '/v1/auth/otp/verify', {
    body: { challengeId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10', code: '123456', client: 'mobile' },
  });
  assert.equal(mobile.status, 422);
  const badCode = await call('POST', '/v1/auth/otp/verify', {
    body: { challengeId: '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10', code: '12345a', client: 'web' },
  });
  assert.equal(badCode.status, 422);
  for (const r of [extra, missing, text, guest, badEmail, mobile, badCode]) {
    const schema = r.status === 422 ? 'ValidationProblem' : 'Problem';
    assert.deepEqual(validate(`#/components/schemas/${schema}`, r.body), [], JSON.stringify(r.body));
  }
});

test('giriş bağlantısı (D2-01): kimlik olmadan tek kullanım; kodla birlikte tükenir; süre ve biçim; bağlantı yalnız giriş kodunda', async () => {
  const email = `baglanti.${run}@example.test`;
  await seedUser(email);
  const r = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'login' } });
  assert.equal(r.status, 202);
  const { code, link } = await readLinkMail(email);
  const [row] = await asOwner<{ link_hmac: Buffer | null; template_version: string }>(
    `SELECT c.link_hmac, o.template_version FROM identity.otp_challenge c
       JOIN notifications.email_outbox o ON o.dedupe_key = 'otp-' || c.id
      WHERE c.id = $1`,
    [r.body.challengeId],
  );
  assert.equal(row?.link_hmac?.length, 32, 'satırda yalnız 32 baytlık HMAC');
  assert.ok(!row?.link_hmac?.equals(Buffer.from(link)), 'ham bağlantı saklanmaz');
  assert.equal(row?.template_version, '2');

  // Girişim kimliği olmadan bağlantıyla giriş: web çerezi ve aynı AuthResult.
  const ok = await call('POST', '/v1/auth/otp/link', { body: { token: link, client: 'web' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', ok.body), []);
  assert.equal((ok.body.user as { email: string }).email, email);
  assert.ok(ok.cookies.some((c) => c.startsWith('__Host-sid=')));
  const me = await call('GET', '/v1/me', { cookie: cookieHeader(ok.cookies), origin: null });
  assert.equal(me.status, 200);
  // Tek kullanım: aynı bağlantı da aynı e-postadaki kod da artık geçmez (tek challenge).
  for (const again of [
    await call('POST', '/v1/auth/otp/link', { body: { token: link, client: 'web' } }),
    await call('POST', '/v1/auth/otp/verify', { body: { challengeId: r.body.challengeId, code, client: 'web' } }),
  ]) {
    assert.deepEqual([again.status, again.body.code], [400, 'otp-invalid']);
  }
  // Güvenlik olayı arka planda yazılır.
  let events: { reason_code: string; details: Record<string, unknown> }[] = [];
  for (let i = 0; i < 100 && events.length === 0; i++) {
    events = await asOwner<{ reason_code: string; details: Record<string, unknown> }>(
      "SELECT reason_code, details FROM platform.security_event WHERE event_type = 'auth.login.succeeded' AND actor_id = $1",
      [(ok.body.user as { id: string }).id],
    );
    if (events.length === 0) await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(events.map((e) => [e.reason_code, e.details.via]), [['login', 'link']]);

  // Bilinmeyen ama biçimi doğru token kodla aynı yanıtı alır; biçimsiz token şema hatası (422).
  const unknown = await call('POST', '/v1/auth/otp/link', { body: { token: 'Z'.repeat(43), client: 'web' } });
  assert.deepEqual([unknown.status, unknown.body.code], [400, 'otp-invalid']);
  assert.equal((await call('POST', '/v1/auth/otp/link', { body: { token: 'kisa', client: 'web' } })).status, 422);

  // Süresi geçmiş bağlantı geçmez (kodla aynı süre).
  const late = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'login' } });
  const lateMail = await readLinkMail(email);
  await asOwner("UPDATE identity.otp_challenge SET created_at = now() - interval '11 minutes', expires_at = now() - interval '2 minutes' WHERE id = $1", [
    late.body.challengeId,
  ]);
  const expired = await call('POST', '/v1/auth/otp/link', { body: { token: lateMail.link, client: 'web' } });
  assert.deepEqual([expired.status, expired.body.code], [400, 'otp-invalid']);

  // Bağlantı yalnız giriş amacında: veritabanı başka amaçta bağlantı kaydını reddeder.
  await assert.rejects(
    asOwner("UPDATE identity.otp_challenge SET purpose = 'guest_upgrade' WHERE id = $1", [late.body.challengeId]),
    /otp_challenge_link_hmac_ck/,
  );
});

test('kilitlenme koruması (D2-01, AUT-02): başkası kodu kilitlese ve kotayı doldursa da sahibi e-postadaki bağlantıyla girer', async () => {
  await roomInWindow();
  const victim = `kurban.${run}@example.test`;
  await seedUser(victim);
  // Saldırgan kurbanın adresine kotanın tamamı kadar kod ister ve girişim kimliklerini bilerek kodları kilitler.
  const challenges: string[] = [];
  for (let i = 0; i < 5; i++) {
    const r = await call('POST', '/v1/auth/otp/request', { body: { email: victim, purpose: 'login' } });
    assert.equal(r.status, 202);
    challenges.push(r.body.challengeId as string);
  }
  const limited = await call('POST', '/v1/auth/otp/request', { body: { email: victim, purpose: 'login' } });
  assert.deepEqual([limited.status, limited.body.code], [429, 'captcha-required']);
  const last = challenges[challenges.length - 1] as string;
  for (let i = 0; i < 5; i++) {
    const w = await call('POST', '/v1/auth/otp/verify', { body: { challengeId: last, code: '000000', client: 'web' } });
    assert.equal(w.status, 400);
  }
  const mails: { code: string; link: string }[] = [];
  for (let i = 0; i < 5; i++) mails.push(await readLinkMail(victim));
  // Kurban girişim kimliğini bilmez; kutusundaki son e-postanın bağlantısı (kodu kilitli olsa da) içeri alır.
  const [newest] = await asOwner<{ id: string }>(
    "SELECT id FROM identity.otp_challenge WHERE email_normalized = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
    [victim],
  );
  assert.equal(newest?.id, last);
  let entered = 0;
  for (const m of mails) {
    const r = await call('POST', '/v1/auth/otp/link', { body: { token: m.link, client: 'web' } });
    if (r.status === 200) entered++;
    else assert.deepEqual([r.status, r.body.code], [400, 'otp-invalid']);
  }
  assert.equal(entered, 5, 'kilitli koddaki dahil her e-postanın bağlantısı bir kez geçer');
});

test('e-posta başına saatte 5 kod; 6. istek 429 captcha-required; yanıt hesabın varlığını sızdırmaz (ACC-01 AC2, AC4)', async () => {
  await roomInWindow();
  const known = `bilinen.${run}@example.test`;
  await seedUser(known);
  const unknown = `bilinmeyen.${run}@example.test`;
  const shapes: string[] = [];
  for (const email of [known, unknown]) {
    for (let i = 0; i < 5; i++) {
      const r = await call('POST', '/v1/auth/otp/request', { body: { email, purpose: 'login' } });
      assert.equal(r.status, 202);
      shapes.push(Object.keys(r.body).sort().join(','));
    }
  }
  assert.equal(new Set(shapes).size, 1);
  const limited = await call('POST', '/v1/auth/otp/request', { body: { email: unknown.toUpperCase(), purpose: 'login' } });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'captcha-required');
  assert.equal(limited.body.limitClass, 'auth-otp-email');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.deepEqual(validate('#/components/schemas/Problem', limited.body), []);
});
