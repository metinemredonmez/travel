// Kimlik yardımcıları: e-posta normalizasyonu (PRS-01), CSRF token'ı (WEB-03), çerez ayrıştırma, kod üretimi.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeEmail } from '../../src/modules/identity/email.js';
import { betaCodeHmac, newOtpCode, newSessionToken, otpCodeHmac, SESSION_TOKEN } from '../../src/modules/identity/credentials.js';
import { betaCodeHmacV2, newBetaCode } from '../../src/platform/beta-code.js';
import { issueCsrfToken, verifyCsrfToken } from '../../src/platform/csrf.js';
import { parseCookies } from '../../src/platform/cookies.js';

test('e-posta: NFKC + küçük harf tek kural; farklı yazımlar aynı adrese iner', () => {
  assert.equal(normalizeEmail('Ali.Veli@Example.COM'), 'ali.veli@example.com');
  // Tam genişlikli karakterler NFKC ile ASCII'ye iner.
  assert.equal(normalizeEmail('ａｌｉ@example.com'), 'ali@example.com');
  for (const bad of ['ali', '@example.com', 'ali@', 'ali@@example.com', 'ali@example', 'a li@example.com', 'ali@exa_mple.com', 'ali@-x.com', 'ali..veli@example.com', 'çağrı@example.com', 'ali@example.c0m']) {
    assert.equal(normalizeEmail(bad), undefined, bad);
  }
  assert.equal(normalizeEmail(`${'a'.repeat(65)}@example.com`), undefined);
});

test('CSRF token: yalnız kendi oturumunda ve değişmemişse geçerli', () => {
  const key = 'k'.repeat(32);
  const t = issueCsrfToken(key, 'oturum-1');
  assert.ok(t.length >= 32 && t.length <= 256);
  assert.equal(verifyCsrfToken(key, 'oturum-1', t), true);
  assert.equal(verifyCsrfToken(key, 'oturum-2', t), false);
  assert.equal(verifyCsrfToken('z'.repeat(32), 'oturum-1', t), false);
  assert.equal(verifyCsrfToken(key, 'oturum-1', `${t}x`), false);
  assert.equal(verifyCsrfToken(key, 'oturum-1', t.split('.')[0]), false);
  assert.equal(verifyCsrfToken(key, 'oturum-1', undefined), false);
  assert.notEqual(issueCsrfToken(key, 'oturum-1'), t);
});

test('çerez ayrıştırma yinelenen adları korur (çağıran reddeder)', () => {
  const c = parseCookies('__Host-sid=a; other=1; __Host-sid=b');
  assert.deepEqual(c.get('__Host-sid'), ['a', 'b']);
  assert.deepEqual(c.get('other'), ['1']);
});

test('kodlar: OTP 6 hane, beta kodu spec deseninde, oturum token 256 bit; özetler amaca bağlı', () => {
  for (let i = 0; i < 50; i++) assert.match(newOtpCode(), /^[0-9]{6}$/);
  const { code: beta, prefix } = newBetaCode();
  assert.match(beta, /^BETA(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
  assert.equal(prefix, beta.slice(5, 9));
  assert.notDeepEqual(betaCodeHmacV2('k'.repeat(32), beta), betaCodeHmacV2('l'.repeat(32), beta));
  const { token, hash } = newSessionToken();
  assert.match(token, SESSION_TOKEN);
  assert.equal(hash.length, 32);
  const pepper = 'p'.repeat(32);
  // Aynı değer farklı amaç etiketinde farklı özet verir.
  assert.notDeepEqual(otpCodeHmac(pepper, 'id', '123456'), otpCodeHmac(pepper, 'id2', '123456'));
  assert.notDeepEqual(betaCodeHmac(pepper, 'id:123456'), otpCodeHmac(pepper, 'id', '123456'));
});
