// Para ve arama metni: TL yazımı kuruşa yuvarlama hatası olmadan çevrilir; arama Türkçe harf ayırmaz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { foldText } from './fold.ts';
import { formatKurus, parseTl, tlInput } from './money.ts';

test('TL metni kuruşa çevrilir', () => {
  for (const [raw, kurus] of [
    ['1250', 125_000], ['1.250', 125_000], ['1,250', 125_000], ['1250,5', 125_050], ['1.250,50', 125_050], ['1,250.50', 125_050], ['1250.05', 125_005],
    ['0', 0], ['0,01', 1], [' 3 500 TL ', 350_000], ['₺99,90', 9_990], ['1.234.567,89', 123_456_789], ['19,99', 1_999], ['1000000', 100_000_000],
    ['1 234 567,89', 123_456_789], ['3 500,5', 350_050], ['₺ 99,90', 9_990], ['99,90 ₺', 9_990], ['3\u00a0500', 350_000], ['3\u202f500 TL', 350_000],
  ] as const) assert.equal(parseTl(raw), kurus, raw);
});

test('anlaşılmayan tutar reddedilir', () => {
  for (const raw of ['', ' ', 'abc', '-5', '1,2,3', '12.50.10', '1.25,5.5', '1,2345', '12.3456', '1e3', '1250,', ',50', '1234567890']) assert.equal(parseTl(raw), null, raw);
  // Binlik ayracı olmayan boşluk: sayı birleştirilip başka bir tutara çevrilmez (D7-05).
  for (const raw of ['12 34', '1 2,50', '1250, 50', '1250 ,50', '1 23', '1234 567', '1 234.567,89', '1  234', '1 2 3', '3 500 1', 'TL', '₺']) assert.equal(parseTl(raw), null, raw);
});

test('kayıtlı her tutar alana yazılıp geri okununca aynı kalır', () => {
  for (let k = 0; k <= 200_000; k += 37) assert.equal(parseTl(tlInput(k)), k, String(k));
  // Ekranda görünen metin de aynı değere döner (iki dilde).
  for (const k of [1, 99, 100, 125_000, 125_050, 99_999_999]) for (const lang of ['tr', 'en'] as const) assert.equal(parseTl(formatKurus(k, lang)), k, `${k} ${lang}`);
  assert.equal(tlInput(null), '');
});

test('tutar iki dilin yazımıyla görünür', () => {
  assert.equal(formatKurus(125_050, 'tr'), '1.250,50 TL');
  assert.equal(formatKurus(125_050, 'en'), '1,250.50 TL');
  assert.equal(formatKurus(350_000, 'tr'), '3.500 TL');
  assert.equal(formatKurus(5, 'tr'), '0,05 TL');
});

test('arama büyük-küçük harf ve Türkçe harf ayırmaz', () => {
  for (const raw of ['İğneada', 'IĞNEADA', 'iğneada', 'igneada', 'ığneada']) assert.equal(foldText(raw), 'igneada', raw);
  assert.equal(foldText('ŞÖMİNE Çadır Gölü'), 'somine cadir golu');
});
