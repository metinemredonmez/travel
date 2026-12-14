// Paylaşım kartı saf kuralları ve çizim alt sürecinin sınırları (GRP-12 AC1, AC2; INP-03, FIL-02, RES-01, AZ-04).
// Alt süreç yoklaması yerel çalışır; dışarıya istek yok.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { formatDateRange } from '../../src/modules/trips/share-cards.js';
import { TripOgSigner } from '../../src/modules/trips/share-links.js';
import { cardSvg, clip, emWidth, escapeXml, plain, wrapTitle } from '../../src/platform/og/card.js';
import { OgRenderer, sandboxArgs } from '../../src/platform/og/og-renderer.js';
import { pngSize, solidPng } from '../../src/platform/og/png.js';

const TITLE_EM = 1040 / 64;

test('kart metni (AC2): XML kaçışı, denetim ve yön karakterleri atılır, öznitelik ya da bağlantı yok', () => {
  assert.equal(escapeXml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(plain('a‮b\u0000c​ d\n\te'), 'a b c d e');
  const svg = cardSvg({ kicker: 'Grup planına davet', title: '<script>alert(1)</script> & "x"', lines: ['<image href="file:///etc/passwd"/>', ''] });
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(svg.includes('&lt;image href=&quot;file:///etc/passwd&quot;/&gt;'));
  // Kullanıcı metni yalnız <text> içeriğinde: içerikler çıkarılınca geriye yalnız şablonun etiketleri kalır.
  const skeleton = svg.replace(/(<text [^>]*>)[^<]*(<\/text>)/g, '$1$2');
  assert.ok(!/script|image|passwd|&lt;|&quot;/i.test(skeleton), skeleton);
  assert.equal(svg.match(/<text /g)?.length, 4); // kicker, iki başlık satırı, bir satır
});

test('kart metni (AC2): başlık en çok iki satır, taşan "…" ile biter; uzun sözcük kırpılır; satırlar bütçede', () => {
  assert.deepEqual(wrapTitle('İğneada kampı'), ['İğneada kampı']);
  assert.deepEqual(wrapTitle('   '), ['Grup planı']);
  const long = wrapTitle('Sapanca Kartepe hafta sonu kamp ve bungalov buluşması bu yıl da çok kalabalık olacak');
  assert.equal(long.length, 2);
  assert.ok(long[1]?.endsWith('…'), JSON.stringify(long));
  for (const l of long) assert.ok(emWidth(l) <= TITLE_EM, l);
  const word = wrapTitle('A'.repeat(80));
  assert.equal(word.length, 1);
  assert.ok(word[0]?.endsWith('…') && emWidth(word[0]) <= TITLE_EM);
  const wide = wrapTitle('WWWWWWWWWWWWWWWWWWWW MMMMMMMMMMMMMMMMMMMM WWWW');
  for (const l of wide) assert.ok(emWidth(l) <= TITLE_EM, l);
  assert.equal(clip('kısa', 10), 'kısa');
  assert.ok(emWidth(clip('x'.repeat(100), 10)) <= 10);
});

test('tarih aralığı Türkçe biçimde', () => {
  assert.equal(formatDateRange('2027-09-03', '2027-09-05'), '3–5 Eylül 2027');
  assert.equal(formatDateRange('2027-08-30', '2027-09-02'), '30 Ağustos – 2 Eylül 2027');
  assert.equal(formatDateRange('2027-12-30', '2028-01-02'), '30 Aralık 2027 – 2 Ocak 2028');
  assert.equal(formatDateRange('2027-05-15', '2027-05-15'), '15 Mayıs 2027');
  assert.equal(formatDateRange(null, '2027-05-15'), null);
});

test('karar sayfası imzası (AZ-04): plan ve karara bağlı; kurcalanmış, kısa ya da kanonik olmayan imza reddedilir', () => {
  const signer = new TripOgSigner('k'.repeat(48));
  const trip = '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10';
  const decision = '01938a40-4444-7aaa-8bbb-000000000040';
  const none = signer.sign(trip, null);
  const decided = signer.sign(trip, decision);
  assert.match(none, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(signer.verify(trip, null, none));
  assert.ok(signer.verify(trip, decision, decided));
  assert.ok(!signer.verify(trip, decision, none), 'karar değişince eski imza geçmez');
  assert.ok(!signer.verify('01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a11', null, none), 'başka plan');
  assert.ok(!signer.verify(trip, null, `${none}A`));
  assert.ok(!signer.verify(trip, null, none.slice(0, 16)));
  assert.ok(!new TripOgSigner('z'.repeat(48)).verify(trip, null, none), 'başka anahtar');
  const flipped = `${none.slice(0, -1)}${none.endsWith('A') ? 'B' : 'A'}`;
  assert.ok(!signer.verify(trip, null, flipped));
});

test('varsayılan kart geçerli 1200×630 PNG', () => {
  const png = solidPng(1200, 630, [0x12, 0x3d, 0x2f]);
  assert.deepEqual(pngSize(png), { width: 1200, height: 630 });
  assert.equal(pngSize(Buffer.from('not a png')), undefined);
});

test('çizim alt süreci (FIL-02): ağ, dosya yazma, dış okuma, alt süreç, worker ve dizgeden kod kapalı; sır taşınmaz', () => {
  const probe = fileURLToPath(new URL('../support/og-probe.js', import.meta.url));
  const r = spawnSync(process.execPath, [...sandboxArgs(), probe], { env: {}, encoding: 'utf8', timeout: 10_000 });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout) as Record<string, unknown>;
  assert.equal(out.write, 'ERR_ACCESS_DENIED');
  assert.equal(out.readOutside, 'ERR_ACCESS_DENIED');
  assert.equal(out.childProcess, 'ERR_ACCESS_DENIED');
  assert.equal(out.worker, 'ERR_ACCESS_DENIED');
  assert.equal(out.net, 'ERR_ACCESS_DENIED');
  assert.notEqual(out.codeFromString, 'allowed', 'dizgeden kod');
  const keys = out.envKeys as string[];
  assert.deepEqual(keys.filter((k) => /KEY|SECRET|TOKEN|PASS|URL|DATABASE|VALKEY/i.test(k)), []);
});

test('çizim (AC1): gerçek PNG 1200×630; süreç durunca bekleyen iş varsayılan karta düşer', async () => {
  const renderer = new OgRenderer();
  try {
    const png = await renderer.render({ kicker: 'Karar verildi', title: 'İğneada kampı', lines: ['İğneada', '3–5 Eylül 2027'] });
    assert.ok(png, 'çizim başarısız');
    assert.deepEqual(pngSize(png), { width: 1200, height: 630 });
    assert.notDeepEqual(png, renderer.defaultCard());
    const pending = renderer.render({ kicker: 'x', title: 'y', lines: [] });
    renderer.onModuleDestroy();
    assert.equal(await pending, null);
  } finally {
    renderer.onModuleDestroy();
  }
});
