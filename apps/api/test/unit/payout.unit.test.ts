// IBAN (LED-04 AC1, AC2): mod-97 kontrol basamağı, biçim ve maske; hassas işlem için yeniden doğrulama penceresi.
// Örnek IBAN, IBAN kayıt kuruluşunun Türkiye için yayımladığı biçim örneğidir (gerçek kişiye ait değil).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatIban, ibanChecksumOk, maskIban } from '../../src/modules/ledger/payouts.js';
import { REAUTH_WINDOW_MS, requireRecentAuth } from '../../src/platform/access.js';
import { ProblemException } from '../../src/platform/problem.js';

const SAMPLE = 'TR330006100519786457841326';

/** Verilen gövde için geçerli kontrol basamaklı TR IBAN. */
function withCheck(body: string): string {
  const digits = `${body}TR00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  const check = 98 - Number(BigInt(digits) % 97n);
  return `TR${String(check).padStart(2, '0')}${body}`;
}

test('mod-97: geçerli IBAN kabul; tek hane, yer değiştirme ve biçim hatası red', () => {
  assert.equal(ibanChecksumOk(SAMPLE), true);
  assert.equal(ibanChecksumOk(withCheck('0001000000000000ABCD12')), true);
  assert.equal(ibanChecksumOk(SAMPLE.replace('5197', '5198')), false, 'tek hane');
  assert.equal(ibanChecksumOk(SAMPLE.replace('8413', '4813')), false, 'yer değiştirme');
  for (const bad of ['', 'TR33', `${SAMPLE}0`, SAMPLE.toLowerCase(), `DE${SAMPLE.slice(2)}`, SAMPLE.replace('0006100', '0006110')]) {
    assert.equal(ibanChecksumOk(bad), false, bad);
  }
});

test('gösterim: 4lü gruplar; maskede yalnız ülke kodu ve son 4 hane', () => {
  assert.equal(formatIban(SAMPLE), 'TR33 0006 1005 1978 6457 8413 26');
  assert.equal(maskIban('1326'), 'TR** **** **** **** **** **13 26');
  assert.ok(!maskIban('1326').includes('33'), 'kontrol basamağı görünmez');
});

test('yeniden doğrulama (43-api §3): son 10 dakika; misafir ve kimliksiz 401', () => {
  const now = Date.parse('2027-05-01T10:00:00Z');
  const user = (ms: number) => ({ kind: 'user' as const, userId: 'u', sessionId: 's', authenticatedAt: new Date(now - ms) });
  assert.doesNotThrow(() => requireRecentAuth(user(REAUTH_WINDOW_MS), now));
  const code = (fn: () => void) => {
    try {
      fn();
      return 'ok';
    } catch (err) {
      return err instanceof ProblemException ? err.init.code : 'other';
    }
  };
  assert.equal(code(() => requireRecentAuth(user(REAUTH_WINDOW_MS + 1), now)), 'reauth-required');
  assert.equal(code(() => requireRecentAuth({ kind: 'guest', memberId: 'm', tripId: 't', sessionId: 's' }, now)), 'unauthenticated');
  assert.equal(code(() => requireRecentAuth({ kind: 'anonymous' }, now)), 'unauthenticated');
});
