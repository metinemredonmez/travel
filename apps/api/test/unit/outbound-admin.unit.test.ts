// Dış bağlantı yönetiminin saf kuralları (ADM-05): partner kodu ve 0075 fonksiyon hatalarının problem kodu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertTarget, outboundFailure } from '../../src/modules/backoffice/outbound/outbound-command.js';
import { partnerCode } from '../../src/modules/backoffice/outbound/partners.controller.js';
import { ProblemException } from '../../src/platform/problem.js';

test('partner kodu addan türer: Türkçe harf, boşluk ve uzunluk', () => {
  assert.equal(partnerCode('Viator'), 'viator');
  assert.equal(partnerCode('GetYourGuide TR'), 'getyourguide_tr');
  assert.equal(partnerCode('  Çılgın Işık & Şti. '), 'cilgin_isik_sti');
  assert.equal(partnerCode('a'.repeat(29) + ' bcd'), 'a'.repeat(29));
  // Harf ve rakamı olmayan ad veritabanı kısıtına takılır (`/name`).
  assert.equal(partnerCode('??'), '');
});

test('fonksiyon hataları: durum, dört göz, yeniden doğrulama ve alan hatası', () => {
  const at = (code: string, message: string, constraint?: string) => {
    const f = outboundFailure({ code, message, constraint }, '/allowedDomains');
    return f.kind === 'problem' ? [f.init.status, f.init.code, f.init.errors?.[0]?.pointer ?? null, f.denied] : [f.kind];
  };
  assert.deepEqual(at('42501', 'four-eyes-violation'), [403, 'four-eyes-violation', null, true]);
  assert.deepEqual(at('42501', 'not-admin'), [403, 'forbidden', null, true]);
  assert.deepEqual(at('42501', 'reauth-required'), [401, 'reauth-required', null, false]);
  assert.deepEqual(at('55000', 'version-conflict'), ['version']);
  assert.deepEqual(at('55000', 'invalid-state:link_channel'), [409, 'invalid-state', null, false]);
  assert.deepEqual(at('22023', 'precondition:link_domain'), [422, 'validation-failed', '/url', false]);
  assert.deepEqual(at('23505', '', 'domain_request_pending_uq'), [409, 'invalid-state', null, false]);
  assert.deepEqual(at('23514', '', 'domain_request_suffix_ck'), [422, 'validation-failed', '/allowedDomains', false]);
  assert.deepEqual(at('23505', '', 'affiliate_partner_code_uq'), [422, 'validation-failed', '/name', false]);
  assert.deepEqual(at('23514', '', 'baska_ck'), ['unknown']);
});

test('kaydedilen hedef yönlendirmenin ayrıştırıcısıyla denetlenir', () => {
  assert.doesNotThrow(() => assertTarget('https://www.ornek.test/tur', 'ornek.test'));
  assert.throws(() => assertTarget('https://ornek.test.kotu.test/', 'ornek.test'), ProblemException);
  assert.throws(() => assertTarget('https://123.45/', 'ornek.test'), ProblemException);
});
