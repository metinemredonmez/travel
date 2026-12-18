// Pazarlama çıkma sayfası yardımcıları (0058).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UNSUBSCRIBE_MESSAGES, unsubscribeOutcome, unsubscribeToken } from './marketing-unsubscribe.ts';

const TOKEN = 'C'.repeat(21) + '_-' + 'z9'.repeat(10);

test('çıkma token’ı yalnız # parçasından ve tam biçimde okunur', () => {
  assert.equal(TOKEN.length, 43);
  assert.equal(unsubscribeToken(`#${TOKEN}`), TOKEN);
  for (const bad of ['', '#', `#${TOKEN}x`, `#${TOKEN.slice(1)}`, `#${TOKEN.slice(0, 42)}=`, `#${TOKEN}&a=1`, `# ${TOKEN}`, '#cik=abc']) {
    assert.equal(unsubscribeToken(bad), null, bad);
  }
});

test('yanıt eşlemesi: yalnız 204 ret; geçersiz, hız sınırı ve bilinmeyen hata ayrı', () => {
  assert.equal(unsubscribeOutcome(204, undefined), 'done');
  assert.equal(unsubscribeOutcome(400, 'unsubscribe-invalid'), 'invalid');
  assert.equal(unsubscribeOutcome(429, 'rate-limited'), 'rateLimited');
  assert.equal(unsubscribeOutcome(403, 'csrf-failed'), 'retry');
  assert.equal(unsubscribeOutcome(200, undefined), 'retry');
  assert.equal(unsubscribeOutcome(500, undefined), 'retry');
  for (const m of Object.values(UNSUBSCRIBE_MESSAGES)) assert.ok(m.length > 10 && !/token|undefined/i.test(m));
});
