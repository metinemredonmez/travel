import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultDisclosure, domainList, domainValue, linkTone, LINK_STATES, targetHost, trackingValue, urlProblem } from './outbound.ts';
import { outboundEn, outboundTr } from './i18n-outbound.ts';

test('alan adı: adres, büyük harf, www ve son nokta temizlenir; okunamayan null', () => {
  for (const raw of ['viator.com', ' https://www.Viator.com/tr/turlar?x=1 ', 'WWW.viator.com', 'http://viator.com:8080/', 'viator.com.']) assert.equal(domainValue(raw), 'viator.com', raw);
  assert.equal(domainValue('göl.com.tr'), 'xn--gl-fka.com.tr');
  for (const raw of ['', 'viator', 'localhost', '10.0.0.1', '[::1]', 'a b.com', 'javascript:alert(1)', 'https://']) assert.equal(domainValue(raw), null, raw);
});

test('alan adı listesi: satır, virgül ve boşluk ayırır, tekrarı atar, ilk okunamayanı söyler', () => {
  assert.deepEqual(domainList('viator.com\nhttps://www.viator.com/\n, booking.com ;'), { domains: ['viator.com', 'booking.com'], bad: null });
  assert.deepEqual(domainList('viator.com\nolmaz\nx.com'), { domains: ['viator.com'], bad: 'olmaz' });
  assert.deepEqual(domainList(' \n'), { domains: [], bad: null });
});

test('takip kodu: soru işareti ve tam bağlantı kabul; biçim dışı null', () => {
  assert.equal(trackingValue(''), '');
  assert.equal(trackingValue('  ?pid=P1&mcid=2& '), 'pid=P1&mcid=2');
  assert.equal(trackingValue('https://www.viator.com/tur/1?pid=P1&mcid=2#a'), 'pid=P1&mcid=2');
  assert.equal(trackingValue('https://www.viator.com/tur/1'), null);
  for (const raw of ['pid', 'pid=', 'pid=1 2', 'pid=<b>', 'pid=1#x', `a=${'1'.repeat(121)}`]) assert.equal(trackingValue(raw), null, raw);
});

test('adres hatası: boş, https değil, port ve kullanıcı bilgisi, kanal adresi; izinli liste sunucuda', () => {
  assert.equal(urlProblem(' '), 'required');
  for (const raw of ['http://a.com/', 'a.com', 'https://a.com:8443/', 'https://u:p@a.com/', 'javascript:alert(1)']) assert.equal(urlProblem(raw), 'https', raw);
  for (const raw of ['https://wa.me/90', 'https://www.instagram.com/x/']) assert.equal(urlProblem(raw), 'channel', raw);
  for (const raw of ['https://gol.com/', 'https://xwa.me/']) assert.equal(urlProblem(raw), null, raw);
  assert.equal(targetHost('https://WWW.Viator.com/x'), 'www.viator.com');
});

test('her durumun adı, açıklaması ve rengi var; İngilizce aynı anahtarlarla', () => {
  for (const s of LINK_STATES) {
    assert.ok(outboundTr.states[s] && outboundTr.stateHelp[s] && outboundEn.states[s] && outboundEn.stateHelp[s], s);
    assert.ok(linkTone(s));
  }
  assert.match(defaultDisclosure(' Viator '), /^Partner: Viator · /);
});
