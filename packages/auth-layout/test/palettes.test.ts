// Renk paleti kilitli (sahip kararı, 21.12.2026: "mavi istemiyorum, Airbnb paletlerini kullan"): panelde ve sitede
// sahibin renk paketindeki airbnb paletleri; seçici yok. Değerler üç yerde
// durur: panelin belirteç dosyası, sitenin giriş belirteçleri ve betiksiz yerel deneme IdP'si (kendi kopyası). Bu
// test üçünün aynı kaldığını ve yazı, düğme, kenar renklerinin WCAG 2.2 AA oranını tuttuğunu denetler. Ağ çağrısı yok.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const REPO = join(import.meta.dirname, '..', '..', '..');
const read = (...parts: string[]): string => readFileSync(join(REPO, ...parts), 'utf8');

const ADMIN_CSS = read('apps', 'admin', 'styles', 'ingot', 'travel.css');
const WEB_CSS = read('apps', 'web', 'app', 'auth-tokens.css');
const IDP_TS = read('apps', 'api', 'src', 'cli', 'idp-tokens.ts');

const AIRBNB_PANEL = ['#1b1523', '#481e33', '#872b48', '#b08b9e', '#dcd8e0', '#f6f5f9'];
const AIRBNB_SITE = ['#2c1822', '#7c2137', '#b92847', '#f7837c', '#fcd0cd', '#fff8f5'];
const STEPS = ['900', '800', '700', '500', '300', '100'];

/** Bir kural bloğundaki `--ad: değer;` satırları. */
function vars(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const block of css.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, 'g'))) {
    for (const m of (block[1] ?? '').matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out.set(m[1] ?? '', (m[2] ?? '').trim());
  }
  return out;
}

