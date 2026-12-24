// Telefonla giriş (ADM-15, ADM-16; 0066, 0067): numara biçimi ve maskeleme, yapılandırma, SMS metni ve dosya taşıyıcısı,
// kapalıyken hiçbir iş yapılmaması. Veritabanı ve ağ yok; dosya taşıyıcısı geçici bir dizine yazar.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdminPhoneLogin } from '../../src/modules/backoffice/admin-phone.js';
import { LoginProviders } from '../../src/modules/backoffice/login-providers.js';
import { createSmsTransport } from '../../src/modules/notifications/sms-providers.js';
import { DisabledSmsTransport, FileSmsTransport, renderSms, SMS_TEST_TEXT } from '../../src/modules/notifications/sms-transport.js';
import { loadAdminConfig } from '../../src/platform/config.js';
import { maskPhone, normalizePhone, parsePhoneCountries, phoneCountryAllowed, smsSecretAad } from '../../src/platform/phone.js';
import { ProblemException } from '../../src/platform/problem.js';

const secret = (): string => randomBytes(32).toString('base64url');

function env(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const base: Record<string, string | undefined> = {
    APP_PROFILE: 'ci',
    DATABASE_URL_ADMIN: 'postgres://app_admin@127.0.0.1:5432/travel_test',
    VALKEY_URL: 'redis://127.0.0.1:6379/1',
    ADMIN_RATE_LIMIT_KEY: secret(),
    ADMIN_CSRF_KEY: secret(),
    ADMIN_PEPPER: secret(),
    ADMIN_PUBLIC_ORIGIN: 'http://127.0.0.1:3100',
    ...over,
  };
  return Object.fromEntries(Object.entries(base).filter(([, v]) => v !== undefined));
}

const PROD = {
  APP_PROFILE: 'prod',
  DATABASE_URL_ADMIN: 'postgres://app_admin@db.internal:5432/travel?sslmode=verify-full',
  VALKEY_URL: 'rediss://valkey.internal:6380',
  ADMIN_PUBLIC_ORIGIN: 'https://admin.example.com',
  MEDIA_STORE_DIR: '/var/lib/ornek/media',
};


/** Dosyayı bir kez açar; izin ve içerik aynı tutamaçtan okunur (ayrı stat + readFile yarışı yok; js/file-system-race). */
async function readOwned(file: string): Promise<{ text: string; mode: number }> {
  const handle = await open(file, 'r');
  try {
    return { mode: (await handle.stat()).mode & 0o777, text: await handle.readFile('utf8') };
  } finally {
    await handle.close();
  }
}
test('numara biçimi: E.164 tek biçim; boşluk, tire, nokta, parantez ve tam genişlikli rakam indirilir; başka dönüşüm yok', () => {
  assert.equal(normalizePhone('+905550000000'), '+905550000000');
  assert.equal(normalizePhone('+90 555 000 00 00'), '+905550000000');
  assert.equal(normalizePhone('+90 (555) 000-00.00'), '+905550000000');
  assert.equal(normalizePhone('＋９０５５５０００００００'), '+905550000000');
  assert.equal(normalizePhone(' +44 7700 900123 '), '+447700900123');
  // Ülke kodu tahmin edilmez; sıfırla başlayan ülke kodu, harf, çok kısa ya da çok uzun numara reddedilir.
  for (const bad of ['05550000000', '905550000000', '+05550000000', '+90555abc0000', '+9055', '+9055500000000000', '', '+90 555 000 00 00 ext 1', 'x'.repeat(100)]) {
    assert.equal(normalizePhone(bad), undefined, bad);
  }
});

test('ülke kodu listesi: varsayılan 90; virgülle, + işaretiyle ya da boşlukla yazılabilir; geçersiz liste süreci durdurur', () => {
  assert.deepEqual(parsePhoneCountries(undefined), ['90']);
  assert.deepEqual(parsePhoneCountries(''), ['90']);
  assert.deepEqual(parsePhoneCountries('90, +44,1'), ['90', '44', '1']);
  for (const bad of ['0', '90,90', 'tr', '1234', '90,,44', Array.from({ length: 21 }, (_, i) => String(i + 1)).join(',')]) {
    assert.throws(() => parsePhoneCountries(bad), /ADMIN_PHONE_COUNTRIES/, bad);
  }
  assert.equal(phoneCountryAllowed('+905550000000', ['90']), true);
  assert.equal(phoneCountryAllowed('+447700900123', ['90']), false);
  assert.equal(phoneCountryAllowed('+447700900123', ['90', '44']), true);
});

