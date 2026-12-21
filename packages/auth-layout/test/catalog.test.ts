// Görsel kataloğu: her fotoğrafın ve videonun kaynağı, fotoğrafçısı, iki dilde alt metni ve dosyaları eksiksiz; diskte
// katalog dışında dosya yok; kaynak listesi (FOTOGRAF_KAYNAKLARI.md) ve CSS kuralları katalogla aynı. Ağ çağrısı yok.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MEDIA_BASE, PHOTO_SIZES, PHOTOS, VIDEO_LABELS, VIDEOS } from '../src/catalog.ts';

const ROOT = join(import.meta.dirname, '..');
const PHOTO_DIR = join(ROOT, 'photos');
const MEDIA_DIR = join(ROOT, 'media');
const photos = Object.values(PHOTOS);
const videos = Object.values(VIDEOS);
const PEXELS = /^https:\/\/www\.pexels\.com\/(photo|video)\/[a-z0-9-]+-\d{5,9}\/$/;

test('her fotoğrafın kaynağı, fotoğrafçısı ve iki dilde alt metni var', () => {
  assert.ok(photos.length >= 6);
  for (const p of photos) {
    assert.equal(PHOTOS[p.name], p, `${p.name}: anahtar ve ad aynı`);
    assert.match(p.sourceUrl, PEXELS, `${p.name}: Pexels sayfası`);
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
      // Alt sınır bozuk ya da boş dosyayı yakalar; sisli göl posteri neredeyse tek renk olduğu için küçüktür.
      assert.ok(bytes > 4_000 && bytes <= 320_000, `${v.file}: ${bytes} bayt (bütçe 320 KB)`);
    }
  }
  const total = readdirSync(PHOTO_DIR).reduce((n, f) => n + statSync(join(PHOTO_DIR, f)).size, 0);
  // 21.12.2026: sahibin ilettiği kapı fotoğrafı eklendi; panelde artık görünmeyen üç fotoğraf site için ayrılmış
  // durduğundan bütçe 3 MB'tan 3,5 MB'a çıktı. Sayfa başına tek fotoğraf iner; dosya başına sınır aynı (320 KB).
  assert.ok(total <= 3_500_000, `toplam ${total} bayt (bütçe 3,5 MB)`);
});

test('diskte katalog dışında fotoğraf yok', () => {
  const known = new Set(photos.flatMap((p) => [...p.avif, p.webp, p.jpg].map((v) => v.file)));
  for (const f of readdirSync(PHOTO_DIR)) assert.ok(known.has(f), `${f}: katalogda yok`);
  assert.equal(readdirSync(PHOTO_DIR).length, known.size);
});

test('kaynak listesi her fotoğrafı ve videoyu fotoğrafçı ve Pexels sayfasıyla anar', () => {
  const md = readFileSync(join(ROOT, 'FOTOGRAF_KAYNAKLARI.md'), 'utf8');
  for (const p of [...photos, ...videos]) {
    assert.ok(md.includes(p.sourceUrl), `${p.name}: kaynak bağlantısı listede`);
    assert.ok(md.includes(p.photographer), `${p.name}: fotoğrafçı listede`);
    assert.ok(md.includes(p.name), `${p.name}: dosya adı listede`);
  }
  for (const v of videos) for (const f of [v.webm, v.mp4]) assert.ok(md.includes(f), `${f}: video dosyası listede`);
});

test('video: sürümlü dosyalar var, bütçe içinde, posteri katalogda; diskte başka dosya yok', () => {
  assert.equal(MEDIA_BASE, '/auth-media/');
  const known = new Set<string>();
  for (const v of videos) {
    assert.equal(VIDEOS[v.name], v);
    assert.match(v.sourceUrl, PEXELS, `${v.name}: Pexels sayfası`);
    assert.ok(PHOTOS[v.poster], `${v.name}: poster katalogda`);
    assert.ok(v.duration >= 8 && v.duration <= 15, `${v.name}: 8–15 saniyelik döngü`);
    for (const [file, ext] of [[v.webm, 'webm'], [v.mp4, 'mp4']] as const) {
      assert.match(file, new RegExp(`^${v.name}-v\\d+\\.${ext}$`), `${file}: sürümlü ad (değişmez önbellek)`);
      const bytes = statSync(join(MEDIA_DIR, file)).size;
      assert.ok(bytes > 100_000 && bytes <= 2_500_000, `${file}: ${bytes} bayt (bütçe 2,5 MB)`);
      known.add(file);
    }
  }
  for (const f of readdirSync(MEDIA_DIR)) assert.ok(known.has(f), `${f}: katalogda yok`);
  for (const lang of ['tr', 'en'] as const) assert.notEqual(VIDEO_LABELS[lang].pause, VIDEO_LABELS[lang].play);
});

