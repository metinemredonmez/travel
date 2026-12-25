// Giriş formu: adım değişince eski hata kalmaz, hata doğru alana bağlanır, odak doğru yere gider; şifre ne zaman sorulur.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asksPassword, errorField, firstStep, focusTarget, inviteProblem, type LoginView, showStep } from './login-form.ts';

const wrongCode: LoginView = { step: 'code', error: { code: 'otp-invalid' } };

test('yanlış koddan sonra e-posta adımına dönünce hata kalmaz', () => {
  assert.equal(errorField(wrongCode), 'code');
  assert.deepEqual(showStep('email'), { step: 'email', error: null });
  assert.equal(focusTarget(showStep('email')), 'email');
});

test('hata yalnız adımda görünen alana bağlanır', () => {
  assert.equal(errorField({ step: 'email', error: { code: 'validation-failed', errors: [{ pointer: '/email', detail: 'x' }] } }), 'email');
  assert.equal(errorField({ step: 'code', error: { code: 'beta-invite-required' } }), 'beta');
  assert.equal(errorField({ step: 'code', error: { errors: [{ pointer: '/betaInviteCode', detail: 'x' }] } }), 'beta');
  assert.equal(errorField({ step: 'password', error: { code: 'login-invalid' } }), 'password');
  assert.equal(errorField({ step: 'newPassword', error: { errors: [{ pointer: '/newPassword', detail: 'x' }] } }), 'newPassword');
  // Kod alanı e-posta adımında yok; e-posta alanı da kod adımında yok.
  assert.equal(errorField({ step: 'email', error: { code: 'otp-invalid' } }), null);
  assert.equal(errorField({ step: 'code', error: { errors: [{ pointer: '/email', detail: 'x' }] } }), null);
});

test('hız sınırı ve bağlantı hatası hiçbir alanı hatalı göstermez, odağı oynatmaz', () => {
  for (const error of [{ code: 'rate-limited' }, { code: 'captcha-required' }, {}]) {
    for (const step of ['password', 'email', 'code'] as const) {
      assert.equal(errorField({ step, error }), null);
      assert.equal(focusTarget({ step, error }), null);
    }
  }
});

test('adım değişince odak adımın ilk öğesine gider', () => {
  assert.equal(focusTarget(showStep('password')), 'email');
  assert.equal(focusTarget(showStep('code')), 'code');
  assert.equal(focusTarget(showStep('newPassword')), 'newPassword');
  assert.equal(focusTarget(showStep('signedIn')), 'signed-in');
  assert.equal(focusTarget(showStep('loading')), null);
  assert.equal(focusTarget(wrongCode), 'code');
});

test('ilk görünüm: şifre açıksa klasik form, kapalıysa e-posta kodu; adres kayıt ya da şifre yenileme açabilir', () => {
  assert.deepEqual(firstStep(true, null), { step: 'password', intent: 'code' });
  assert.deepEqual(firstStep(false, null), { step: 'email', intent: 'code' });
  assert.deepEqual(firstStep(true, 'kayit'), { step: 'email', intent: 'signup' });
  assert.deepEqual(firstStep(true, 'sifre'), { step: 'email', intent: 'reset' });
  assert.deepEqual(firstStep(false, 'sifre'), { step: 'email', intent: 'code' }, 'şifre kapalıyken yenilenecek şifre yok');
  assert.deepEqual(firstStep(true, 'bilinmeyen'), { step: 'password', intent: 'code' });
});

test('koddan sonra şifre yalnız kayıtta (şifresi yoksa) ve şifre yenilemede sorulur', () => {
  assert.equal(asksPassword('reset', true, ['email_otp', 'password']), true);
  assert.equal(asksPassword('signup', true, ['email_otp']), true);
  assert.equal(asksPassword('signup', true, ['email_otp', 'password']), false, 'hesabı olan biri kayıt formunu kullandı');
  assert.equal(asksPassword('code', true, ['email_otp']), false);
  assert.equal(asksPassword('reset', false, ['email_otp']), false);
});

test('davet kodu yazıldıysa "gerekir" değil "geçerli değil" denir ve yine davet alanına bağlanır', () => {
  const required = { code: 'beta-invite-required' };
  assert.equal(inviteProblem(required, undefined).code, 'beta-invite-required');
  const wrong = inviteProblem(required, 'YANLIS');
  assert.equal(wrong.code, 'beta-invite-wrong');
  assert.equal(errorField({ step: 'code', error: wrong }), 'beta');
  assert.equal(inviteProblem({ code: 'otp-invalid' }, 'YANLIS').code, 'otp-invalid');
});
