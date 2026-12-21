// Kayıt ve şifre yenileme formları (ADM-14): sunucu alan hataları panelin kendi metnine çevrilir (sunucunun `detail`'i
// değil), her alanın ilk hatası kalır, biçimsiz öğe atlanır; bağlantı token'ı yalnız 43 karakter base64url ise kabul
// edilir. Metinlerin TR ve EN'de bulunması tip denetimiyle korunur (Messages arayüzü); burada anahtar seçimi sınanır.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldErrorText, fieldErrorsFromList, isLinkToken } from './auth-errors.ts';
import type { Messages } from './i18n';

/** Her metin anahtarı kendi adını döndürür: hangi metnin seçildiği görünür. */
const m = { login: new Proxy({}, { get: (_t, key) => String(key) }) } as unknown as Messages;

test('alan hataları alana ve koda göre doğru metne çevrilir', () => {
  const cases: [string, string, string][] = [
    ['/password', 'too-short', 'passwordShort'],
    ['/password', 'min_length', 'passwordShort'],
    ['/password', 'too-long', 'passwordLong'],
    ['/password', 'common', 'passwordCommon'],
    ['/password', 'context', 'passwordContext'],
    ['/email', 'email-domain', 'emailDomain'],
    ['/email', 'format', 'emailInvalid'],
    ['/username', 'format', 'usernameFormat'],
    ['/name', 'format', 'nameFormat'],
    ['/identifier', 'format', 'identifierMissing'],
    ['/username', 'required', 'fieldRequired'],
    ['/password', 'bilinmeyen', 'fieldInvalid'],
    ['/bilinmeyen', 'format', 'fieldInvalid'],
  ];
  for (const [pointer, code, key] of cases) assert.equal(fieldErrorText(pointer, code, m), key, `${pointer} ${code}`);
});

test('errors[]: her alanın ilk hatası kalır, biçimsiz öğe atlanır, sunucu metni kullanılmaz', () => {
  const out = fieldErrorsFromList(
    [
      { pointer: '/password', code: 'common', detail: '<script>sunucu metni</script>' },
      { pointer: '/password', code: 'too-short' },
      { pointer: '/email', code: 'email-domain' },
      null,
      'x',
      { pointer: 3, code: 'format' },
      { pointer: '/name' },
    ],
    m,
  );
  assert.deepEqual(out, { '/password': 'passwordCommon', '/email': 'emailDomain' });
  assert.equal(fieldErrorsFromList(undefined, m), null);
  assert.equal(fieldErrorsFromList({ pointer: '/password', code: 'common' }, m), null);
  assert.equal(fieldErrorsFromList([{ code: 'format' }], m), null);
});

test('bağlantı token biçimi: tam 43 karakter base64url', () => {
  assert.ok(isLinkToken(`${'A'.repeat(41)}-_`));
  assert.ok(!isLinkToken('A'.repeat(42)));
  assert.ok(!isLinkToken('A'.repeat(44)));
  assert.ok(!isLinkToken(`${'A'.repeat(42)}=`));
  assert.ok(!isLinkToken(`${'A'.repeat(40)}%2F`));
  assert.ok(!isLinkToken(`${'A'.repeat(42)}/`));
  assert.ok(!isLinkToken(''));
});
