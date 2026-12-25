// Mobil oturum uçtan uca (SES-M; 43-api §3 Akış 3; 41 §10.5; SES-01, SES-02, SES-04, SES-05, TOK-01, WEB-03, LOG-01).
// Gerçek PostgreSQL + Valkey; e-posta yerel dosya taşıyıcısından. Mobil istemci tarayıcı değildir: Origin ve çerez
// göndermez, platformunu `X-Client-Version` ile bildirir, kimliği `Authorization: Bearer` ile taşır.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { Redis } from 'ioredis';
import { betaCodeHmac } from '../src/modules/identity/credentials.js';
import { signAccessToken } from '../src/modules/identity/mobile-tokens.js';
import { CSRF_HEADER } from '../src/platform/csrf.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { MOBILE_TEST_KID, useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

type Auth = Schemas['AuthResult'];
type Pair = Schemas['TokenPair'];
interface ProblemBody {
  code: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const PEPPER = 'test-only-identity-pepper-0123456789ab';
const IOS = { 'x-client-version': 'ios/1.4.2' };
const ANDROID = { 'x-client-version': 'android/2.0.0+5' };
const run = Date.now().toString(36);
let base = '';
let mailDir = '';
let notice = '';
let app: NestExpressApplication;
let worker: INestApplicationContext;

interface Res<T> {
  status: number;
  body: T;
  headers: Headers;
  cookies: string[];
}

async function call<T>(
  method: string,
  path: string,
  o: { body?: unknown; bearer?: string; headers?: Record<string, string>; origin?: string; cookie?: string; csrf?: string; at?: string } = {},
): Promise<Res<T>> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.origin !== undefined) headers.origin = o.origin;
  if (o.bearer !== undefined) headers.authorization = `Bearer ${o.bearer}`;
  if (o.cookie !== undefined) headers.cookie = o.cookie;
  if (o.csrf !== undefined) headers[CSRF_HEADER] = o.csrf;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${o.at ?? base}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers, cookies: res.headers.getSetCookie() };
}

const email = (label: string): string => `mobil.${label}.${run}@example.test`;
const seen = new Set<string>();

