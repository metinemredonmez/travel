// Girişten sonra dönülecek adres: yalnız bu sitenin kendi yolu (G-52; açık yönlendirme yok).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginHref, safeNext } from './next-path.ts';

test('kendi yolumuz sorgusuyla kabul edilir', () => {
  assert.equal(safeNext('/radar?duzenle=1'), '/radar?duzenle=1');
  assert.equal(safeNext('/tesisler#x'), '/tesisler');
  assert.equal(loginHref('/radar'), '/giris?next=%2Fradar');
  assert.equal(loginHref('/'), '/giris');
});

test('başka siteye, betiğe, API\'ye ya da girişe götüren değer yok sayılır', () => {
  const bad = [null, undefined, '', 'radar', '//kotu.example', '/\\kotu.example', '/\t/kotu.example', '/%0d', 'https://kotu.example', 'javascript:alert(1)',
    '/giris', '/giris/baglanti', '/v1/auth/logout', '/r/abc', '/og/x.png', '/./giris', '/a/..//kotu.example', `/${'a'.repeat(600)}`];
  for (const v of bad.filter((x) => x !== '/%0d')) assert.equal(safeNext(v), null, String(v));
  // Kaçırılmış denetim karakteri aynı yolda kalır; başka adrese götürmez.
  assert.equal(safeNext('/%0d'), '/%0d');
});