test('maskeleme: yalnız ülke kodu ve son iki hane görünür (LOG-02)', () => {
  assert.equal(maskPhone('+905551234500'), '+90 5** *** ** 00');
  assert.equal(maskPhone('+447700900123'), '+44 ******** 23');
  assert.equal(maskPhone('biçimsiz'), '***');
  const masked = maskPhone('+905551234567');
  for (const digits of ['555', '1234', '4567']) assert.ok(!masked.includes(digits), masked);
});

test('yapılandırma: telefonla giriş her profilde varsayılan açık (ADM-16; sağlayıcı panelden), false acil kapatma; değer yalnız true/false; ülke listesi doğrulanır', () => {
  assert.deepEqual(loadAdminConfig(env()).phone, { enabled: true, countries: ['90'] });
  assert.deepEqual(loadAdminConfig(env({ APP_PROFILE: 'local' })).phone, { enabled: true, countries: ['90'] });
  assert.equal(loadAdminConfig(env({ ADMIN_PHONE_LOGIN: 'false' })).phone.enabled, false);
  assert.equal(loadAdminConfig(env(PROD)).phone.enabled, true);
  assert.equal(loadAdminConfig(env({ ...PROD, ADMIN_PHONE_LOGIN: 'false' })).phone.enabled, false);
  // Dosya taşıyıcısı yalnız local/ci'de telefon girişini panel ayarı olmadan açar.
  assert.equal(loadAdminConfig(env({ SMS_TRANSPORT: 'file' })).smsFileTransport, true);
  assert.equal(loadAdminConfig(env()).smsFileTransport, false);
  assert.equal(loadAdminConfig(env({ ...PROD, SMS_TRANSPORT: 'file' })).smsFileTransport, false);
  assert.equal(loadAdminConfig(env({ ...PROD, ADMIN_PHONE_LOGIN: 'true' })).phone.enabled, true);
  assert.deepEqual(loadAdminConfig(env({ ADMIN_PHONE_COUNTRIES: '90,44' })).phone.countries, ['90', '44']);
  for (const bad of ['yes', '1', 'TRUE', 'on']) assert.throws(() => loadAdminConfig(env({ ADMIN_PHONE_LOGIN: bad })), /ADMIN_PHONE_LOGIN/, bad);
  assert.throws(() => loadAdminConfig(env({ ADMIN_PHONE_COUNTRIES: 'tr' })), /ADMIN_PHONE_COUNTRIES/);
});

test('SMS metni: iki şablon, ASCII ve tek parça (Netgsm OTP); kod ve süre biçim denetiminden geçer; başka değer metne dönüşmez', () => {
  const text = renderSms('admin_login_code', '1', { validMinutes: 5 }, { code: '042913' });
  assert.equal(text, 'birezerve giris kodun: 042913. 5 dakika gecerli. Kimseyle paylasma.');
  // Deneme SMS'i: sabit metin, gizli yük yok, giriş kodu içermez.
  assert.equal(renderSms('admin_provider_test', '1', {}, {}), SMS_TEST_TEXT);
  for (const t of [text, SMS_TEST_TEXT]) {
    assert.match(t, /^[\x20-\x7e]+$/, 'yalnız ASCII');
    assert.ok(t.length <= 155, 'Netgsm OTP tek parça sınırı');
  }
  assert.throws(() => renderSms('admin_provider_test', '2', {}, {}), /template_unknown/);
  assert.throws(() => renderSms('login_code', '1', { validMinutes: 5 }, { code: '042913' }), /template_unknown/);
  assert.throws(() => renderSms('admin_login_code', '2', { validMinutes: 5 }, { code: '042913' }), /template_unknown/);
  for (const sealed of [{}, { code: '42913' }, { code: '0429130' }, { code: 'abcdef' }, { code: 42913 }]) {
    assert.throws(() => renderSms('admin_login_code', '1', { validMinutes: 5 }, sealed), /template_data_invalid/);
  }
  for (const payload of [{}, { validMinutes: 0 }, { validMinutes: 11 }, { validMinutes: '5' }, { validMinutes: 2.5 }]) {
    assert.throws(() => renderSms('admin_login_code', '1', payload, { code: '042913' }), /template_data_invalid/);
  }
  // Şifreli yükün bağlamı satıra ve şablona bağlı (e-postanınkinden ayrı).
  assert.equal(smsSecretAad('id-1', 'admin_login_code'), 'notifications.sms_outbox|id-1|admin_login_code');
});