/** `light-dark(a, b)` ve `var(--x)` çözülür; sonuç altı haneli renk. */
function resolve(v: Map<string, string>, name: string, dark: boolean): string {
  let value = v.get(name);
  assert.ok(value !== undefined, `${name} tanımlı`);
  for (let i = 0; i < 6; i++) {
    const ld = /^light-dark\((.+),\s*(.+)\)$/.exec(value);
    if (ld) value = (dark ? ld[2] : ld[1])?.trim() ?? '';
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
    if (!ref) break;
    value = v.get(ref[1] ?? '') ?? '';
  }
  assert.match(value, /^#[0-9a-f]{6}$/i, `${name}: renk`);
  return value.toLowerCase();
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

function atLeast(label: string, a: string, b: string, min: number): void {
  const ratio = contrast(a, b);
  assert.ok(ratio >= min, `${label}: ${a} / ${b} = ${ratio.toFixed(2)}, en az ${min}`);
}

test('paletler kilitli: panelde ve sitede airbnb paletleri; seçici yok', () => {
  const admin = vars(ADMIN_CSS, '.tr-auth');
  const web = vars(WEB_CSS, '.tr-auth');
  STEPS.forEach((step, i) => {
    assert.equal(admin.get(`--tr-${step}`), AIRBNB_PANEL[i], `panel --tr-${step}`);
    assert.equal(web.get(`--tr-${step}`), AIRBNB_SITE[i], `site --tr-${step}`);
  });
  for (const css of [ADMIN_CSS, WEB_CSS]) assert.ok(!css.includes('data-palette'), 'palet seçeneği kalmadı');
  const layout = ['auth-card-layout.tsx', 'auth-picture.tsx', 'preferences.tsx']
    .map((file) => read('packages', 'auth-layout', 'src', file)).join('\n');
  assert.ok(!/palette|<select/.test(layout), 'kalıpta palet seçici yok');
});

test('panelin içi giriş ekranıyla aynı palet', () => {
  const root = vars(ADMIN_CSS, ':root,\n[data-system="loopo"]');
  assert.equal(root.get('--fu-ink'), AIRBNB_PANEL[0], 'yazı');
  // Menü Loopo gibi açık (sahip 21.12.2026): sayfa zemininde, seçili öğenin simgesi ana renkte.
  assert.equal(root.get('--tr-nav-bg'), AIRBNB_PANEL[5], 'açık menü');
  assert.equal(root.get('--tr-nav-active-icon'), AIRBNB_PANEL[2], 'seçili menü simgesi');
  assert.equal(root.get('--fu-accent'), AIRBNB_PANEL[2], 'ana düğme');
  assert.equal(root.get('--fu-selected'), AIRBNB_PANEL[4], 'seçili alan');
  assert.equal(root.get('--fu-page'), AIRBNB_PANEL[5], 'sayfa zemini');
});

test('panelin içinde yeşil durum rengi yok (sahip: "yeşil kullanma")', () => {
  // Yeşil: ton 90–170 derece, doygun. "Sorun yok" rozeti sakin gri-mor.
  const green = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.15 || max !== g) return false;
    const h = (60 * ((b - r) / d + 2) + 360) % 360;
    return h >= 90 && h <= 170;
  };
  for (const scope of [':root,\n[data-system="loopo"]', '[data-theme="dark"][data-system="loopo"],\n[data-theme="dark"] [data-system="loopo"]']) {
    const v = vars(ADMIN_CSS, scope);
    for (const role of ['--fu-positive', '--fu-positive-soft', '--fu-positive-text']) {
      const value = v.get(role) ?? '';
      assert.match(value, /^#[0-9a-f]{6}$/i, `${role} tanımlı`);
      assert.ok(!green(value), `${role} yeşil olmamalı: ${value}`);
    }
  }
});

test('yerel IdP panel girişiyle aynı tonları ve rolleri taşır', () => {
  const tones = /export const tones = \[([^\]]+)\]/.exec(IDP_TS)?.[1]?.match(/#[0-9a-f]{6}/gi) ?? [];
  assert.deepEqual(tones.map((t) => t.toLowerCase()), AIRBNB_PANEL);
  const admin = vars(ADMIN_CSS, '.tr-auth');
  // IdP rollerinde tonlar şablon değişkeniyle yazılır; değişkenler çözülünce panelle aynı renk çıkmalı.
  const [ink, , primary, accent, , paper] = AIRBNB_PANEL;
  const idpCss = IDP_TS.replace(/\$\{paper\}/g, paper ?? '').replace(/\$\{ink\}/g, ink ?? '')
    .replace(/\$\{primary\}/g, primary ?? '').replace(/\$\{accent\}/g, accent ?? '');
  const idp = vars(idpCss, '.tr-auth');
  for (const role of ['surface', 'field', 'ink', 'muted', 'accent', 'accent-ink', 'line', 'error', 'soft']) {
    for (const dark of [false, true]) {
      assert.equal(resolve(idp, `--ap-${role}`, dark), resolve(admin, `--ap-${role}`, dark), `--ap-${role} (${dark ? 'koyu' : 'açık'})`);
    }
  }
});

test('giriş ekranlarında kontrast (WCAG 2.2 AA), açık ve koyu', () => {
  for (const [app, css] of [['panel', ADMIN_CSS], ['site', WEB_CSS]] as const) {
    const v = vars(css, '.tr-auth');
    for (const dark of [false, true]) {
      const c = (role: string) => resolve(v, `--ap-${role}`, dark);
      const where = `${app} ${dark ? 'koyu' : 'açık'}`;
      atLeast(`${where} yazı/zemin`, c('ink'), c('surface'), 4.5);
      atLeast(`${where} yazı/alan`, c('ink'), c('field'), 4.5);
      atLeast(`${where} yazı/üzerine gelme`, c('ink'), c('soft'), 4.5);
      atLeast(`${where} ikincil yazı/zemin`, c('muted'), c('surface'), 4.5);
      atLeast(`${where} ikincil yazı/alan`, c('muted'), c('field'), 4.5);
      atLeast(`${where} düğme yazısı`, c('accent-ink'), c('accent'), 4.5);
      atLeast(`${where} bağlantı/zemin`, c('accent'), c('surface'), 4.5);
      atLeast(`${where} hata/zemin`, c('error'), c('surface'), 4.5);
      atLeast(`${where} hata/alan`, c('error'), c('field'), 4.5);
      // Hata metni gövde yazısından gözle ayrılır (koyu temada neredeyse beyazdı; 23.12.2026).
      atLeast(`${where} hata/yazı ayrımı`, c('error'), c('ink'), 1.5);
      atLeast(`${where} alan kenarı/zemin`, c('line'), c('surface'), 3);
      atLeast(`${where} alan kenarı/alan`, c('line'), c('field'), 3);
      atLeast(`${where} odak/zemin`, c('focus'), c('surface'), 3);
    }
  }
});

test('kartlı girişte kart üstünde kontrast (WCAG 2.2 AA), panel ve site, açık ve koyu', () => {
  for (const [app, css] of [['panel', ADMIN_CSS], ['site', WEB_CSS]] as const) for (const dark of [false, true]) {
    const v = vars(css, '.tr-auth');
    const c = (role: string) => resolve(v, `--ap-${role}`, dark);
    const where = `${app} kart ${dark ? 'koyu' : 'açık'}`;
    atLeast(`${where} yazı`, c('ink'), c('card'), 4.5);
    atLeast(`${where} ikincil yazı`, c('muted'), c('card'), 4.5);
    atLeast(`${where} bağlantı`, c('accent'), c('card'), 4.5);
    atLeast(`${where} hata`, c('error'), c('card'), 4.5);
    atLeast(`${where} alan kenarı`, c('line'), c('card'), 3);
    atLeast(`${where} odak`, c('focus'), c('card'), 3);
    atLeast(`${where} marka işareti`, c('accent-ink'), c('accent'), 4.5);
  }
});

/** `rgb(r g b / a)` değerini verilen zeminin üstüne bindirir; sonuç altı haneli renk. */
function over(layer: string, backdrop: string): string {
  const m = /^rgb\((\d+) (\d+) (\d+) \/ (0?\.\d+)\)$/.exec(layer);
  assert.ok(m, `${layer}: rgb(r g b / a) biçiminde`);
  const alpha = Number(m[4]);
  return `#${[1, 2, 3].map((i) => {
    const under = parseInt(backdrop.slice(2 * i - 1, 2 * i + 1), 16);
    return Math.round(Number(m[i]) * alpha + under * (1 - alpha)).toString(16).padStart(2, '0');
  }).join('')}`;
}

test('fotoğrafın üstündeki yazı, altındaki koyu geçişle en açık fotoğrafta da okunur (WCAG 2.2 AA)', () => {
  for (const [app, css] of [['panel', ADMIN_CSS], ['site', WEB_CSS]] as const) {
    const v = vars(css, '.tr-auth');
    const scrim = v.get('--ap-scrim') ?? '';
    const alpha = Number(/\/ (0?\.\d+)\)$/.exec(scrim)?.[1]);
    assert.ok(alpha >= 0.5 && alpha <= 0.8, `${app}: geçiş fotoğrafı örtmez (${alpha})`);
    const ink = resolve(v, '--ap-photo-ink', false);
    for (const backdrop of ['#ffffff', '#f6f5f9', '#ffe9c8']) atLeast(`${app} fotoğraf yazısı, zemin ${backdrop}`, ink, over(scrim, backdrop), 4.5);
  }
});