async function readCode(to: string): Promise<string> {
  for (let i = 0; i < 300; i++) {
    for (const f of (await readdir(mailDir)).filter((x) => x.endsWith('.eml')).sort().reverse()) {
      if (seen.has(f)) continue;
      const text = await readFile(join(mailDir, f), 'utf8');
      const m = /Giriş kodunuz: ([0-9]{6})/.exec(text);
      if (text.includes(`To: ${to}\r\n`) && m?.[1]) {
        seen.add(f);
        return m[1];
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Kod e-postası bulunamadı: ${to}`);
}

async function seedUser(label: string): Promise<string> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, signup_via) VALUES ($1, 'admin_seed') RETURNING id",
    [email(label)],
  );
  if (!u) throw new Error('kullanıcı yok');
  return u.id;
}

async function challenge(to: string): Promise<{ challengeId: string; code: string }> {
  const r = await call<{ challengeId: string }>('POST', '/v1/auth/otp/request', { body: { email: to, purpose: 'login' }, headers: IOS });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return { challengeId: r.body.challengeId, code: await readCode(to) };
}

/** Mobil e-posta koduyla giriş; token çifti döner. */
async function mobileLogin(
  label: string,
  o: { headers?: Record<string, string>; bearer?: string; deviceName?: string; betaInviteCode?: string } = {},
): Promise<{ body: Auth; tokens: Pair }> {
  const { challengeId, code } = await challenge(email(label));
  const r = await call<Auth & ProblemBody>('POST', '/v1/auth/otp/verify', {
    body: { challengeId, code, client: 'mobile', deviceName: o.deviceName ?? 'Deniz iPhone', ...(o.betaInviteCode ? { betaInviteCode: o.betaInviteCode } : {}) },
    headers: o.headers ?? IOS,
    bearer: o.bearer,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/AuthResult', r.body), []);
  assert.deepEqual(r.cookies, [], 'mobil girişte çerez yazılmaz');
  assert.equal(r.body.csrfToken, null);
  assert.ok(r.body.tokens);
  return { body: r.body, tokens: r.body.tokens };
}

const refresh = (token: string, extra: Record<string, string> = {}) =>
  call<Pair & ProblemBody>('POST', '/v1/auth/refresh', { body: { refreshToken: token }, headers: { ...IOS, ...extra } });
const me = (bearer: string) => call<Schemas['User'] & ProblemBody>('GET', '/v1/me', { bearer });

async function families(userId: string): Promise<{ id: string; client: string; device_label: string | null; revoke_reason: string | null }[]> {
  return asOwner(
    'SELECT id, client, device_label, revoke_reason FROM identity.refresh_token_family WHERE user_id = $1 ORDER BY created_at, id',
    [userId],
  );
}

async function events(type: string, actor: string): Promise<{ severity: string; reason_code: string | null; details: Record<string, unknown> }[]> {
  for (let i = 0; i < 40; i++) {
    const rows = await asOwner<{ severity: string; reason_code: string | null; details: Record<string, unknown> }>(
      "SELECT severity, reason_code, details FROM platform.security_event WHERE event_type = $1 AND actor_id = $2 AND occurred_at > now() - interval '5 minutes'",
      [type, actor],
    );
    if (rows.length > 0) return rows;
    await new Promise((r) => setTimeout(r, 50));
  }
  return [];
}

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  mailDir = await mkdtemp(join(tmpdir(), 'travel-mail-'));
  useTestEnv({
    MAIL_FILE_DIR: mailDir,
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      'auth-otp-request': [{ limit: 1000, windowSeconds: 3600 }],
      'auth-otp-email': [{ limit: 1000, windowSeconds: 3600 }],
      'auth-otp-verify': [{ limit: 1000, windowSeconds: 600 }],
      'auth-refresh': [{ limit: 1000, windowSeconds: 60 }],
      // Aile başına sınır gerçek değerin altında: sınır testi hızlı biter; diğer testler aile başına 6'yı aşmaz.
      'auth-refresh-family': [{ limit: 6, windowSeconds: 60 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  await app.close();
  await worker.close();
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`mobil.%.${run}@example.test`]);
});

test('mobil giriş (SES-M, SES-01): e-posta koduyla token çifti, çerez yok; Bearer ile istek CSRF istemez; Origin kuralı sürer; yeni hesabın rızası mobil kanalda', async () => {
  const userId = await seedUser('giris');
  const { body, tokens } = await mobileLogin('giris');
  assert.equal(body.user?.id, userId);
  assert.equal(body.session.absoluteExpiresAt, null);
  assert.equal(tokens.tokenType, 'Bearer');
  assert.equal(tokens.expiresIn, 900);
  assert.ok(tokens.refreshExpiresIn > 2_591_000 && tokens.refreshExpiresIn <= 2_592_000, String(tokens.refreshExpiresIn));
  assert.match(tokens.refreshToken, /^rt1\.[A-Za-z0-9_-]{43}$/);
  assert.equal(Date.parse(body.session.idleExpiresAt) > Date.now() + 29 * 86_400_000, true);
  assert.deepEqual(
    (await families(userId)).map((f) => [f.client, f.device_label, f.revoke_reason]),
    [['ios', 'Deniz iPhone', null]],
  );
  // Refresh token yalnız özetiyle saklanır.
  const [stored] = await asOwner<{ n: number }>(
    'SELECT count(*)::int AS n FROM identity.refresh_token t JOIN identity.refresh_token_family f ON f.id = t.family_id WHERE f.user_id = $1 AND octet_length(t.token_hash) = 32',
    [userId],
  );
  assert.equal(stored?.n, 1);

  const profile = await me(tokens.accessToken);
  assert.equal(profile.status, 200, JSON.stringify(profile.body));
  assert.deepEqual(validate('#/components/schemas/User', profile.body), []);
  assert.equal(profile.body.id, userId);

  // Durum değiştiren Bearer isteği CSRF token'ı istemez (çerez yok); rıza kaydı mobil kanalda.
  const consent = await call<ProblemBody>('PUT', '/v1/me/consents', { bearer: tokens.accessToken, body: { analytics: true, marketingEmail: false, privacyNoticeVersion: notice } });
  assert.equal(consent.status, 200, JSON.stringify(consent.body));
  const consents = await asOwner<{ purpose: string; channel: string }>('SELECT purpose, channel FROM identity.consent_record WHERE subject_id = $1', [userId]);
  assert.deepEqual(consents.map((c) => [c.purpose, c.channel]).sort(), [['analytics_cookies', 'mobile'], ['privacy_notice', 'mobile']]);
  // Origin gelirse yine izinli listede olmalı; siteler arası Fetch Metadata reddedilir (WEB-03).
  const evil = await call<ProblemBody>('PUT', '/v1/me/consents', { bearer: tokens.accessToken, origin: 'https://evil.example', body: { analytics: false, marketingEmail: false } });
  assert.deepEqual([evil.status, evil.body.code], [403, 'csrf-failed']);
  const cross = await call<ProblemBody>('PUT', '/v1/me/consents', { bearer: tokens.accessToken, headers: { 'sec-fetch-site': 'cross-site' }, body: { analytics: false, marketingEmail: false } });
  assert.equal(cross.status, 403);
  // Çerez + Bearer belirsizdir (SES-01).
  const both = await call<ProblemBody>('GET', '/v1/me', { bearer: tokens.accessToken, cookie: '__Host-sid=abc' });
  assert.deepEqual([both.status, both.body.code], [400, 'ambiguous-credentials']);

  // Erişim token'ı yalnız yapılandırılmış anahtarla: başka anahtar, değiştirilmiş gövde ve refresh token'ı Bearer olarak 401.
  const forged = signAccessToken(
    { issuer: ORIGIN, signingKeyId: MOBILE_TEST_KID, signingKey: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey, verifyKeys: new Map() },
    { userId, familyId: (await families(userId))[0]?.id ?? '', authTime: Math.floor(Date.now() / 1000) },
    Math.floor(Date.now() / 1000),
  );
  for (const bad of [forged, tokens.refreshToken, `${tokens.accessToken.slice(0, -2)}AA`]) {
    const r = await me(bad);
    assert.equal(r.status, 401);
    assert.equal(r.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
  }

  // Yeni hesap: davet koduyla mobilde açılır; aydınlatma kaydı mobil kanalda.
  const code = `BETA-MOB-${run.toUpperCase()}`;
  await asOwner('INSERT INTO identity.beta_invite (code_hmac, max_uses) VALUES ($1, 1)', [betaCodeHmac(PEPPER, code)]);
  const fresh = await mobileLogin('yeni', { headers: ANDROID, betaInviteCode: code, deviceName: ' Pixel\u0000 8 ' });
  assert.equal(fresh.body.isNewUser, true);
  const freshId = fresh.body.user?.id ?? '';
  const [privacy] = await asOwner<{ channel: string }>("SELECT channel FROM identity.consent_record WHERE subject_id = $1 AND purpose = 'privacy_notice'", [freshId]);
  assert.equal(privacy?.channel, 'mobile');
  assert.deepEqual((await families(freshId)).map((f) => [f.client, f.device_label]), [['android', 'Pixel 8']]);
  const login = await events('auth.login.succeeded', freshId);
  assert.ok(login.some((e) => e.details.client === 'android'));
});

test('mobil giriş kuralları: platform başlığı zorunlu, kod tüketilmez; Bearer ile yeni giriş önceki aileyi kapatır (SES-02)', async () => {
  const userId = await seedUser('kural');
  const { challengeId, code } = await challenge(email('kural'));
  const variants: Record<string, string>[] = [{}, { 'x-client-version': 'web/1.0.0' }, { 'x-client-version': 'ios/' }];
  for (const headers of variants) {
    const r = await call<ProblemBody>('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'mobile' }, headers });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    if (r.body.errors) assert.equal(r.body.errors[0]?.pointer, '/client');
  }
  // Kod tüketilmedi: aynı kodla mobil giriş olur.
  const first = await call<Auth>('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'mobile' }, headers: IOS });
  assert.equal(first.status, 200);
  const a1 = first.body.tokens as Pair;
  // Aynı cihaz yeniden giriş yaparsa önceki aile `rotated` ile kapanır; eski erişim ve refresh token'ı geçmez.
  const second = await mobileLogin('kural', { bearer: a1.accessToken });
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['rotated', null]);
  assert.equal((await me(a1.accessToken)).status, 401);
  assert.equal((await refresh(a1.refreshToken)).status, 401);
  assert.equal((await me(second.tokens.accessToken)).status, 200);
});

test('yenileme (SES-05): token döner; aynı anda iki yenileme aynı ardılı alır; ardıl kullanıldıktan sonra eski token aileyi kapatır, erişim hemen düşer', async () => {
  const userId = await seedUser('yenile');
  const { tokens: t1 } = await mobileLogin('yenile');
  const r2 = await refresh(t1.refreshToken);
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  assert.deepEqual(validate('#/components/schemas/TokenPair', r2.body), []);
  assert.equal(r2.headers.get('cache-control'), 'private, no-store');
  assert.notEqual(r2.body.refreshToken, t1.refreshToken);
  assert.notEqual(r2.body.accessToken, t1.accessToken);
  // Eski erişim token'ı süresi bitene kadar geçerlidir (aile açık).
  assert.equal((await me(t1.accessToken)).status, 200);

  // Eşzamanlı iki yenileme (ör. iki istek aynı anda 401 aldı): ikisi de aynı ardılı alır, yeni dal doğmaz.
  const [c1, c2] = await Promise.all([refresh(r2.body.refreshToken), refresh(r2.body.refreshToken)]);
  assert.deepEqual([c1.status, c2.status], [200, 200]);
  assert.equal(c1.body.refreshToken, c2.body.refreshToken);
  const [count] = await asOwner<{ n: number }>(
    'SELECT count(*)::int AS n FROM identity.refresh_token t JOIN identity.refresh_token_family f ON f.id = t.family_id WHERE f.user_id = $1',
    [userId],
  );
  assert.equal(count?.n, 3, 'kök + iki ardıl; tekrar yeni token üretmedi');
  const replayed = await events('auth.refresh.replayed', userId);
  assert.ok(replayed.length >= 1);

  // Ardıl (R3) kullanıldı; R2 artık tekrar: aile kapanır, yüksek önemli olay, bütün token'lar hemen düşer.
  const r4 = await refresh(c1.body.refreshToken);
  assert.equal(r4.status, 200);
  const reuse = await refresh(r2.body.refreshToken);
  assert.deepEqual([reuse.status, reuse.body.code], [401, 'unauthenticated']);
  assert.equal(reuse.headers.get('www-authenticate'), 'Bearer error="invalid_token"');
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['reuse_detected']);
  const high = await events('auth.refresh.reuse_detected', userId);
  assert.deepEqual(high.map((e) => e.severity), ['high']);
  assert.ok(!JSON.stringify(high).includes(r2.body.refreshToken.slice(4)), 'olayda token yok');
  assert.equal((await me(r4.body.accessToken)).status, 401);
  assert.equal((await refresh(r4.body.refreshToken)).status, 401);

  // Bilinmeyen ve biçimsiz token aynı 401; gövde şeması dışı 422.
  assert.equal((await refresh(`rt1.${'A'.repeat(43)}`)).status, 401);
  assert.equal((await refresh(`x${'A'.repeat(40)}`)).status, 401);
  assert.equal((await call<ProblemBody>('POST', '/v1/auth/refresh', { body: { refreshToken: 'kisa' } })).status, 422);
  assert.equal((await call<ProblemBody>('POST', '/v1/auth/refresh', { body: { refreshToken: t1.refreshToken, extra: 1 } })).status, 422);
});

test('yenileme toleransı sınırlıdır: 10 saniyeden sonra kullanılmış token tekrarı aileyi kapatır; aile başına dakikada sınır', async () => {
  await roomInWindow(10, 60);
  const userId = await seedUser('pencere');
  const { tokens } = await mobileLogin('pencere');
  const next = await refresh(tokens.refreshToken);
  assert.equal(next.status, 200);
  await new Promise((r) => setTimeout(r, 10_500));
  const late = await refresh(tokens.refreshToken);
  assert.equal(late.status, 401);
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['reuse_detected']);

  // Aile başına sınır (testte 6/dk): 7. yenileme 429; sayaç başka ailede bağımsız.
  const { tokens: t } = await mobileLogin('pencere');
  let current = t.refreshToken;
  for (let i = 0; i < 6; i++) {
    const r = await refresh(current);
    assert.equal(r.status, 200, `${i}: ${JSON.stringify(r.body)}`);
    current = r.body.refreshToken;
  }
  const limited = await refresh(current);
  assert.equal(limited.status, 429);
  // Sınır transaction'ı geri aldı: token kullanılmadı, aile açık.
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['reuse_detected', null]);
});

test('çıkış ve iptal (SES-04): current yalnız bu aile; web "all" mobil aileleri de kapatır; askıya alma ve hesap silme Bearer\'ı hemen düşürür', async () => {
  const userId = await seedUser('cikis');
  const phone = await mobileLogin('cikis');
  const tablet = await mobileLogin('cikis', { headers: ANDROID, deviceName: 'Tablet' });
  const out = await call<ProblemBody>('POST', '/v1/auth/logout', { bearer: phone.tokens.accessToken, body: { scope: 'current' } });
  assert.equal(out.status, 204, JSON.stringify(out.body));
  assert.deepEqual(out.cookies, []);
  assert.equal((await me(phone.tokens.accessToken)).status, 401);
  assert.equal((await refresh(phone.tokens.refreshToken)).status, 401);
  assert.equal((await me(tablet.tokens.accessToken)).status, 200);

  // Web'den "tüm cihazlardan çık": mobil aile de kapanır.
  const { challengeId, code } = await challenge(email('cikis'));
  const web = await call<Auth>('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'web' }, origin: ORIGIN });
  assert.equal(web.status, 200);
  const cookie = web.cookies.map((c) => c.split(';')[0]).join('; ');
  const all = await call<ProblemBody>('POST', '/v1/auth/logout', { cookie, csrf: web.body.csrfToken ?? '', origin: ORIGIN, body: { scope: 'all' } });
  assert.equal(all.status, 204);
  assert.equal((await me(tablet.tokens.accessToken)).status, 401);
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['logout', 'logout']);

  // Mobilden "all": web oturumları da kapanır.
  const again = await mobileLogin('cikis');
  const { challengeId: c2, code: k2 } = await challenge(email('cikis'));
  const web2 = await call<Auth>('POST', '/v1/auth/otp/verify', { body: { challengeId: c2, code: k2, client: 'web' }, origin: ORIGIN });
  const cookie2 = web2.cookies.map((c) => c.split(';')[0]).join('; ');
  assert.equal((await call('GET', '/v1/me', { cookie: cookie2 })).status, 200);
  assert.equal((await call('POST', '/v1/auth/logout', { bearer: again.tokens.accessToken, body: { scope: 'all' } })).status, 204);
  assert.equal((await call('GET', '/v1/me', { cookie: cookie2 })).status, 401);

  // Askıya alınan hesap: açık ailenin erişim ve refresh token'ı hemen geçmez.
  const sus = await mobileLogin('cikis');
  await asOwner("UPDATE identity.app_user SET status = 'suspended' WHERE id = $1", [userId]);
  assert.equal((await me(sus.tokens.accessToken)).status, 401);
  assert.equal((await refresh(sus.tokens.refreshToken)).status, 401);
  await asOwner("UPDATE identity.app_user SET status = 'active' WHERE id = $1", [userId]);

  // Hesap silme talebi (ACC-05 AC3): bütün aileler aynı transaction'da kapanır.
  const del = await mobileLogin('cikis');
  const other = await mobileLogin('cikis', { headers: ANDROID });
  const d = await call<ProblemBody>('DELETE', '/v1/me', { bearer: del.tokens.accessToken });
  assert.equal(d.status, 202, JSON.stringify(d.body));
  for (const t of [del.tokens, other.tokens]) {
    assert.equal((await me(t.accessToken)).status, 401);
    assert.equal((await refresh(t.refreshToken)).status, 401);
  }
  const reasons = (await families(userId)).map((f) => f.revoke_reason);
  assert.deepEqual(reasons.slice(-2), ['account_deleted', 'account_deleted']);
  assert.ok(reasons.every((r) => r !== null));
});

test('mobil veri dışa aktarma (ACC-07): Bearer ile talep ve bağlantı; dökümde mobil oturumlar var, token yok; aile kapanınca bağlantı geçmez', async () => {
  const userId = await seedUser('aktar');
  const { tokens } = await mobileLogin('aktar', { deviceName: 'Ece iPad' });
  const job = await call<Schemas['ExportJob'] & ProblemBody>('POST', '/v1/me/export', { bearer: tokens.accessToken });
  assert.equal(job.status, 202, JSON.stringify(job.body));
  const link = await call<Schemas['ExportJob']>('GET', `/v1/me/exports/${job.body.id}`, { bearer: tokens.accessToken });
  assert.equal(link.status, 200);
  assert.match(link.body.downloadUrl ?? '', /\/v1\/data-exports\//);
  const d = await fetch((link.body.downloadUrl ?? '').replace(ORIGIN, base));
  assert.equal(d.status, 200);
  const text = await d.text();
  const doc = JSON.parse(text) as Schemas['DataExportDocument'] & { mobileSessions: { client: string; deviceLabel: string | null; revokedAt: string | null }[] };
  assert.deepEqual(validate('#/components/schemas/DataExportDocument', doc), []);
  assert.deepEqual(doc.mobileSessions.map((s) => [s.client, s.deviceLabel, s.revokedAt]), [['ios', 'Ece iPad', null]]);
  assert.ok(!text.includes(tokens.refreshToken.slice(4)) && !text.includes('token_hash'));

  // İndirme tek seferlik; yeni talebin bağlantısı aile kapanınca (çıkış) geçersiz (SES-04).
  const job2 = await call<Schemas['ExportJob'] & ProblemBody>('POST', '/v1/me/export', { bearer: tokens.accessToken });
  assert.equal(job2.status, 202);
  const link2 = await call<Schemas['ExportJob']>('GET', `/v1/me/exports/${job2.body.id}`, { bearer: tokens.accessToken });
  assert.match(link2.body.downloadUrl ?? '', /\/v1\/data-exports\//);
  await call('POST', '/v1/auth/logout', { bearer: tokens.accessToken, body: { scope: 'current' } });
  assert.equal((await fetch((link2.body.downloadUrl ?? '').replace(ORIGIN, base))).status, 404);
  assert.deepEqual((await families(userId)).map((f) => f.revoke_reason), ['logout']);
});

test('uydurma Bearer olayı: adres başına on dakikada bir satır; istek yine 401 alır (SES-01, LOG-02, RES-01)', async () => {
  await roomInWindow(10, 600);
  const rows = async () => (await asOwner<{ n: number }>(`SELECT count(*)::integer AS n FROM platform.security_event WHERE event_type = 'auth.token.rejected'`))[0]?.n ?? 0;
  const redis = new Redis(process.env.VALKEY_URL as string);
  for (const key of await redis.keys('*token-rejected*')) await redis.del(key);
  redis.disconnect();
  const start = await rows();
  for (let i = 0; i < 8; i++) assert.equal((await call<ProblemBody>('GET', '/v1/me', { bearer: `uydurma.jeton.${String(i)}`, headers: IOS })).status, 401);
  for (let i = 0; i < 100 && (await rows()) === start; i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await rows()) - start, 1);
});

test('mobil kapalı ortam: anahtar yoksa mobil giriş 422, Bearer 401, yenileme 401', async () => {
  const saved = process.env.MOBILE_JWT_PRIVATE_KEY;
  process.env.MOBILE_JWT_PRIVATE_KEY = '';
  const { createApiApp } = await import('../src/bootstrap.js');
  const off = await createApiApp();
  try {
    await off.listen(0, '127.0.0.1');
    const at = `http://127.0.0.1:${(off.getHttpServer().address() as AddressInfo).port}`;
    await seedUser('kapali');
    const { challengeId, code } = await challenge(email('kapali'));
    const r = await call<ProblemBody>('POST', '/v1/auth/otp/verify', { body: { challengeId, code, client: 'mobile' }, headers: IOS, at });
    assert.equal(r.status, 422);
    assert.equal(r.body.errors?.[0]?.pointer, '/client');
    const { tokens } = await mobileLogin('kapali');
    assert.equal((await call('GET', '/v1/me', { bearer: tokens.accessToken, at })).status, 401);
    assert.equal((await call('POST', '/v1/auth/refresh', { body: { refreshToken: tokens.refreshToken }, at })).status, 401);
    // Kapalı ortamdaki ret token'ı tüketmez.
    assert.equal((await refresh(tokens.refreshToken)).status, 200);
  } finally {
    await off.close();
    process.env.MOBILE_JWT_PRIVATE_KEY = saved;
  }
});
