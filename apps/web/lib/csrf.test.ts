// CSRF çerez okuyucusu (WEB-03).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csrfFromCookie } from './csrf.ts';

test('CSRF değeri yalnız __Host-csrf çerezinden okunur', () => {
  assert.equal(csrfFromCookie('a=1; __Host-csrf=n0nce.mac; b=2'), 'n0nce.mac');
  assert.equal(csrfFromCookie('__Host-csrf=x.y'), 'x.y');
  assert.equal(csrfFromCookie('a=1;__Host-csrf=x.y'), 'x.y');
  for (const none of ['', 'a=1', 'csrf=x.y', '__Host-csrfx=1', '__Host-csrf=', 'x__Host-csrf=1']) {
    assert.equal(csrfFromCookie(none), undefined, none);
  }
});
