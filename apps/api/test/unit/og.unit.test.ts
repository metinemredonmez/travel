// Paylaşım kartı saf kuralları ve çizim alt sürecinin sınırları (GRP-12 AC1, AC2; INP-03, FIL-02, RES-01, AZ-04).
// Alt süreç yoklaması yerel çalışır; dışarıya istek yok.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { type CardRow, cardOf, formatDateRange } from '../../src/modules/trips/share-cards.js';
import { cardSvg, clip, emWidth, escapeXml, plain, wrapTitle } from '../../src/platform/og/card.js';
import { type OgBudgets, OgRenderer, sandboxArgs } from '../../src/platform/og/og-renderer.js';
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

const EMPTY: CardRow = {
  title: 'İğneada kampı',
  region_name: null,
  start_date: null,
  end_date: null,
  place_name: null,
  decided: false,
  date_poll_open: false,
  plan_poll_open: false,
};

test('kart içeriği (BE-A G-03; O-08): boş alan yer tutucuyla, davette oylama yer tutucuda ve sayı yok', () => {
  // Davet kartı: boş bölge ve tarih yer tutucuyla; açık oylama yer tutucuya yazılır; alt satır katılma çağrısı.
  assert.deepEqual(cardOf(EMPTY, 'invite'), {
    kicker: 'Grup planına davet',
    title: 'İğneada kampı',
    lines: ['Bölge henüz belli değil', 'Tarih henüz belli değil'],
    footer: 'Plana katılmak için bağlantıyı açın',
  });
  const polling = { ...EMPTY, date_poll_open: true, plan_poll_open: true };
  assert.deepEqual(cardOf(polling, 'invite').lines, ['Yer oylaması sürüyor', 'Tarih oylaması sürüyor']);
  // Veri varsa yer tutucu yok; oylama açık olsa da bölge ve tarih yazılır.
  const known = { ...polling, region_name: 'İğneada', start_date: '2027-09-03', end_date: '2027-09-05' };
  assert.deepEqual(cardOf(known, 'invite').lines, ['İğneada', '3–5 Eylül 2027']);
  // GRP-02 AC5: davet kartı katılım sayısını hiçbir durumda yazmaz (alan gelse bile).
  const decided = { ...known, decided: true, place_name: 'Göl Bungalov', going_count: 8 };
  const invite = cardOf(decided, 'invite');
  assert.deepEqual(invite, { ...invite, kicker: 'Grup planına davet', footer: 'Plana katılmak için bağlantıyı açın' });
  assert.ok(![invite.kicker, invite.title, ...invite.lines, invite.footer].join(' ').includes('8'), JSON.stringify(invite));
});

test('kart içeriği (BE-A G-03; O-08): plan kartında yer tutucu nötr, alt satır oylama durumu ya da katılım', () => {
  assert.deepEqual(cardOf(EMPTY, 'trip'), {
    kicker: 'Grup planı',
    title: 'İğneada kampı',
    lines: ['Bölge henüz belli değil', 'Tarih henüz belli değil'],
    footer: 'Plan hazırlanıyor',
  });
  const footer = (row: Partial<CardRow>): string | undefined => cardOf({ ...EMPTY, ...row }, 'trip').footer;
  assert.equal(footer({ date_poll_open: true }), 'Tarih oylaması sürüyor');
  assert.equal(footer({ plan_poll_open: true }), 'Yer oylaması sürüyor');
  assert.equal(footer({ date_poll_open: true, plan_poll_open: true }), 'Tarih ve yer oylaması sürüyor');
  // Plan kartında oylama yer tutucuda tekrarlanmaz.
  assert.deepEqual(cardOf({ ...EMPTY, date_poll_open: true, plan_poll_open: true }, 'trip').lines, [
    'Bölge henüz belli değil',
    'Tarih henüz belli değil',
  ]);
  // Karar: tesis adı satırda; bölge yoksa bölge yer tutucusu düşer; alt satır katılım sayısı.
  const decided = { ...EMPTY, decided: true, start_date: '2027-05-15', end_date: '2027-05-16', place_name: 'Göl Bungalov', going_count: 8 };
  assert.deepEqual(cardOf(decided, 'trip'), {
    kicker: 'Karar verildi',
    title: 'İğneada kampı',
    lines: ['15–16 Mayıs 2027', 'Göl Bungalov'],
    footer: '8 kişi katılıyor',
  });
  assert.equal(footer({ decided: true, going_count: 0 }), 'Katılım bekleniyor');
  assert.equal(footer({ decided: true, going_count: null }), 'Katılım bekleniyor');
  assert.equal(footer({ decided: true, region_name: 'İğneada', going_count: 1 }), '1 kişi katılıyor');
});

