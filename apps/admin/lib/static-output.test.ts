// Statik çıktı denetimi (WEB-02): api-admin HTML'e `style-src 'self'` ve satır içi betik özetleriyle CSP verir.
// Ön render HTML'inde `style` özniteliği, satır içi `<style>` ya da dış kaynak olursa CSP bozulur: burada yakalanır.
// `next build` sonrası çalışır. Yerelde out/ yoksa atlanır; CI derlemeden sonra `ADMIN_REQUIRE_OUT=1` ile koşar,
// orada out/ yoksa test düşer (atlanan test kanıt sayılmaz).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const OUT = join(import.meta.dirname, '..', 'out');
const SKIP = process.env.ADMIN_REQUIRE_OUT === '1' ? false : !existsSync(OUT) && 'out/ yok (önce next build)';

function htmlFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? htmlFiles(p) : n.endsWith('.html') ? [p] : [];
  });
}

test('statik çıktıda satır içi stil ve dış kaynak yok', { skip: SKIP }, () => {
  const files = htmlFiles(OUT);
  assert.ok(files.length >= 20, `beklenen sayfa sayısı yok: ${files.length}`);
  for (const f of files) {
    const html = readFileSync(f, 'utf8');
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${f}: style özniteliği`);
    assert.doesNotMatch(html, /<style[\s>]/i, `${f}: satır içi <style>`);
    assert.doesNotMatch(html, /<(script|link|img)\b[^>]*\s(src|href)\s*=\s*["']?(https?:)?\/\//i, `${f}: dış kaynak`);
  }
});

test('her menü sayfası dışa aktarılmış', { skip: SKIP }, async () => {
  const { NAV } = await import('./nav.ts');
  for (const n of NAV) {
    const file = n.href === '/' ? 'index.html' : `${n.href.slice(1)}.html`;
    assert.ok(existsSync(join(OUT, file)), `${n.href} için ${file} yok`);
  }
  for (const f of ['giris.html', 'giris/donus.html', '404.html']) assert.ok(existsSync(join(OUT, f)), f);
});
