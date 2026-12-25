// CAPTCHA ile kilitleme koruması uçtan uca (AUT-02, AUT-05; docs/56 AUT-02 bulgusu). Gerçek PostgreSQL + Valkey;
// sağlayıcı yerel taklit (captcha-stub.ts). Her senaryoda yan etki de denetlenir: kod (otp_challenge satırı) yalnız
// geçen istekte üretilir; reddedilen token sağlayıcıya ikinci kez gitmez; güvenlik olayında token değil parmak izi var.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Redis } from 'ioredis';
import { type CaptchaStub, startCaptchaStub } from './support/captcha-stub.js';
import { asOwner, migrateTestDb } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
const SECRET = randomBytes(24).toString('base64url');
const SITE_KEYS = { otp_request: 'yerel-site-anahtari-giris', trip_join: 'yerel-site-anahtari-katilim' };
const opened: NestExpressApplication[] = [];
let stub: CaptchaStub;
let redis: Redis;

interface Call {
  status: number;
  body: Record<string, unknown>;
}

async function start(env: Record<string, string>): Promise<string> {
  useTestEnv(env);
  const { createApiApp } = await import('../src/bootstrap.js');
  const app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  opened.push(app);
  return `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
}

const overrides = (o: Record<string, number>): string =>
  JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, limit]) => [k, [{ limit, windowSeconds: 3600 }]])));

async function requestCode(base: string, email: string, extra: Record<string, unknown> = {}, origin = ORIGIN): Promise<Call> {
  const res = await fetch(`${base}/v1/auth/otp/request`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email, purpose: 'login', ...extra }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

async function challenges(email: string): Promise<number> {
  const rows = await asOwner<{ n: string }>('SELECT count(*) AS n FROM identity.otp_challenge WHERE email_normalized = $1', [email]);
  return Number(rows[0]?.n);
}

function assertProblem(r: Call, status: number, code: string, limitClass?: string): void {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(r.body.code, code);
  if (limitClass !== undefined) assert.equal(r.body.limitClass, limitClass);
  assert.deepEqual(validate('#/components/schemas/Problem', r.body), []);
}

/** Kurbanın e-posta kotasını saldırgan gibi doldurur (her istek 202, kod kurbanın kutusuna gider). */
async function exhaust(base: string, email: string, n = 5): Promise<void> {
  for (let i = 0; i < n; i++) assert.equal((await requestCode(base, email)).status, 202);
}

let turnstile = '';
let turnstile2 = '';
let nat = '';
let hcaptcha = '';
let disabled = '';

before(async () => {
  await migrateTestDb();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  redis = new Redis(url);
  stub = await startCaptchaStub({ secret: SECRET, siteKeys: SITE_KEYS, hostname: '127.0.0.1', action: 'otp_request' });
  const captcha = { CAPTCHA_SECRET: SECRET, CAPTCHA_STUB_BASE_URL: stub.url };
  // E-posta boyutu varsayılanda (5); IP boyutu yükseltilir. Tavan bu testte saatte 2 (varsayılan 10 dakikada 1).
  turnstile = await start({
    ...captcha,
    CAPTCHA_PROVIDER: 'turnstile',
    RATE_LIMIT_OVERRIDES: overrides({ 'auth-otp-request': 1000, 'auth-otp-email-captcha': 2 }),
  });
  // Aynı Valkey'i paylaşan ikinci api örneği (çok örnekli dağıtım; AUT-05).
  turnstile2 = await start({
    ...captcha,
    CAPTCHA_PROVIDER: 'turnstile',
    RATE_LIMIT_OVERRIDES: overrides({ 'auth-otp-request': 1000, 'auth-otp-email-captcha': 2 }),
  });
  // Ortak NAT: IP başına 2, e-posta başına 1.
  nat = await start({ ...captcha, CAPTCHA_PROVIDER: 'turnstile', RATE_LIMIT_OVERRIDES: overrides({ 'auth-otp-request': 2, 'auth-otp-email': 1 }) });
  hcaptcha = await start({
    ...captcha,
    CAPTCHA_PROVIDER: 'hcaptcha',
    CAPTCHA_SITE_KEY_OTP_REQUEST: SITE_KEYS.otp_request,
    CAPTCHA_SITE_KEY_TRIP_JOIN: SITE_KEYS.trip_join,
    RATE_LIMIT_OVERRIDES: overrides({ 'auth-otp-request': 1000 }),
  });
  disabled = await start({ RATE_LIMIT_OVERRIDES: overrides({ 'auth-otp-request': 1000 }) });
});

beforeEach(async () => {
  await redis.flushdb();
});

after(async () => {
  for (const app of opened) await app.close();
  await stub.close();
  redis.disconnect();
});

test('AUT-02: başkası kotayı doldursa da kurban geçerli CAPTCHA ile kod alır; CAPTCHA\'sız 429; tavan aşılınca 429 rate-limited', async () => {
  await roomInWindow();
  const victim = `kurban.${run}@example.test`;
  await exhaust(turnstile, victim);
  assertProblem(await requestCode(turnstile, victim), 429, 'captcha-required', 'auth-otp-email');
  assert.equal(await challenges(victim), 5);

  const before = stub.calls.length;
  const passed = await requestCode(turnstile, victim, { captchaToken: 'ok-1' });
  assert.equal(passed.status, 202, JSON.stringify(passed.body));
  assert.deepEqual(validate('#/components/schemas/OtpChallenge', passed.body), []);
  assert.equal(await challenges(victim), 6);
  // Sağlayıcıya yalnız sır ve token gider; istemci IP'si yok (veri en aza indirme).
  assert.equal(stub.calls.length, before + 1);
  const sent = stub.calls[stub.calls.length - 1];
  assert.equal(sent?.provider, 'turnstile');
  assert.match(sent?.contentType ?? '', /^application\/x-www-form-urlencoded/);
  assert.deepEqual(Object.keys(sent?.form ?? {}).sort(), ['response', 'secret']);

  // Tavan (bu testte e-posta başına 2): CAPTCHA çözen biri de posta kutusunu dolduramaz.
  assert.equal((await requestCode(turnstile, victim, { captchaToken: 'ok-2' })).status, 202);
  assertProblem(await requestCode(turnstile, victim, { captchaToken: 'ok-3' }), 429, 'rate-limited', 'auth-otp-email-captcha');
  assert.equal(await challenges(victim), 7);
});

test('AUT-05: token bir kez değerlendirilir; yanlış token da tüketilir; paralel iki istekte yalnız biri geçer; olayda token yok', async () => {
  await roomInWindow();
  const email = `tekrar.${run}@example.test`;
  // Token'lar koşuya özgü: yeniden kullanılan veritabanında önceki koşuların olayları süzgece takılmaz.
  const bad = `bad-1-${run}`;
  const ok = `ok-r-${run}`;
  const slow = `slow-ok-p-${run}`;
  await exhaust(turnstile, email);

  assertProblem(await requestCode(turnstile, email, { captchaToken: bad }), 429, 'captcha-required', 'auth-otp-email');
  assertProblem(await requestCode(turnstile, email, { captchaToken: bad }), 429, 'captcha-required', 'auth-otp-email');
  assert.equal(stub.callsFor(bad), 1, 'yanlış token ikinci kez sağlayıcıya gitmez');

  assert.equal((await requestCode(turnstile, email, { captchaToken: ok })).status, 202);
  assertProblem(await requestCode(turnstile, email, { captchaToken: ok }), 429, 'captcha-required', 'auth-otp-email');
  assert.equal(stub.callsFor(ok), 1, 'geçen token ikinci kez değerlendirilmez');

  const both = await Promise.all([
    requestCode(turnstile, email, { captchaToken: slow }),
    requestCode(turnstile, email, { captchaToken: slow }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [202, 429]);
  assert.equal(stub.callsFor(slow), 1);
  assert.equal(await challenges(email), 7);

  // Güvenlik olayı: sonuç kodu ve anahtarlı parmak izi; token metni yazılmaz (LOG-02). Olay ayrı bağlantıda yazılır;
  // önceki testlerin geç yazılan olayları karışmasın diye bu testin token'larının parmak iziyle süzülür.
  const key = process.env.RATE_LIMIT_KEY ?? '';
  const prints = [bad, ok, slow].map((t) => createHmac('sha256', key).update(`captcha|${t}`).digest('base64url').slice(0, 22));
  let events: { reason_code: string; decision: string; details: string }[] = [];
  for (let i = 0; i < 50 && events.length < 6; i++) {
    events = await asOwner(
      "SELECT reason_code, decision, details::text AS details FROM platform.security_event WHERE event_type = 'captcha.verify' AND details->>'fingerprint' = ANY($1) ORDER BY id",
      [prints],
    );
    if (events.length < 6) await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(events.map((e) => e.reason_code).sort(), ['pass', 'pass', 'rejected', 'replay', 'replay', 'replay']);
  for (const e of events) {
    assert.ok(![bad, ok, slow].some((t) => e.details.includes(t)), 'olayda token yok');
    assert.match(e.details, /"fingerprint": ?"[A-Za-z0-9_-]{22}"/);
  }
});

test('Turnstile: hostname ya da action eşleşmezse geçmez; sağlayıcı arızası 503 ve kod üretmez; sağlayıcının tekrar kodu reddedilir', async () => {
  await roomInWindow();
  const email = `alanlar.${run}@example.test`;
  await exhaust(turnstile, email);
  assertProblem(await requestCode(turnstile, email, { captchaToken: 'host-1' }), 429, 'captcha-required');
  assertProblem(await requestCode(turnstile, email, { captchaToken: 'act-1' }), 429, 'captcha-required');
  assertProblem(await requestCode(turnstile, email, { captchaToken: 'dup-1' }), 429, 'captcha-required');
  for (const token of ['down-1', 'err-1']) {
    const r = await requestCode(turnstile, email, { captchaToken: token });
    assert.equal(r.status, 503, JSON.stringify(r.body));
    assert.equal(r.body.code, 'service-unavailable');
  }
  assert.equal(await challenges(email), 5);
});

test('AUT-02 ortak NAT: IP sınırında token CSRF ve gövde doğrulandıktan sonra değerlendirilir; iki boyut aşılınca bir kez sorulur', async () => {
  await roomInWindow();
  const a = `nat.a.${run}@example.test`;
  const b = `nat.b.${run}@example.test`;
  const c = `nat.c.${run}@example.test`;
  assert.equal((await requestCode(nat, a)).status, 202);
  assert.equal((await requestCode(nat, b)).status, 202);
  assertProblem(await requestCode(nat, c), 429, 'captcha-required', 'auth-otp-request');

  // Yabancı Origin ve bozuk gövde reddedilir; token sağlayıcıya gitmez, harcanmaz.
  assert.equal((await requestCode(nat, c, { captchaToken: 'ok-nat' }, 'https://saldirgan.example')).status, 403);
  assert.equal((await requestCode(nat, c, { captchaToken: 'ok-nat', fazla: true })).status, 422);
  assert.equal(stub.callsFor('ok-nat'), 0);
  const passed = await requestCode(nat, c, { captchaToken: 'ok-nat' });
  assert.equal(passed.status, 202, JSON.stringify(passed.body));
  assert.equal(stub.callsFor('ok-nat'), 1);
  assert.equal(await challenges(c), 1);

  // a'nın e-posta kotası (1) ve IP kotası birlikte aşık: token bir kez sorulur, iki boyut da geçer.
  const both = await requestCode(nat, a, { captchaToken: 'ok-both' });
  assert.equal(both.status, 202, JSON.stringify(both.body));
  assert.equal(stub.callsFor('ok-both'), 1);
  assert.equal(await challenges(a), 2);
});

test('hCaptcha: form gövdesinde sır, token ve site anahtarı, IP yok; sağlayıcının tekrar kodu reddedilir', async () => {
  await roomInWindow();
  const email = `hcaptcha.${run}@example.test`;
  await exhaust(hcaptcha, email);
  const passed = await requestCode(hcaptcha, email, { captchaToken: 'ok-h' });
  assert.equal(passed.status, 202, JSON.stringify(passed.body));
  const sent = stub.calls.find((x) => x.form.response === 'ok-h');
  assert.equal(sent?.provider, 'hcaptcha');
  assert.deepEqual(Object.keys(sent?.form ?? {}).sort(), ['response', 'secret', 'sitekey']);
  assert.equal(sent?.form.sitekey, SITE_KEYS.otp_request);
  assertProblem(await requestCode(hcaptcha, email, { captchaToken: 'dup-h' }), 429, 'captcha-required', 'auth-otp-email');
  assert.equal(await challenges(email), 6);
});

test('hCaptcha akış bağı (D2-05; AUT-05, TOK-02): giriş widget\'ının token\'ı geçer; katılım widget\'ında alınan token giriş kodunda reddedilir', async () => {
  await roomInWindow();
  const email = `hakis.${run}@example.test`;
  await exhaust(hcaptcha, email);
  const foreign = `ok-x-${run}@trip_join`;
  assertProblem(await requestCode(hcaptcha, email, { captchaToken: foreign }), 429, 'captcha-required', 'auth-otp-email');
  const call = stub.calls.find((x) => x.form.response === foreign);
  assert.equal(call?.form.sitekey, SITE_KEYS.otp_request, 'sunucu anahtarı işlemden seçer, istemciden değil');
  assert.equal(await challenges(email), 5);
  const own = `ok-o-${run}@otp_request`;
  assert.equal((await requestCode(hcaptcha, email, { captchaToken: own })).status, 202);
  assert.equal(await challenges(email), 6);
});

test('AUT-05 iki api örneği: aynı token iki örneğe aynı anda gelir; yalnız biri geçer, sağlayıcıya bir kez gider', async () => {
  await roomInWindow();
  const a = `ornek.a.${run}@example.test`;
  const b = `ornek.b.${run}@example.test`;
  await exhaust(turnstile, a);
  await exhaust(turnstile2, b);
  const token = `slow-ok-m-${run}`;
  const [ra, rb] = await Promise.all([requestCode(turnstile, a, { captchaToken: token }), requestCode(turnstile2, b, { captchaToken: token })]);
  assert.deepEqual([ra.status, rb.status].sort(), [202, 429]);
  assert.equal(stub.callsFor(token), 1);
  assert.equal((await challenges(a)) + (await challenges(b)), 11, 'yalnız bir kalıcı etki');
});

test('sağlayıcı kapalıyken (local/ci varsayılanı) token sınırı aşmaz; sağlayıcıya istek gitmez', async () => {
  await roomInWindow();
  const email = `kapali.${run}@example.test`;
  await exhaust(disabled, email);
  const before = stub.calls.length;
  assertProblem(await requestCode(disabled, email, { captchaToken: 'ok-off' }), 429, 'captcha-required', 'auth-otp-email');
  assert.equal(stub.calls.length, before);
  assert.equal(await challenges(email), 5);
});
