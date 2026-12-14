// Beklenmeyen hatanın log alanları (denetim D-05; LOG-02, EXC-01): serbest metin yazılmaz. Saf fonksiyon.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorLogFields } from '../../src/platform/problem.filter.js';

const EMAIL = 'gizli.kisi@example.test';
const TOKEN = 'BwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyAhIiMkJSY';

test('mesajdaki e-posta, token ve kullanıcı girdisi loga geçmez; sınıf, kod, kısıt ve konum geçer', () => {
  const err = Object.assign(new Error(`duplicate key value (email)=(${EMAIL}) token ${TOKEN}`), {
    code: '23505',
    constraint: 'app_user_email_uq',
  });
  const fields = errorLogFields(err);
  const text = JSON.stringify(fields);
  assert.ok(!text.includes(EMAIL) && !text.includes(TOKEN) && !text.includes('duplicate'), text);
  assert.deepEqual([fields.errClass, fields.code, fields.constraint], ['Error', '23505', 'app_user_email_uq']);
  assert.match(fields.at ?? '', /error-log\.unit\.test\.js:\d+:\d+$/);
});

test('biçim dışı kod ve kısıt düşer; mesajdaki sahte yığın satırı konum sayılmaz; hata olmayan değer', () => {
  const err = Object.assign(new TypeError(`bad\n    at ${EMAIL}:1:2`), { code: `x ${EMAIL}`, constraint: 'a b' });
  const fields = errorLogFields(err);
  assert.equal(fields.errClass, 'TypeError');
  assert.equal(fields.code, undefined);
  assert.equal(fields.constraint, undefined);
  assert.ok(!JSON.stringify(fields).includes(EMAIL), JSON.stringify(fields));
  assert.deepEqual(errorLogFields(`metin ${EMAIL}`), { errClass: 'string' });
  assert.deepEqual(errorLogFields(null), { errClass: 'object' });
  const custom = errorLogFields({ code: '57014', message: EMAIL });
  assert.deepEqual([custom.errClass, custom.code], ['Object', '57014']);
});
