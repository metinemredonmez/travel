// Tema betikleri (apps/web/public/theme.js, apps/admin/public/theme.js): kayıtlı seçim sayfa çizilmeden önce yazılır;
// bozuk kayıt ve kapalı depolama sayfayı bozmaz. Sekme simgeleri de burada denetlenir.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8');
const SITE = read('apps/web/public/theme.js');
const PANEL = read('apps/admin/public/theme.js');

/** Betiği sahte bir belgeyle çalıştırır; <html data-theme> değerini ve okunan anahtarı döner. */
function run(script: string, saved: string | null | Error): { theme: string | undefined; key: string } {
  const dataset: { theme?: string } = {};
  let key = '';
  const localStorage = {
    getItem: (name: string) => {
      key = name;
      if (saved instanceof Error) throw saved;
      return saved;
    },
  };
  runInNewContext(script, { localStorage, document: { documentElement: { dataset } } });
  return { theme: dataset.theme, key };
}

test('kayıtlı tema yazılır; kayıt yoksa site sistemi izler, panel açık açılır', () => {
  for (const saved of ['dark', 'light']) {
    assert.equal(run(SITE, saved).theme, saved);
    assert.equal(run(PANEL, saved).theme, saved);
  }
  assert.equal(run(SITE, null).theme, undefined);
  assert.equal(run(PANEL, null).theme, 'light');
});

test('bozuk kayıt ve kapalı depolama varsayılanı bozmaz', () => {
  for (const saved of ['"><script>', 'DARK', '', new Error('SecurityError')]) {
    assert.equal(run(SITE, saved).theme, undefined);
    assert.equal(run(PANEL, saved).theme, 'light');
  }
});

test('betik, düğmenin yazdığı anahtarı okur', () => {
  assert.ok(read('apps/web/app/auth-page.tsx').includes(`THEME_KEY = '${run(SITE, null).key}'`));
  assert.ok(read('apps/admin/lib/theme.tsx').includes(`THEME_KEY = '${run(PANEL, null).key}'`));
});

test('iki uygulama betiği <head> içinde, bekletmeden yükler; site seçim yokken sistemi izler', () => {
  assert.match(read('apps/web/app/layout.tsx'), /<head>\s*<script src="\/theme\.js" nonce=\{nonce\} suppressHydrationWarning \/>/);
  assert.match(read('apps/admin/app/layout.tsx'), /<head>\s*<script src="\/theme\.js" \/>/);
  assert.match(read('apps/web/app/globals.css'), /\.ap-root \{ color-scheme: light dark; \}/);
});

test('sekme simgesi iki uygulamada da var ve palet rengindedir', () => {
  for (const [app, color] of [['web', '#b92847'], ['admin', '#872b48']] as const) {
    assert.ok(read(`apps/${app}/app/icon.svg`).includes(`fill="${color}"`), `${app} simge rengi`);
    const ico = readFileSync(join(REPO, 'apps', app, 'app', 'favicon.ico'));
    assert.deepEqual([...ico.subarray(0, 4)], [0, 0, 1, 0], `${app} favicon.ico biçimi`);
  }
});
