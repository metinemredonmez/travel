// Bekleme listesi onay sayfası yardımcıları (0056, D4-04).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIRM_MESSAGES, confirmOutcome, confirmToken } from './waitlist-confirm.ts';

const TOKEN = 'B'.repeat(21) + '-_' + 'k3'.repeat(10);

test('onay token’ı yalnız # parçasından ve tam biçimde okunur', () => {
  assert.equal(TOKEN.length, 43);
  assert.equal(confirmToken(`#${TOKEN}`), TOKEN);
  for (const bad of ['', '#', `#${TOKEN}x`, `#${TOKEN.slice(1)}`, `#${TOKEN.slice(0, 42)}=`, `#${TOKEN}&a=1`, `# ${TOKEN}`, '#onay=abc']) {
    assert.equal(confirmToken(bad), null, bad);
  }
});

test('yanıt eşlemesi: yalnız 204 onay; geçersiz, hız sınırı ve bilinmeyen hata ayrı', () => {
  assert.equal(confirmOutcome(204, undefined), 'confirmed');
  assert.equal(confirmOutcome(400, 'confirmation-invalid'), 'invalid');
  assert.equal(confirmOutcome(422, 'validation-failed'), 'invalid');
  assert.equal(confirmOutcome(429, 'rate-limited'), 'rateLimited');
  assert.equal(confirmOutcome(403, 'csrf-failed'), 'retry');
  assert.equal(confirmOutcome(200, undefined), 'retry');
  assert.equal(confirmOutcome(500, undefined), 'retry');
  for (const m of Object.values(CONFIRM_MESSAGES)) assert.ok(m.length > 10 && !/token|undefined/i.test(m));
});
