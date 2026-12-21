// TOTP (AUT-01): RFC 4226 ve RFC 6238 test vektörleri, ±1 adım, kodun yeniden kullanılamaması, base32, `otpauth://`
// adresi ve sırrın şifreli saklanması (AES-256-GCM, sahibine bağlı). Dışarıya istek yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  base32Decode,
  base32Encode,
  deriveSealKey,
  generateTotpSecret,
  hotp,
  openSecret,
  otpauthUri,
  sealSecret,
  totpStep,
  verifyTotp,
} from '../../src/platform/totp.js';

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

test('HOTP: RFC 4226 Ek D test vektörleri (6 hane)', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  assert.deepEqual(expected.map((_, counter) => hotp(RFC_SECRET, counter)), expected);
  assert.throws(() => hotp(RFC_SECRET, -1), RangeError);
});

test('TOTP: RFC 6238 Ek B test vektörleri (SHA-1, 8 hane, 30 saniye)', () => {
  const vectors: Array<[number, string]> = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  for (const [seconds, code] of vectors) {
    assert.equal(hotp(RFC_SECRET, totpStep(seconds * 1000), 8), code, String(seconds));
    assert.equal(verifyTotp(RFC_SECRET, code, { nowMs: seconds * 1000, digits: 8 }), totpStep(seconds * 1000));
  }
});

test('pencere: bir adım geri ve ileri kabul, iki adım uzaktaki kod ret; biçimi bozuk kod ret', () => {
  const now = Date.parse('2026-12-21T09:30:10Z');
  const step = totpStep(now);
  for (const offset of [-1, 0, 1]) {
    assert.equal(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + offset), { nowMs: now }), step + offset, String(offset));
  }
  for (const offset of [-2, 2]) {
    assert.equal(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + offset), { nowMs: now }), null, String(offset));
  }
  for (const bad of ['', '12345', '1234567', 'abcdef', ' 12345']) {
    assert.equal(verifyTotp(RFC_SECRET, bad, { nowMs: now }), null, JSON.stringify(bad));
  }
  // Başka sırrın kodu.
  assert.equal(verifyTotp(generateTotpSecret(), hotp(RFC_SECRET, step), { nowMs: now }), null);
});

test('kod yeniden kullanılamaz: kabul edilen adım ve öncesi reddedilir, sonraki adım kabul edilir', () => {
  const now = Date.parse('2026-12-21T09:30:10Z');
  const step = totpStep(now);
  const code = hotp(RFC_SECRET, step);
  assert.equal(verifyTotp(RFC_SECRET, code, { nowMs: now, afterStep: step - 1 }), step);
  assert.equal(verifyTotp(RFC_SECRET, code, { nowMs: now, afterStep: step }), null, 'aynı kod ikinci kez');
  assert.equal(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step - 1), { nowMs: now, afterStep: step }), null, 'daha eski adım');
  assert.equal(verifyTotp(RFC_SECRET, hotp(RFC_SECRET, step + 1), { nowMs: now, afterStep: step }), step + 1);
  assert.equal(verifyTotp(RFC_SECRET, code, { nowMs: now, afterStep: null }), step);
});

test('base32: RFC 4648 örnekleri, dolgusuz kodlama; boşluklu ve küçük harfli girdi çözülür', () => {
  const samples: Array<[string, string]> = [
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ];
  for (const [plain, encoded] of samples) {
    assert.equal(base32Encode(Buffer.from(plain, 'ascii')), encoded);
    assert.equal(base32Decode(encoded).toString('ascii'), plain);
  }
  assert.equal(base32Decode('mzxw 6ytb-oi======').toString('ascii'), 'foobar');
  assert.throws(() => base32Decode('MZXW1'), RangeError);
  const secret = generateTotpSecret();
  assert.equal(secret.length, 20);
  assert.deepEqual(base32Decode(base32Encode(secret)), secret);
  assert.match(base32Encode(secret), /^[A-Z2-7]{32}$/);
});

test('otpauth adresi: düzenleyen ve hesap kodlanır; SHA1, 6 hane, 30 saniye', () => {
  const uri = new URL(otpauthUri({ issuer: 'panel.example.test', account: 'selin.ops', secret: RFC_SECRET }));
  assert.equal(uri.protocol, 'otpauth:');
  assert.equal(uri.host, 'totp');
  assert.equal(decodeURIComponent(uri.pathname), '/panel.example.test:selin.ops');
  assert.equal(uri.searchParams.get('secret'), base32Encode(RFC_SECRET));
  assert.equal(uri.searchParams.get('issuer'), 'panel.example.test');
  assert.equal(uri.searchParams.get('algorithm'), 'SHA1');
  assert.equal(uri.searchParams.get('digits'), '6');
  assert.equal(uri.searchParams.get('period'), '30');
});

test('sır şifreli saklanır: sahibine ve anahtara bağlı; bozulmuş ya da taşınmış veri açılmaz', () => {
  const master = 'test-only-admin-pepper-0123456789abcdefgh';
  const key = deriveSealKey(master, 'travel/admin-totp/v1');
  assert.equal(key.length, 32);
  assert.notDeepEqual(key, deriveSealKey(master, 'travel/baska-etiket/v1'), 'etiket değişince anahtar değişir');
  assert.throws(() => deriveSealKey('kisa', 'travel/admin-totp/v1'), RangeError);

  const secret = generateTotpSecret();
  const sealed = sealSecret(key, 'hesap-1', secret);
  assert.equal(sealed.length, 1 + 12 + 16 + 20);
  assert.equal(sealed.includes(secret), false, 'düz sır şifreli metinde geçmez');
  assert.notDeepEqual(sealSecret(key, 'hesap-1', secret), sealed, 'her şifrelemede yeni IV');
  assert.deepEqual(openSecret(key, 'hesap-1', sealed), secret);
  assert.equal(openSecret(key, 'hesap-2', sealed), null, 'başka hesaba taşınamaz');
  assert.equal(openSecret(deriveSealKey(master, 'travel/baska-etiket/v1'), 'hesap-1', sealed), null);
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] as number) ^ 1;
  assert.equal(openSecret(key, 'hesap-1', tampered), null);
  assert.equal(openSecret(key, 'hesap-1', Buffer.concat([Buffer.from([2]), sealed.subarray(1)])), null, 'bilinmeyen sürüm');
  assert.equal(openSecret(key, 'hesap-1', sealed.subarray(0, 20)), null);
});
