// Şifre politikası (PWD-01, PWD-03): uzunluk, bileşim kuralı yok, yaygın şifre ve kalıplar, bağlama özgü değerler,
// liste yüklenemezse kapalı kalma. Dışarıya istek yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADMIN_PASSWORD_POLICY,
  COMMON_PASSWORDS,
  COMMON_PASSWORDS_MIN,
  foldForComparison,
  passwordContext,
  PasswordPolicyChecker,
  passwordRejectionText,
} from '../../src/platform/password-policy.js';

const checker = new PasswordPolicyChecker();
const check = (password: string, context: readonly string[] = []) => checker.check(password, ADMIN_PASSWORD_POLICY, context);

test('politika sürümlü: yönetici en az 12, en çok 128 karakter (PWD-01; ikinci adım zorunlu olduğu için 8 üstü)', () => {
  assert.deepEqual(ADMIN_PASSWORD_POLICY, { version: 1, minLength: 12, maxLength: 128 });
  assert.equal(check('kisa-11-kar'), 'too_short');
  assert.equal(check('tam-12-karak'), null);
  // Karakter sayılır, bayt değil: 12 Türkçe harf yeterlidir.
  assert.equal(check('şçğüöışçğüöı'), null);
  assert.equal(check(`${'kürk mantolu madonna '.repeat(6)}xy`), null, '128 karakter');
  assert.equal(check(`${'kürk mantolu madonna '.repeat(6)}xyz`), 'too_long');
  // 256 bayt sınırı (özetleyicinin girdisi): 128 karakterin altında da olsa.
  assert.equal(check('🙂'.repeat(65)), 'too_long');
});

test('bileşim kuralı yok: yalnız küçük harfli uzun cümle, boşluk ve Unicode kabul edilir', () => {
  for (const ok of ['sabah yedide göl kenarında', 'mavi kapı yeşil pencere', 'uzun-bir-cumle-yeterlidir', 'Zx9!kQ2#vB7$mN4@']) {
    assert.equal(check(ok), null, ok);
  }
});

test('yaygın şifreler ve kalıplar reddedilir (PWD-03)', () => {
  const common = [
    // Listeden (büyük-küçük harf ve Türkçe harf farkı gözetmeden).
    'passwordpassword',
    'PasswordPassword',
    '1q2w3e4r5t6y',
    'galatasaray1905',
    'GALATASARAY1905',
    'correcthorsebatterystaple',
    // Tekrar.
    'aaaaaaaaaaaa',
    'abcabcabcabc',
    '121212121212',
    // Klavye ve sıra yürüyüşü.
    '123456789012',
    '987654321098',
    'qwertyuiop123',
    'asdfghjklqwerty',
    'abcdefghijklmnop',
    // Yaygın kelime + rakam ya da simge.
    'Password2026!',
    'P@ssw0rd12345',
    'Sifre123456.',
    'Şifre123456!',
    'admin@1234567',
    'Aralik2026!!!',
    'İstanbul123456',
    'adminpassword1',
    'Welcome_2026_Admin',
  ];
  for (const bad of common) assert.equal(check(bad), 'common', bad);
});

test('bağlama özgü değerler: kullanıcı adı, e-posta, görünen ad, ürün ve alan adı şifrede geçemez', () => {
  const context = passwordContext({
    username: 'selin.ops',
    email: 'selin.yilmaz+ops@example.test',
    displayName: 'Selin Yılmaz',
    origin: 'https://panel.gezirota.example',
  });
  assert.ok(context.includes('selin') && context.includes('yilmaz') && context.includes('gezirota') && context.includes('travel'));
  assert.ok(!context.includes('panel') && !context.includes('ops'), 'genel ve kısa parçalar alınmaz');
  for (const bad of ['selin-icin-uzun-sifre', 'benim YILMAZ kalem', 's3l1n-uzun-bir-cumle', 'gezirota için sifrem', 'TRAVEL-yonetim-2026x', 'weekend radar kapisi']) {
    assert.equal(check(bad, context), 'context', bad);
  }
  assert.equal(check('sabah yedide göl kenarında', context), null);
  // Bağlam verilmezse yalnız genel kurallar.
  assert.equal(check('selin-icin-uzun-sifre'), null);
  assert.deepEqual(passwordContext({}).sort(), ['travel', 'weekend radar', 'weekend-radar', 'weekendradar']);
  assert.ok(passwordContext({ origin: 'bozuk adres' }).includes('travel'));
});

test('liste yüklenemezse kapalı kalır: her şifre reddedilir, sessizce geçilmez (PWD-03)', () => {
  for (const list of [null, [], COMMON_PASSWORDS.slice(0, COMMON_PASSWORDS_MIN - 1)]) {
    const broken = new PasswordPolicyChecker(list);
    assert.equal(broken.check('sabah yedide göl kenarında', ADMIN_PASSWORD_POLICY), 'blocklist_unavailable');
    // Uzunluk hatası yine kendi nedeniyle döner.
    assert.equal(broken.check('kisa', ADMIN_PASSWORD_POLICY), 'too_short');
  }
});

test('gömülü liste: yeterli büyüklükte, tekrarsız, karşılaştırma biçiminde ve en az 8 karakter', () => {
  assert.ok(COMMON_PASSWORDS.length >= COMMON_PASSWORDS_MIN, String(COMMON_PASSWORDS.length));
  assert.equal(new Set(COMMON_PASSWORDS).size, COMMON_PASSWORDS.length, 'tekrar var');
  for (const entry of COMMON_PASSWORDS) {
    assert.equal(foldForComparison(entry), entry, entry);
    assert.ok(entry.length >= 8, entry);
  }
});

test('ret açıklaması şifreyi içermez; her neden için metin var', () => {
  for (const reason of ['too_short', 'too_long', 'common', 'context', 'blocklist_unavailable'] as const) {
    const text = passwordRejectionText(reason, ADMIN_PASSWORD_POLICY);
    assert.ok(text.length > 10, reason);
  }
  assert.match(passwordRejectionText('too_short', ADMIN_PASSWORD_POLICY), /12/);
});