test('panelin içinde kontrast (WCAG 2.2 AA), açık ve koyu', () => {
  const light = vars(ADMIN_CSS, ':root,\n[data-system="loopo"]');
  const darkOnly = vars(ADMIN_CSS, '[data-theme="dark"][data-system="loopo"],\n[data-theme="dark"] [data-system="loopo"]');
  const dark = new Map([...light, ...darkOnly]);
  const gradTop = (v: Map<string, string>) => /#[0-9a-f]{6}/i.exec(v.get('--fu-accent-grad') ?? '')?.[0] ?? '';
  for (const [where, v, surface] of [['açık', light, '#ffffff'], ['koyu', dark, dark.get('--fu-surface') ?? '']] as const) {
    const c = (name: string) => (v.get(name) ?? '').toLowerCase();
    atLeast(`${where} yazı/kart`, c('--fu-ink'), surface, 4.5);
    atLeast(`${where} gövde/sayfa`, c('--fu-body'), c('--fu-page'), 4.5);
    atLeast(`${where} ikincil/kart`, c('--fu-muted'), surface, 4.5);
    atLeast(`${where} ikincil/sayfa`, c('--fu-muted'), c('--fu-page'), 4.5);
    atLeast(`${where} ikincil/tablo başlığı`, c('--fu-muted'), c('--fu-sunken'), 4.5);
    atLeast(`${where} soluk/kart`, c('--fu-faint'), surface, 4.5);
    atLeast(`${where} ana düğme yazısı`, c('--fu-accent-ink'), c('--fu-accent'), 4.5);
    atLeast(`${where} ana düğme yazısı (geçişin üstü)`, c('--fu-accent-ink'), gradTop(v), 4.5);
    atLeast(`${where} vurgu yazısı/rozet`, c('--fu-accent-text'), c('--fu-accent-soft'), 4.5);
    atLeast(`${where} vurgu yazısı/kart`, c('--fu-accent-text'), surface, 4.5);
    atLeast(`${where} vurgu yazısı/sayfa`, c('--fu-accent-text'), c('--fu-page'), 4.5);
    atLeast(`${where} yazı/seçili alan`, c('--fu-ink'), c('--fu-selected'), 4.5);
    atLeast(`${where} menü yazısı`, c('--tr-nav-ink'), c('--tr-nav-bg'), 4.5);
    atLeast(`${where} menü yazısı/üzerine gelme`, c('--tr-nav-ink'), c('--tr-nav-hover'), 4.5);
    atLeast(`${where} menü başlığı`, c('--tr-nav-label'), c('--tr-nav-bg'), 4.5);
    atLeast(`${where} etkin menü yazısı`, c('--tr-nav-active-ink'), c('--tr-nav-active'), 4.5);
    atLeast(`${where} etkin menü ikonu`, c('--tr-nav-active-icon'), c('--tr-nav-active'), 3);
  }
});
