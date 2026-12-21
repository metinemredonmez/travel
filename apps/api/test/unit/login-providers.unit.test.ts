// Giriş sağlayıcısı alan kuralları (ADM-16 Faz A; 0067): bilinmeyen alan, biçim, boş değer, SMS sağlayıcı değişimi,
// zorunlu alanlar, ipucu. Hata gövdesi değeri hiçbir zaman taşımaz (KEY-01). Veritabanı ve ağ yok.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import {
  applePrivateKey,
  checkSecret,
  cleanSettings,
  knownSecrets,
  loginProviderAad,
  missingFields,
  secretHint,
  shapeOf,
} from '../../src/platform/login-providers.js';

const p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

test('ayarlar: biçim kuralları, boş dize alanı siler, bilinmeyen alan unknown_field; hata değeri içermez', () => {
  const ok = cleanSettings('google', { clientId: ' 123456789012-abcdefghijk.apps.googleusercontent.com ', hostedDomain: '' });
  assert.deepEqual(ok, { settings: { clientId: '123456789012-abcdefghijk.apps.googleusercontent.com' }, errors: [] });
  const bad = cleanSettings('google', { clientId: 'gizli-deger-123', hostedDomain: 'Ornek.COM', redirectUri: 'https://x' });
  assert.deepEqual(
    bad.errors.map((e) => [e.pointer, e.code]),
    [
      ['/settings/clientId', 'pattern'],
      ['/settings/hostedDomain', 'pattern'],
      ['/settings/redirectUri', 'unknown_field'],
    ],
  );
  assert.ok(!JSON.stringify(bad.errors).includes('gizli-deger-123'));
  assert.deepEqual(cleanSettings('apple', { servicesId: 'com.ornek.panel', teamId: 'ABCDE12345', keyId: 'abcde12345' }).errors.map((e) => e.pointer), ['/settings/keyId']);
  // SMS: başlık 3–11 ASCII; Netgsm abone numarası rakam; İleti Merkezi'nde Netgsm alanı doluysa unknown_field, boşsa düşer.
  assert.deepEqual(cleanSettings('sms', { provider: 'netgsm', sender: 'BIREZERVE', username: '8500000000' }).errors, []);
  assert.deepEqual(cleanSettings('sms', { provider: 'netgsm', sender: 'BİREZERVE', username: '850-000' }).errors.map((e) => e.pointer), ['/settings/sender', '/settings/username']);
  assert.deepEqual(cleanSettings('sms', { provider: 'iletimerkezi', sender: 'APITEST', username: '' }), { settings: { provider: 'iletimerkezi', sender: 'APITEST' }, errors: [] });
  assert.deepEqual(cleanSettings('sms', { provider: 'iletimerkezi', sender: 'APITEST', username: '8500000000' }).errors.map((e) => [e.pointer, e.code]), [['/settings/username', 'unknown_field']]);
  assert.deepEqual(cleanSettings('sms', { provider: 'twilio', sender: 'APITEST' }).errors.map((e) => e.pointer), ['/settings/provider']);
  assert.equal(cleanSettings('sms', { sender: 'AB' }).errors[0]?.pointer, '/settings/sender');
  assert.equal(cleanSettings('sms', { sender: 'BIREZERVE123' }).errors[0]?.pointer, '/settings/sender');
});

test('sırlar: null siler, boş dize 422, bilinmeyen ya da bu sağlayıcıda kullanılmayan alan unknown_field, biçim kuralı', () => {
  assert.equal(checkSecret('google', {}, 'clientSecret', 'GOCSPX-abcdef123456'), null);
  assert.equal(checkSecret('google', {}, 'clientSecret', null), null);
  assert.equal(checkSecret('google', {}, 'clientSecret', '')?.code, 'min_length');
  assert.equal(checkSecret('google', {}, 'clientSecret', 'iki kelime boşluklu')?.code, 'pattern');
  assert.equal(checkSecret('google', {}, 'apiKey', 'x')?.code, 'unknown_field');
  const netgsm = { provider: 'netgsm' };
  assert.equal(checkSecret('sms', netgsm, 'password', 'api-kullanici-sifresi'), null);
  assert.equal(checkSecret('sms', netgsm, 'apiKey', 'a1b2c3d4e5f6')?.code, 'unknown_field');
  // Öteki sağlayıcının sırrını silmek (null) her zaman olur.
  assert.equal(checkSecret('sms', netgsm, 'apiKey', null), null);
  assert.equal(checkSecret('sms', { provider: 'iletimerkezi' }, 'apiHash', 'nothex!!')?.code, 'pattern');
  // Sağlayıcı seçilmeden SMS sırrı yazılamaz.
  assert.equal(checkSecret('sms', {}, 'password', 'api-kullanici-sifresi')?.code, 'unknown_field');
  assert.deepEqual([...knownSecrets('sms')].sort(), ['apiHash', 'apiKey', 'password']);
  assert.deepEqual(shapeOf('sms', { provider: 'iletimerkezi' }).secrets, ['apiKey', 'apiHash']);
});

test('Apple anahtarı: yalnız PEM PKCS#8 EC P-256; ipucu açık anahtar özetinden (özel anahtar parçası gösterilmez)', () => {
  assert.ok(applePrivateKey(p256));
  for (const bad of [p384, rsa, 'MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg', `${p256}\n${p256}`]) assert.equal(applePrivateKey(bad), null);
  assert.equal(checkSecret('apple', {}, 'privateKey', rsa)?.code, 'pattern');
  const hint = secretHint('apple', 'privateKey', p256);
  assert.match(hint ?? '', /^[0-9a-f]{4}$/);
  assert.ok(!p256.replace(/\s/g, '').includes(hint ?? 'yok'), 'ipucu PEM metninden alınmaz');
});

test('ipucu: 12 karakter ve üstü sırda son 4 karakter, daha kısasında yok', () => {
  assert.equal(secretHint('google', 'clientSecret', 'GOCSPX-abcdef123456'), '3456');
  assert.equal(secretHint('sms', 'password', 'kisa-sifre1'), null);
  assert.equal(secretHint('sms', 'password', 'uzun-bir-sifre-42'), 'e-42');
});

test('zorunlu alanlar: ayar ve kayıtlı sır; SMS sağlayıcıya göre', () => {
  assert.deepEqual(missingFields('google', {}, new Set()).map((e) => e.pointer), ['/settings/clientId', '/secrets/clientSecret']);
  assert.deepEqual(missingFields('apple', { servicesId: 'com.ornek.panel', teamId: 'ABCDE12345' }, new Set(['privateKey'])).map((e) => e.pointer), ['/settings/keyId']);
  assert.deepEqual(missingFields('sms', {}, new Set()).map((e) => e.pointer), ['/settings/provider', '/settings/sender']);
  assert.deepEqual(missingFields('sms', { provider: 'netgsm', sender: 'BIREZERVE' }, new Set(['apiKey'])).map((e) => e.pointer), ['/settings/username', '/secrets/password']);
  assert.deepEqual(missingFields('sms', { provider: 'iletimerkezi', sender: 'APITEST' }, new Set(['apiKey', 'apiHash'])), []);
  assert.ok(missingFields('google', {}, new Set()).every((e) => e.code === 'required'));
  assert.equal(loginProviderAad('sms', 3), 'platform.login_provider|sms|3');
});
