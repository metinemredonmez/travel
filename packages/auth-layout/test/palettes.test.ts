// Giriş paletleri üç yerde durur: ad listeleri (bu paket), uygulamaların CSS'i (renkler) ve yerel deneme IdP'si
// (betiksiz sayfa kendi kopyasını taşır). Sıra ya da renk kayarsa seçicideki ad başka bir paleti boyar; bu test
// üçünün aynı sırada ve aynı renklerde olduğunu denetler. Ağ çağrısı yok.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { adminPalettes } from '../src/admin-palettes.ts';
import { DEFAULT_PALETTE } from '../src/palette-defaults.ts';
import { webPalettes } from '../src/web-palettes.ts';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (...parts: string[]): string => readFileSync(join(REPO, ...parts), 'utf8');

/** CSS'teki palet satırları: sıra numarası → koyudan açığa altı ton. */
function cssPalettes(css: string): string[][] {
  const out: string[][] = [];
  for (const m of css.matchAll(/^\.tr-auth(?:\[data-palette="(\d+)"\])? \{ --tr-900: ([^}]+)\}$/gm)) {
    const steps = `--tr-900: ${m[2]}`.match(/#[0-9A-Fa-f]{6}/g) ?? [];
    out[Number(m[1] ?? 0)] = steps.map((s) => s.toUpperCase());
  }
  return out;
}

test('palet adları ile uygulama CSS’i aynı sayıda ve kesintisiz sırada', () => {
  for (const [names, file] of [
    [adminPalettes, ['apps', 'admin', 'styles', 'ingot', 'travel.css']],
    [webPalettes, ['apps', 'web', 'app', 'auth-tokens.css']],
  ] as const) {
    const css = cssPalettes(read(...file));
    assert.equal(css.length, names.length, `${file.at(-1)}: palet sayısı`);
    css.forEach((steps, i) => assert.equal(steps?.length, 6, `${file.at(-1)} palet ${i}: altı ton`));
    for (const n of names) assert.ok(n.tr.trim() !== '' && n.en.trim() !== '', 'iki dilde ad');
  }
});

test('varsayılan palet her iki listede de var', () => {
  assert.ok(adminPalettes[Number(DEFAULT_PALETTE.admin)] !== undefined);
  assert.ok(webPalettes[Number(DEFAULT_PALETTE.web)] !== undefined);
});

test('yerel IdP paletleri panelle aynı ad, sıra, renk ve varsayılanı taşır', () => {
  const src = read('apps', 'api', 'src', 'cli', 'idp-tokens.ts');
  const idp = [...src.matchAll(/^ {2}\['([^']+)', '([^']+)', '([^']+)'\],$/gm)].map((m) => ({
    tr: m[1],
    en: m[2],
    steps: (m[3] ?? '').split(' ').map((s) => s.toUpperCase()),
  }));
  const css = cssPalettes(read('apps', 'admin', 'styles', 'ingot', 'travel.css'));
  assert.equal(idp.length, adminPalettes.length);
  idp.forEach((p, i) => {
    assert.deepEqual({ tr: p.tr, en: p.en }, adminPalettes[i], `palet ${i}: ad`);
    assert.deepEqual(p.steps, css[i], `palet ${i}: renkler`);
  });
  assert.equal(src.match(/^export const DEFAULT_PALETTE = (\d+);$/m)?.[1], DEFAULT_PALETTE.admin);
});