test('video bileşeni: yalnız geniş ekranda, hareket azaltma ve veri tasarrufu kapalıyken; sessiz, durdurulabilir', () => {
  const tsx = readFileSync(join(ROOT, 'src', 'auth-video.tsx'), 'utf8');
  for (const needle of ["'(min-width: 1024px)'", "'(prefers-reduced-motion: reduce)'", 'saveData', 'visibilitychange', 'muted', 'playsInline', 'aria-hidden="true"', 'aria-label={label}']) {
    assert.ok(tsx.includes(needle), `auth-video.tsx: ${needle}`);
  }
  assert.ok(!/\sautoPlay\b/.test(tsx), 'autoPlay özniteliği yok: oynatma koşullar tutunca koddan başlar');
  assert.ok(!/\sstyle=\{/.test(tsx), 'satır içi stil yok (CSP)');
});

test('CSS: her fotoğrafın zemin rengi ve kırpma odağı katalogla aynı; preload ile <img> aynı sizes', () => {
  const css = ['auth-layout.css', 'media-tokens.css'].map(file => readFileSync(join(ROOT, 'src', file), 'utf8')).join('\n');
  for (const p of photos) {
    assert.ok(css.includes(`.ap-media[data-photo='${p.name}'] {\n  background-color: ${p.dominant};`), `${p.name}: zemin rengi`);
    assert.ok(css.includes(`.ap-media[data-photo='${p.name}'] .ap-img,\n.ap-media[data-photo='${p.name}'] .ap-video {\n  object-position: ${p.position};`), `${p.name}: odak`);
  }
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.ap-img\s*\{\s*animation: none;/, 'hareket azaltma');
  const tsx = readFileSync(join(ROOT, 'src', 'auth-photo-layout.tsx'), 'utf8');
  assert.ok(!/\sstyle=\{/.test(tsx), 'satır içi stil yok (CSP)');
  assert.ok(tsx.indexOf('ap-panel') < tsx.indexOf('ap-media'), 'içerik DOM sırasında fotoğraftan önce (klavye odağı)');
  // <picture> ortak bileşendedir (auth-picture.tsx): kalıp aynı sabiti preload'a ve bileşene verir, bileşen iki <source>'a.
  assert.equal(tsx.match(/PHOTO_SIZES/g)?.length, 3, 'preload ve <AuthPicture> aynı sizes değerini kullanır');
  const picture = readFileSync(join(ROOT, 'src', 'auth-picture.tsx'), 'utf8');
  assert.equal(picture.match(/sizes=\{sizes\}/g)?.length, 2, 'iki <source> aynı sizes değerini alır');
  // Kartlı kalıp (fotoğraf tek tarafta, form kartta; sahip isteği, 21.12.2026): aynı kurallar.
  const card = readFileSync(join(ROOT, 'src', 'auth-card-layout.tsx'), 'utf8');
  assert.ok(!/\sstyle=\{/.test(card + picture), 'kartlı kalıpta satır içi stil yok (CSP)');
  assert.ok(card.indexOf('"ac-card"') < card.indexOf('"ap-media'), 'kart DOM sırasında fotoğraftan önce (klavye odağı)');
  assert.equal(card.match(/PHOTO_SIZES/g)?.length, 3, 'preload ve <AuthPicture> aynı sizes değerini kullanır');
  assert.equal(card.match(/<AuthPicture /g)?.length, 1, 'fotoğraflar tek <AuthPicture> ile, tek tarafta (iki yanda fotoğraf düzeni kaldırıldı)');
  assert.ok(!/photoEnd|ac-end|ac-glass/.test(card + css), 'eski düzenlerin (iki yan, cam kutu) izi kalmadı');
  assert.ok(card.indexOf('"ap-media') < card.indexOf('"ac-captions"'), 'yazılar fotoğraf bölgesinin içinde');
  assert.ok(!/\.ac-caption[^{]*\{[^}]*(?:background|border|backdrop-filter):/.test(css), 'yazının kutusu yok');
  assert.match(css, /\.ac-shade \{[^}]*linear-gradient\(to top, var\(--ap-scrim/, 'yazının altında koyu geçiş');
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.ac-side\[data-slides\] \.ac-slide,\s*\.ac-side\[data-slides\] \.ac-caption \{\s*animation: none;/, 'hareket azaltma ayarında geçiş yok');
  // Hareket azaltma kuralı koleksiyon kuralından zayıf olmamalı: yoksa geçiş sürer, tek görünen fotoğraf kaybolur.
  const weight = (sel: string) => (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length;
  const on = /\n(\.ac-side\[data-slides="3"\] \.ac-slide) \{\s*animation: ac-slide/.exec(css)?.[1];
  const off = /prefers-reduced-motion: reduce\)\s*\{\s*([^,{]+\.ac-slide),/.exec(css)?.[1];
  assert.ok(on !== undefined && off !== undefined, 'iki kural da bulunmalı');
  assert.ok(weight(off) >= weight(on) && css.indexOf(off) > css.indexOf(on), `hareket azaltma kuralı (${off}) koleksiyon kuralını (${on}) ezmeli`);
  assert.match(css, /\.ac-side\[data-paused\] :is\(\.ac-slide, \.ac-caption\) \{\s*animation-play-state: paused;/, 'geçiş durdurulabilir (WCAG 2.2.2)');
  assert.ok(card.includes('aria-pressed={paused}'), 'durdurma düğmesi durumunu bildirir');
  assert.ok(!/\.ac-caption[^{]*\{[^}]*font-weight: (?:[4-9]00|bold)/.test(css), 'fotoğrafın üstündeki yazı ince (300)');
  assert.match(css, /\.ac-root \.ap-media \{\s*grid-row: 1;\s*grid-column: 1;\s*align-self: start;\s*position: sticky;\s*top: 0;/, 'fotoğraf yarıyı kenardan kenara kaplar');
  assert.ok(PHOTO_SIZES.includes('50vw') && PHOTO_SIZES.includes('100vw'));
});
