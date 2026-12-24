// Sağlayıcı ekranının saf kuralları (ADM-18): 0077 fonksiyon hatalarının problem kodu ve sağlayıcı kodu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { providerFailure, providerParam } from '../../src/modules/backoffice/outbound/provider-command.js';
import { ProblemException } from '../../src/platform/problem.js';

test('fonksiyon hataları: durum, alan, dış bağlantı kuralı ve tanınmayan hata', () => {
  const at = (code: string, message: string, constraint?: string) => {
    const f = providerFailure({ code, message, constraint });
    return f.kind === 'problem' ? [f.init.status, f.init.code, f.init.errors?.[0]?.pointer ?? null, f.denied] : [f.kind];
  };
  for (const s of ['provider_disabled', 'provider_busy', 'provider_sandbox', 'provider_result_expired', 'product_linked']) assert.deepEqual(at('55000', `invalid-state:${s}`), [409, 'invalid-state', null, false]);
  for (const [key, pointer] of [['provider_key', '/apiKey'], ['provider_partner', '/partnerId'], ['provider_rights', '/rightsReviewed'], ['provider_place', '/placeId'], ['provider_destination', '/destination'], ['provider_product', '/productId'], ['provider_item', '/code'], ['link_experience', '/experienceId']] as const) {
    assert.deepEqual(at('22023', `precondition:${key}`), [422, 'validation-failed', pointer, false]);
  }
  // Bağlarken alan adı eksikse istekte düzeltilecek bir alan yoktur; ne yapılacağını söyleyen durum hatası.
  assert.deepEqual(at('22023', 'precondition:link_domain'), [409, 'invalid-state', null, false]);
  assert.deepEqual(at('22023', 'precondition:link_domain_partner'), [409, 'invalid-state', null, false]);
  assert.deepEqual(at('42501', 'not-admin'), [403, 'forbidden', null, true]);
  assert.deepEqual(at('42501', 'reauth-required'), [401, 'reauth-required', null, false]);
  assert.deepEqual(at('55000', 'version-conflict'), ['version']);
  assert.deepEqual(at('P0002', 'provider not found'), [404, 'not-found', null, false]);
  assert.deepEqual(at('42501', 'permission denied for table provider'), ['unknown']);
  assert.deepEqual(at('22023', 'precondition:baska'), ['unknown']);
});

test('sağlayıcı kodu: yalnız tanımlı sağlayıcı', () => {
  assert.equal(providerParam('viator'), 'viator');
  for (const bad of ['Viator', 'expedia', '__proto__', '']) assert.throws(() => providerParam(bad), ProblemException);
});
