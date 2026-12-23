// Kodla giriş formu: adım değişince eski hata kalmaz, hata doğru alana bağlanır, odak doğru yere gider.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorField, focusTarget, type LoginView, showStep } from './login-form.ts';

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
  // Kod alanı e-posta adımında yok; e-posta alanı da kod adımında yok.
  assert.equal(errorField({ step: 'email', error: { code: 'otp-invalid' } }), null);
  assert.equal(errorField({ step: 'code', error: { errors: [{ pointer: '/email', detail: 'x' }] } }), null);
});

test('hız sınırı ve bağlantı hatası hiçbir alanı hatalı göstermez, odağı oynatmaz', () => {
  for (const error of [{ code: 'rate-limited' }, { code: 'captcha-required' }, {}]) {
    for (const step of ['email', 'code'] as const) {
      assert.equal(errorField({ step, error }), null);
      assert.equal(focusTarget({ step, error }), null);
    }
  }
});

test('adım değişince odak adımın ilk öğesine gider', () => {
  assert.equal(focusTarget(showStep('code')), 'code');
  assert.equal(focusTarget(showStep('signedIn')), 'signed-in');
  assert.equal(focusTarget(showStep('loading')), null);
  assert.equal(focusTarget(wrongCode), 'code');
});
