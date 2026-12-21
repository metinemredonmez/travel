// Sahip kararı (21.12.2026): bu uygulamada kalın punto yasak. Sitenin genel stili ağırlığı en çok 400'e sabitler;
// kural kaldırılırsa test düşer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

test('sitede bütün yazılar en çok 400 ağırlıkta', () => {
  assert.match(css, /body \*:not\(\.ac-captions, \.ac-captions \*\) \{\s*font-weight: 400 !important;\s*\}/);
});
