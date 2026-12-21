// Sahip kararı (21.12.2026): bu uygulamada kalın punto yasak. Panelin belirteç dosyası ağırlığı en çok 400'e
// sabitler; Ingot şablon dosyaları değiştirilmediği için kural burada durur ve kaldırılırsa test düşer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../styles/ingot/travel.css', import.meta.url), 'utf8');

test('panelde bütün yazılar en çok 400 ağırlıkta', () => {
  assert.match(css, /body \*:not\(\.ac-captions, \.ac-captions \*\) \{\s*font-weight: 400 !important;\s*\}/);
});
