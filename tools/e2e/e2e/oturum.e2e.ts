// Oturum gerçek tarayıcıda (ACC-01, SES-01…03): çerez özellikleri, betikten okunamama, çıkışta sunucuda ölüm, şifreyle giriş.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { BASE, mail, person, signIn, step } from '../src/person.ts';

const NAME = '__Host-sid';

test('oturum çerezi __Host-, Secure, HttpOnly, SameSite; çıkışta sunucuda da ölür', async () => {
  const page = await person();
  await step('giriş', () => signIn(page, mail('oturum'), '/hesap'));
  const sid = (await page.cookies()).find((c) => c.name === NAME);
  assert.ok(sid, 'oturum çerezi yok');
  assert.deepEqual({ secure: sid.secure, httpOnly: sid.httpOnly, path: sid.path, domain: sid.domain }, { secure: true, httpOnly: true, path: '/', domain: new URL(BASE).hostname });
  assert.match(sid.sameSite ?? '', /^(Lax|Strict)$/);
  assert.ok(!(await page.eval<string>('document.cookie')).includes('sid'), 'oturum çerezi betikten okunuyor');
  assert.ok(!(await page.eval<string>('JSON.stringify([{ ...localStorage }, { ...sessionStorage }])')).includes(sid.value), 'oturum anahtarı tarayıcı deposunda');

  const me = (value: string): Promise<number> => fetch(`${BASE}/v1/me`, { headers: { cookie: `${NAME}=${value}` } }).then((r) => r.status);
  assert.equal(await me(sid.value), 200);
  await step('çıkış', async () => {
    const open = (): Promise<boolean> => page.eval(`document.querySelector('details.st-account').open`);
    await page.click('DisclosureTriangle', /@/);
    assert.equal(await open(), true, 'hesap menüsü açılmadı');
    await page.press('Escape');
    assert.equal(await open(), false, 'ESC menüyü kapatmadı');
    await page.click('DisclosureTriangle', /@/);
    await page.click('button', 'Çıkış yap');
    await page.until(() => page.exists({ role: 'link', name: 'Giriş yap' }), 'çıkış yapılmadı');
  });
  assert.equal((await page.cookies()).some((c) => c.name === NAME && c.value !== ''), false, 'çerez silinmedi');
  assert.equal(await me(sid.value), 401, 'eski oturum anahtarı çıkıştan sonra da geçiyor');
});

test('şifre belirleme, şifreyle giriş ve yanlış şifre', async () => {
  const page = await person();
  const email = mail('sifre'), secret = `Deneme-${randomBytes(9).toString('base64url')}`;
  await step('şifre belirle', async () => {
    await signIn(page, email, '/hesap/guvenlik');
    await page.fill(/şifre/i, secret);
    await page.click('button', 'Şifreyi kaydet');
    await page.until(() => page.exists({ role: 'button', name: 'Şifreyi değiştir' }), 'şifre kaydedilmedi');
  });
  const other = await person();
  await step('şifreyle giriş', async () => {
    await other.goto('/giris?next=%2Fhesap');
    if (await other.exists({ role: 'button', name: /^Şifreyle gir/ })) await other.click('button', /^Şifreyle gir/);
    await other.fill(/e-posta/i, email);
    await other.fill(/^Şifre/, `${secret}x`);
    await other.press('Enter');
    await other.see(/hatalı|yanlış|eşleşm|doğru değil/i);
    assert.equal((await other.cookies()).some((c) => c.name === NAME), false);
    await other.fill(/^Şifre/, secret);
    await other.press('Enter');
    await other.at('/hesap');
  });
});
