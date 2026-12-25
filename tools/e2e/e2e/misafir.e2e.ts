// Hesabı olmayan kişi: arar, sonuçları listede ve haritada görür, planı açar; adres çubuğundaki sonuç kalıcıdır.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { person, PHONE, step } from '../src/person.ts';
import { tour } from '../src/tour.ts';

test('misafir: arama, liste, harita, plan', async () => {
  const page = await person(PHONE);
  await step('arama', async () => {
    await page.goto('/radar');
    await page.fill('İlçe ara', 'kadık');
    await page.click('option', /^Kadıköy/);
    await page.click('button', 'Planları göster');
    await page.at(/^\/radar\/[0-9a-f-]{36}$/, 20_000);
    assert.ok(await page.exists({ role: 'heading', name: /\[TEST\]/ }), 'sonuçta örnek tesis yok');
  });
  const search = await page.path();
  await step('harita', async () => {
    await page.click('button', 'Harita');
    assert.equal(await page.eval('location.hash'), '#harita');
    await page.click('button', /\[TEST\]/);
  });
  await step('yenileme', async () => {
    await page.goto(search);
    assert.ok(await page.exists({ role: 'heading', name: /\[TEST\]/ }), 'sayfa yenilenince sonuç kayboldu');
  });
  await step('plan', async () => {
    await page.click('link', /\[TEST\]/);
    await page.at(/^\/radar\/[0-9a-f-]{36}\/[^/]+$/);
    await page.see('Maliyet');
    assert.ok(await page.exists({ role: 'link', name: /giriş yap/i }), 'paylaşmak için giriş istenmiyor');
  });
  await tour(page, [search, `${search}#harita`, await page.path()]);
});

test('tesisler: süzgeç adreste durur, harita klavyeyle gezilir', async () => {
  const page = await person();
  await page.goto('/tesisler?gorunum=harita');
  // Yakın yerler tek işarette toplanır; Enter yaklaştırır ve işaretler ayrılır.
  for (let i = 0; i < 6 && !(await page.exists({ role: 'button', name: /\[TEST\]/ })); i++) {
    const group = (await page.tree()).find((n) => / yer bir arada/.test(n.name?.value ?? '') && n.role?.value === 'button');
    assert.ok(group?.backendDOMNodeId, 'haritada işaret yok');
    await page.send('DOM.focus', { backendNodeId: group.backendDOMNodeId });
    await page.press('Enter');
    await page.idle();
  }
  const first = (await page.tree()).find((n) => n.role?.value === 'button' && /\[TEST\]/.test(n.name?.value ?? ''));
  assert.ok(first?.backendDOMNodeId, 'haritada işaret yok');
  await page.send('DOM.focus', { backendNodeId: first.backendDOMNodeId });
  await page.press('Enter');
  await page.idle();
  await page.see('[TEST]');
  await page.goto('/tesisler?q=olmayan-bir-yer');
  await page.see(/bulamadık|bulunamadı|yok/i);
  assert.deepEqual(page.problems, []);
});

test('harita altlığı gelmese de işaret seçilir ve yeniden denenir', async () => {
  const page = await person(PHONE);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `const real = window.fetch; window.fetch = (u, i) => (String(u).includes('/harita/') && !window.__acik ? Promise.reject(new TypeError('ağ yok')) : real(u, i));` });
  await page.goto('/tesisler/01900000-0000-7000-8000-000000000f01');
  // Geniş yazı tipinde de uyarı, kaynak bağlantısının altında kalmaz.
  await page.eval(`(() => { const s = new CSSStyleSheet(); s.replaceSync('* { font-family: Verdana, "DejaVu Sans", sans-serif !important }'); document.adoptedStyleSheets = [s]; })()`);
  await page.eval(`document.querySelector('.st-map').scrollIntoView({ block: 'center' })`);
  await page.appears('button', 'Yeniden dene');
  assert.ok(await page.eval(`(() => { const r = document.querySelector('.st-pin').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.st-pin') !== null; })()`), 'işaretin üstü kapalı');
  await page.eval('window.__acik = true');
  await page.click('button', 'Yeniden dene');
  await page.until(async () => !(await page.exists({ role: 'button', name: 'Yeniden dene' })), 'harita yeniden yüklenmedi');
});

test('kapalı beta: her sayfa arama motoruna kapalıdır, haritası yayımlanmaz', async () => {
  const page = await person();
  await page.goto('/');
  const got = await page.eval<[string, number, string | null][]>(`Promise.all(['/', '/tesisler', '/bolgeler', '/sitemap.xml', '/robots.txt'].map(async (p) => { const r = await fetch(p); return [p, r.status, r.headers.get('x-robots-tag')]; }))`);
  for (const [path, status, tag] of got) {
    assert.equal(status, path === '/sitemap.xml' ? 404 : 200, path);
    assert.equal(tag, 'noindex, nofollow', path);
  }
});

test('atlama bağlantısı ve bilinmeyen adres', async () => {
  const page = await person();
  await page.goto('/');
  await page.press('Tab');
  assert.equal(await page.eval('document.activeElement.textContent.trim()'), 'İçeriğe geç');
  await page.press('Enter');
  assert.ok(await page.eval(`document.activeElement.matches('main') || document.querySelector('main').contains(document.activeElement)`), 'odak içeriğe geçmedi');
  await page.goto('/boyle-bir-sayfa-yok');
  await page.see(/bulunamadı|bulamadık/i);
});
