// Denetimin kendisi çalışıyor mu: bilerek bozulan sayfada her kural ihlali bulmalı. Yoksa boş liste kanıt sayılmaz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit, calm, keyboard, reflow } from '../src/a11y.ts';
import { person } from '../src/person.ts';

test('bozulan sayfada her ihlal bulunur', async () => {
  const page = await person();
  await calm(page);
  await page.goto('/nasil-calisir');
  await page.eval("document.documentElement.dataset.theme = 'light'");
  assert.deepEqual(await audit(page), []);
  await page.eval(`(() => {
    const main = document.querySelector('main');
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.x-soluk{color:#bbb;background:#fff} .x-odak:focus{outline:none!important;box-shadow:none!important} .x-kucuk{display:inline-block;width:12px;height:12px;padding:0;min-height:0;min-width:0} .x-genis{width:900px} .x-cizgi{border:1px solid #eee!important;background:#fff!important}');
    document.adoptedStyleSheets = [sheet];
    const add = (tag, attrs = {}, text = '') => {
      const el = document.createElement(tag);
      for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
      el.textContent = text;
      main.append(el);
    };
    add('p', { class: 'x-soluk' }, 'Soluk yazı');
    add('h4', {}, 'Atlanan düzey');
    add('button', { class: 'x-odak' });
    add('img', { src: '/ikon-192.png' });
    add('input', { type: 'email', class: 'x-cizgi', 'aria-label': 'Posta' });
    add('i', { id: 'x' });
    add('i', { id: 'x' });
    add('a', { class: 'x-kucuk', href: '/a' }, 'a');
    add('a', { class: 'x-kucuk', href: '/b' }, 'b');
    add('p', { 'aria-labelledby': 'yok' }, 'x');
    add('div', { class: 'x-genis' }, 'geniş');
    add('button', { tabindex: '-1' }, 'Ulaşılmaz');
    add('nav', {}, 'x');
  })()`);
  const found = [...(await audit(page)), ...(await keyboard(page)), ...(await reflow(page))].join('\n');
  for (const rule of ['1.4.3 kontrast', '1.3.1 başlık düzeyi', '4.1.2 adı olmayan button', '1.1.1 alt yok', '1.3.5 autocomplete', '4.1.2 aynı kimlik', '2.5.8 hedef', 'aria-labelledby hedefi', '1.4.11 kontrast', '1.4.10 320', '2.4.7 odak', '1.3.1 birden çok gezinme']) {
    assert.ok(found.includes(rule), `${rule} bulunmadı:\n${found}`);
  }
});
