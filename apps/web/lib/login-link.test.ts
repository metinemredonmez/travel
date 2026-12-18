// Giriş bağlantısı sayfası yardımcıları (D3-01; AUT-02).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINK_MESSAGES, linkOutcome, linkToken } from './login-link.ts';

const TOKEN = 'A'.repeat(20) + '_-' + 'z9'.repeat(10) + 'b';

test('token yalnız # parçasından ve tam biçimde okunur', () => {
  assert.equal(TOKEN.length, 43);
  assert.equal(linkToken(`#${TOKEN}`), TOKEN);
  assert.equal(linkToken(TOKEN), TOKEN);
  for (const bad of ['', '#', `#${TOKEN}x`, `#${TOKEN.slice(1)}`, `#${TOKEN.slice(0, 42)}=`, `#${TOKEN.slice(0, 42)}+`, `#${TOKEN}&a=1`, `# ${TOKEN}`, '#token=abc']) {
    assert.equal(linkToken(bad), null, bad);
  }
});

test('yanıt eşlemesi: yalnız 200 oturum; geçersiz, beta, hız sınırı ve bilinmeyen hata ayrı', () => {
  assert.equal(linkOutcome(200, undefined), 'signedIn');
  assert.equal(linkOutcome(400, 'otp-invalid'), 'invalid');
  assert.equal(linkOutcome(422, 'validation-failed'), 'invalid');
  assert.equal(linkOutcome(403, 'beta-invite-required'), 'betaRequired');
  assert.equal(linkOutcome(429, 'rate-limited'), 'rateLimited');
  assert.equal(linkOutcome(403, 'csrf-failed'), 'retry');
  assert.equal(linkOutcome(500, undefined), 'retry');
  assert.equal(linkOutcome(204, undefined), 'retry');
  for (const m of Object.values(LINK_MESSAGES)) assert.ok(m.length > 10 && !/token|undefined/i.test(m));
});