test('SMS taşıyıcısı: none hiçbir şey göndermez (provider_missing, kalıcı); dosya taşıyıcısı numara ve metni yalnız sahibinin okuyacağı tek dosyaya yazar, ikinci kez yazmaz', async () => {
  const never = new Proxy({}, { get: (_t, name) => () => assert.fail(`beklenmeyen çağrı: ${String(name)}`) });
  assert.equal(await createSmsTransport({ sms: { transport: 'none' }, integrationKeys: null }, never as never).ready(), false);
  await assert.rejects(new DisabledSmsTransport().send(), (err: unknown) => (err as { code?: string; permanent?: boolean }).code === 'provider_missing' && (err as { permanent?: boolean }).permanent === true);
  const dir = await mkdtemp(join(tmpdir(), 'travel-sms-unit-'));
  try {
    const transport = createSmsTransport({ sms: { transport: 'file', dir }, integrationKeys: null }, never as never);
    assert.equal(await transport.ready(), true);
    assert.ok(transport instanceof FileSmsTransport);
    const id = randomUUID();
    const first = await transport.send({ id, to: '+905550000000', text: 'birezerve giris kodun: 000000. 5 dakika gecerli. Kimseyle paylasma.' });
    assert.deepEqual(first, { providerMessageId: `file:${id}`, duplicate: false });
    const file = join(dir, `${id}.txt`);
    const expected = { text: '+905550000000\nbirezerve giris kodun: 000000. 5 dakika gecerli. Kimseyle paylasma.\n', mode: 0o600 };
    assert.deepEqual(await readOwned(file), expected);
    assert.equal((await transport.send({ id, to: '+905550000000', text: 'başka' })).duplicate, true);
    assert.deepEqual(await readOwned(file), expected, 'ikinci gönderim dosyayı değiştirmez');
    await assert.rejects(transport.send({ id: '../dışarı', to: '+905550000000', text: 'x' }), (err: unknown) => (err as { code?: string }).code === 'invalid_message_id');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('kapalıyken: kod isteği ve doğrulama 403 phone-disabled; sayaç, veritabanı ve SMS işine hiç girmez', async () => {
  const touched: string[] = [];
  const trap = new Proxy({}, { get: (_t, prop) => { touched.push(String(prop)); throw new Error(`dokunulmamalı: ${String(prop)}`); } });
  const config = loadAdminConfig(env({ ADMIN_PHONE_LOGIN: 'false' }));
  const providers = (c: typeof config) => new LoginProviders(trap as never, c, trap as never, trap as never, trap as never);
  const service = new AdminPhoneLogin(trap as never, config, trap as never, trap as never, trap as never, providers(config));
  assert.equal(await service.available(), false);
  for (const call of [() => service.start({ phone: '+905550000000' }, {} as never, {} as never), () => service.verify({ challenge: 'x'.repeat(43), code: '000000' }, {} as never, {} as never)]) {
    await assert.rejects(call(), (err: unknown) => {
      assert.ok(err instanceof ProblemException);
      assert.deepEqual([err.init.status, err.init.code], [403, 'phone-disabled']);
      return true;
    });
  }
  assert.deepEqual(touched, []);
  // Açık ama e-posta anahtarı yok: kod şifrelenemez, 503 (fail-closed); düğme de görünmez.
  const noKeysConfig = loadAdminConfig(env());
  const noKeys = new AdminPhoneLogin(trap as never, noKeysConfig, trap as never, trap as never, trap as never, providers(noKeysConfig));
  assert.equal(await noKeys.available(), false);
  await assert.rejects(noKeys.start({ phone: '+905550000000' }, {} as never, {} as never), (err: unknown) => err instanceof ProblemException && err.init.status === 503);
  assert.deepEqual(touched, []);
});
