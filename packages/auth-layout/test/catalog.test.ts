// Fotoğraf kataloğu: her fotoğrafın kaynağı, fotoğrafçısı, iki dilde alt metni ve dosyaları eksiksiz; diskte katalog
// dışında dosya yok; kaynak listesi (FOTOGRAF_KAYNAKLARI.md) ve CSS kuralları katalogla aynı. Ağ çağrısı yok.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { PHOTO_SIZES, PHOTOS } from '../src/catalog.ts';

const ROOT = join(import.meta.dirname, '..');
const PHOTO_DIR = join(ROOT, 'photos');
const photos = Object.values(PHOTOS);

test('her fotoğrafın kaynağı, fotoğrafçısı ve iki dilde alt metni var', () => {
  assert.ok(photos.length >= 6);
  for (const p of photos) {
    assert.equal(PHOTOS[p.name], p, `${p.name}: anahtar ve ad aynı`);
    assert.match(p.sourceUrl, /^https:\/\/unsplash\.com\/photos\/[A-Za-z0-9_-]{11}$/, `${p.name}: Unsplash sayfası`);
    assert.ok(p.photographer.trim().length > 1, `${p.name}: fotoğrafçı`);
    for (const lang of ['tr', 'en'] as const) {
      const alt = p.alt[lang];
      assert.ok(alt.length >= 15 && alt.length <= 140, `${p.name}: ${lang} alt metni 15–140 karakter`);
      assert.doesNotMatch(alt, /^(fotoğraf|resim|görsel|image|photo|picture)\b/i, `${p.name}: alt metin "fotoğraf" diye başlamaz`);
    }
    assert.notEqual(p.alt.tr, p.alt.en, `${p.name}: TR ve EN ayrı`);
    assert.match(p.dominant, /^#[0-9a-f]{6}$/);
    assert.match(p.position, /^\d{1,3}% \d{1,3}%$/);
  }
});

test('dosyalar var, uzun kenarı sınırlı ve boyutu bütçe içinde', () => {
  for (const p of photos) {
    const variants = [...p.avif, p.webp, p.jpg];
    assert.ok(p.avif[0].width < p.avif[1].width, `${p.name}: AVIF küçükten büyüğe`);
    for (const v of variants) {
      assert.ok(v.file.startsWith(`${p.name}-`), `${v.file}: ad öneki`);
      assert.ok(Math.max(v.width, v.height) <= 1600, `${v.file}: uzun kenar en fazla 1600`);
      const bytes = statSync(join(PHOTO_DIR, v.file)).size;
      assert.ok(bytes > 10_000 && bytes <= 320_000, `${v.file}: ${bytes} bayt (bütçe 320 KB)`);
    }
  }
  const total = readdirSync(PHOTO_DIR).reduce((n, f) => n + statSync(join(PHOTO_DIR, f)).size, 0);
  assert.ok(total <= 3_000_000, `toplam ${total} bayt (bütçe 3 MB)`);
});

test('diskte katalog dışında fotoğraf yok', () => {
  const known = new Set(photos.flatMap((p) => [...p.avif, p.webp, p.jpg].map((v) => v.file)));
  for (const f of readdirSync(PHOTO_DIR)) assert.ok(known.has(f), `${f}: katalogda yok`);
  assert.equal(readdirSync(PHOTO_DIR).length, known.size);
});

test('kaynak listesi her fotoğrafı fotoğrafçı ve Unsplash sayfasıyla anar', () => {
  const md = readFileSync(join(ROOT, 'FOTOGRAF_KAYNAKLARI.md'), 'utf8');
  for (const p of photos) {
    assert.ok(md.includes(p.sourceUrl), `${p.name}: kaynak bağlantısı listede`);
    assert.ok(md.includes(p.photographer), `${p.name}: fotoğrafçı listede`);
    assert.ok(md.includes(p.name), `${p.name}: dosya adı listede`);
    if (p.location !== null) assert.ok(md.includes(p.location), `${p.name}: konum listede`);
  }
});

test('CSS: her fotoğrafın zemin rengi ve kırpma odağı katalogla aynı; preload ile <img> aynı sizes', () => {
  const css = readFileSync(join(ROOT, 'src', 'auth-layout.css'), 'utf8');
  for (const p of photos) {
    assert.ok(css.includes(`.ap-media[data-photo='${p.name}'] {\n  background-color: ${p.dominant};`), `${p.name}: zemin rengi`);
    assert.ok(css.includes(`.ap-media[data-photo='${p.name}'] .ap-img {\n  object-position: ${p.position};`), `${p.name}: odak`);
  }
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.ap-img\s*\{\s*animation: none;/, 'hareket azaltma');
  const tsx = readFileSync(join(ROOT, 'src', 'auth-photo-layout.tsx'), 'utf8');
  assert.ok(!/\sstyle=\{/.test(tsx), 'satır içi stil yok (CSP)');
  assert.ok(tsx.indexOf('ap-panel') < tsx.indexOf('ap-media'), 'içerik DOM sırasında fotoğraftan önce (klavye odağı)');
  assert.equal(tsx.match(/PHOTO_SIZES/g)?.length, 4, 'preload ve iki <source> aynı sizes değerini kullanır');
  assert.ok(PHOTO_SIZES.includes('50vw') && PHOTO_SIZES.includes('100vw'));
});
