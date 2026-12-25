// Arama motorlarına açık sayfalar (G-65, ACC-03 AC4): kapalı liste, bayrak ve kalıcı adres.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOpenPath, openPage, placeType, robotsText, sitemapXml } from './seo.ts';

const ID = '01900000-0000-7000-8000-000000000f01';

test('yalnız tanıtım, bölge ve tesis sayfaları açılabilir; kişiye özel ve süzgeçli adresler asla', () => {
  for (const p of ['/', '/nasil-calisir', '/bolgeler', '/bolgeler/sapanca-kartepe', '/tesisler', `/tesisler/${ID}`]) assert.ok(isOpenPath(p), p);
  for (const p of ['/radar', `/radar/${ID}`, '/planlar', `/planlar/${ID}/masraf`, `/p/${ID}`, '/j/kod', '/borc', '/hesap', '/giris', '/bildirimler', '/bekleme-listesi', '/aydinlatma', '/hizmet-disi', '/bolgeler/a/b', '/bolgeler/A', `/tesisler/${ID}/x`, '/tesisler/abc', '//tesisler', '/tesisler/']) assert.ok(!isOpenPath(p), p);
  assert.ok(!isOpenPath('/tesisler', '?q=x'));
  assert.ok(isOpenPath('/tesisler', '?') && isOpenPath('/tesisler', ''));
});

test('sayfa bilgisi: bayrak kapalı ya da bilinmiyorsa kapalı; kalıcı adres ve görsel sitenin kendi adresinden', () => {
  const page = { path: '/bolgeler/x', title: 'X hafta sonu planı', description: 'a'.repeat(300) };
  const site = { searchIndex: true, siteOrigin: 'https://example.test' };
  const open = openPage(site, page);
  assert.deepEqual([open.title, open.robots, open.alternates?.canonical], ['X hafta sonu planı — birezerve', { index: true, follow: true }, 'https://example.test/bolgeler/x']);
  assert.equal(open.description?.length, 158);
  assert.deepEqual((open.openGraph as { images: string[] }).images, ['https://example.test/kapak.png']);
  assert.deepEqual((openPage(site, { ...page, image: '/v1/photos/1/large' }).openGraph as { images: string[] }).images, ['https://example.test/v1/photos/1/large']);
  assert.deepEqual(openPage({ ...site, searchIndex: false }, page).robots, { index: false, follow: false });
  assert.deepEqual(openPage(site, { ...page, query: true }).robots, { index: false, follow: false });
  const unknown = openPage(null, page);
  assert.deepEqual([unknown.robots, unknown.alternates], [{ index: false, follow: false }, undefined]);
});

test('robots.txt sayfaları kapatmaz, yalnız API ve yönlendirmeyi; site haritası yalnız bayrak açıkken', () => {
  assert.equal(robotsText(null), 'User-agent: *\nDisallow: /v1/\nDisallow: /r/\n');
  assert.match(robotsText('https://example.test'), /\nSitemap: https:\/\/example\.test\/sitemap\.xml\n$/);
});

test('site haritası tam adres yazar ve özel karakterleri kaçırır', () => {
  const xml = sitemapXml('https://example.test', ['/', '/a?b=1&c=<2>']);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<loc>https:\/\/example\.test\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/example\.test\/a\?b=1&#38;c=&#60;2&#62;<\/loc>/);
});

test('yer türü: kamp, konaklama, yeme içme, gezilecek yer', () => {
  assert.deepEqual([['accommodation', 'campsite'], ['accommodation', 'bungalow'], ['food', 'cafe'], ['activity', 'atv'], ['poi', null]].map(([category, subtype]) => placeType({ category: category as string, subtype: subtype ?? null }).split('/').at(-1)),
    ['Campground', 'LodgingBusiness', 'FoodEstablishment', 'TouristAttraction', 'TouristAttraction']);
});