test('kart alt satırı (O-08): çizgi ve tek satır; kaçış ve kırpma geçerli; boş alt satır çizilmez', () => {
  const svg = cardSvg({ kicker: 'Karar verildi', title: 'x', lines: [], footer: '<b>8</b> kişi & "katılıyor"' });
  assert.ok(svg.includes('&lt;b&gt;8&lt;/b&gt; kişi &amp; &quot;katılıyor&quot;'), svg);
  assert.equal(svg.match(/<text /g)?.length, 3); // kicker, başlık, alt satır
  assert.equal(svg.match(/<rect /g)?.length, 3); // zemin, kenar çizgisi, alt satır çizgisi
  const long = cardSvg({ kicker: 'k', title: 'x', lines: [], footer: 'W'.repeat(200) });
  const text = /font-size="30"[^>]*>([^<]*)</.exec(long)?.[1] ?? '';
  assert.ok(text.endsWith('…') && emWidth(text) <= 1040 / 30, text);
  for (const footer of [undefined, '', ' \u200b ']) {
    const plainSvg = cardSvg({ kicker: 'k', title: 'x', lines: [], ...(footer === undefined ? {} : { footer }) });
    assert.equal(plainSvg.match(/<text /g)?.length, 2, String(footer));
    assert.equal(plainSvg.match(/<rect /g)?.length, 2, String(footer));
  }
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
const CRASH_CHILD = fileURLToPath(new URL('../support/og-crash-child.js', import.meta.url));
const CARD = { kicker: 'Karar verildi', title: 'İğneada kampı', lines: ['İğneada', '3–5 Eylül 2027'] };

/** Kısa bütçeli çizici; sıradaki betikler bitince gerçek alt süreç başlar. Saat `skew` kadar ileri alınabilir. */
class BudgetRenderer extends OgRenderer {
  readonly started: ('slow' | 'crash' | 'real')[] = [];
  skew = 0;
  constructor(
    readonly scripts: string[],
    private readonly limits: { startMs: number; jobMs: number; backoffBaseMs?: number; backoffMaxMs?: number },
  ) {
    super();
  }
  protected override budgets(): OgBudgets {
    return { backoffBaseMs: 1_000, backoffMaxMs: 30_000, ...this.limits };
  }
  protected override now(): number {
    return Date.now() + this.skew;
  }
  protected override childScript(): string {
    const script = this.scripts.shift() ?? super.childScript();
    this.started.push(script === SLOW_CHILD ? 'slow' : script === CRASH_CHILD ? 'crash' : 'real');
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
    // Geri çekilme penceresinde süreç açılmaz (D3-05); pencere geçince yeni süreç açılır.
    assert.equal(await renderer.render(CARD), null);
    assert.deepEqual(renderer.started, ['slow']);
    renderer.skew += 1_000;
    // Öldürülen sürecin çıkış olayı bu iş beklerken gelir; yeni sürecin işini kapatmamalı.
    const png = await renderer.render(CARD);
    assert.ok(png, 'yeni süreç çizdi');
    assert.deepEqual(renderer.started, ['slow', 'real']);
  } finally {
    renderer.onModuleDestroy();
  }
});


test('çizim (D3-05; RES-01): süreğen arızada açılışlar geri çekilmeyle sınırlı; pencerede varsayılan kart; başarı sayacı sıfırlar', async () => {
  const renderer = new BudgetRenderer([CRASH_CHILD, CRASH_CHILD, CRASH_CHILD, CRASH_CHILD], { startMs: 5_000, jobMs: 3_000, backoffBaseMs: 1_000, backoffMaxMs: 4_000 });
  const burst = async (n: number) => {
    const out = await Promise.all(Array.from({ length: n }, () => renderer.render(CARD)));
    assert.ok(out.every((x) => x === null));
  };
  try {
    // İlk istek süreci açar; süreç çöker, iş varsayılan karta düşer.
    assert.equal(await renderer.render(CARD), null);
    assert.deepEqual(renderer.started, ['crash']);
    // Art arda 30 istek: pencere (1 sn) içinde hiçbiri süreç açmaz.
    await burst(30);
    assert.deepEqual(renderer.started, ['crash']);
    // 1 sn sonra bir açılış; ikinci hata pencereyi 2 sn'ye çıkarır.
    renderer.skew += 1_000;
    assert.equal(await renderer.render(CARD), null);
    assert.equal(renderer.started.length, 2);
    renderer.skew += 1_000;
    await burst(10);
    assert.equal(renderer.started.length, 2, '2 sn dolmadan açılmaz');
    renderer.skew += 1_000;
    assert.equal(await renderer.render(CARD), null);
    assert.equal(renderer.started.length, 3);
    // Üçüncü hata: 4 sn (üst sınır). Ölçülen bütçe: 7 sn içinde en çok 3 açılış (geri çekilmesiz her istek açardı: 40+).
    renderer.skew += 3_000;
    await burst(10);
    assert.equal(renderer.started.length, 3);
    renderer.skew += 1_000;
    assert.equal(await renderer.render(CARD), null);
    assert.equal(renderer.started.length, 4);
    // Dördüncü hata da üst sınırda (4 sn); sonra gerçek süreç çizer ve sayaç sıfırlanır.
    renderer.skew += 4_000;
    const png = await renderer.render(CARD);
    assert.ok(png, 'arıza geçince çizim');
    assert.deepEqual(renderer.started, ['crash', 'crash', 'crash', 'crash', 'real']);
    // Sağlıklı süreç varken pencere uygulanmaz; çizim sürer.
    assert.ok(await renderer.render({ ...CARD, title: 'Sapanca' }));
    // Başarı sayacı sıfırladı: sonraki ilk hatanın penceresi yeniden 1 sn (sıfırlanmasaydı 4 sn olurdu).
    renderer.onModuleDestroy();
    renderer.scripts.push(CRASH_CHILD);
    assert.equal(await renderer.render(CARD), null);
    renderer.skew += 1_000;
    assert.ok(await renderer.render(CARD), 'pencere 1 sn');
    assert.deepEqual(renderer.started.slice(-3), ['real', 'crash', 'real']);
  } finally {
    renderer.onModuleDestroy();
  }
});
