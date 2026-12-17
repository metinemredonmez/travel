// Paylaşım kartı saf kuralları ve çizim alt sürecinin sınırları (GRP-12 AC1, AC2; INP-03, FIL-02, RES-01, AZ-04).
// Alt süreç yoklaması yerel çalışır; dışarıya istek yok.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { formatDateRange } from '../../src/modules/trips/share-cards.js';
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

const SLOW_CHILD = fileURLToPath(new URL('../support/og-slow-child.js', import.meta.url));
const CARD = { kicker: 'Karar verildi', title: 'İğneada kampı', lines: ['İğneada', '3–5 Eylül 2027'] };

/** Kısa bütçeli çizici; sıradaki betikler bitince gerçek alt süreç başlar. */
class BudgetRenderer extends OgRenderer {
  readonly started: ('slow' | 'real')[] = [];
  constructor(
    private readonly scripts: string[],
    private readonly limits: { startMs: number; jobMs: number },
  ) {
    super();
  }
  protected override budgets(): { startMs: number; jobMs: number } {
    return this.limits;
  }
  protected override childScript(): string {
    const script = this.scripts.shift() ?? super.childScript();
    this.started.push(script === SLOW_CHILD ? 'slow' : 'real');
    return script;
  }
}

test('çizim (RES-01): açılış süresi iş süresine sayılmaz; yavaş açılan süreçte ilk çizim varsayılan karta düşmez', async () => {
  // Açılış 1,5 sn + ısınma; iş bütçesi 400 ms. Açılış iş süresine sayılsaydı ilk çizim null dönerdi (CI'daki hata).
  const renderer = new BudgetRenderer([SLOW_CHILD], { startMs: 10_000, jobMs: 400 });
  try {
    const t0 = performance.now();
    const [a, b] = await Promise.all([renderer.render(CARD), renderer.render({ ...CARD, title: 'Sapanca' })]);
    assert.ok(performance.now() - t0 >= 1_400, 'açılış beklendi');
    assert.ok(a && b, 'açılışı bekleyen iki iş de çizildi');
    assert.deepEqual(pngSize(a), { width: 1200, height: 630 });
    assert.notDeepEqual(a, b);
    assert.deepEqual(renderer.started, ['slow'], 'süreç bir kez başladı');
  } finally {
    renderer.onModuleDestroy();
  }
});

test('çizim (RES-01): açılış bütçesi aşılırsa iş varsayılan karta düşer; sonraki istek yeni süreçle çizer, eski sürecin çıkışı ona dokunmaz', async () => {
  const renderer = new BudgetRenderer([SLOW_CHILD], { startMs: 300, jobMs: 3_000 });
  try {
    const t0 = performance.now();
    assert.equal(await renderer.render(CARD), null);
    assert.ok(performance.now() - t0 < 1_400, 'açılış bütçesinde kesildi');
    // Öldürülen sürecin çıkış olayı bu iş beklerken gelir; yeni sürecin işini kapatmamalı.
    const png = await renderer.render(CARD);
    assert.ok(png, 'yeni süreç çizdi');
    assert.deepEqual(renderer.started, ['slow', 'real']);
  } finally {
    renderer.onModuleDestroy();
  }
});

