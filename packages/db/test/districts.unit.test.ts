// İlçe dosyası doğrulaması ve kısa ad üretimi (41 §6.6; load-districts.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDistrictFile, slugify } from '../src/load-districts.ts';

const file = (districts: unknown[]) => JSON.stringify({ version: 1, districts });
const row = (extra: Record<string, unknown> = {}) => ({
  province: 'İstanbul',
  district: 'Kadıköy',
  lat: 40.99,
  lon: 29.03,
  source: 'manual',
  sourceRef: 'Merkez: ilçe belediyesi; derleyen, tarih',
  ...extra,
});

test('kısa ad: Türkçe harfler ASCII karşılığına, diğer her şey tireye', () => {
  assert.equal(slugify('İstanbul', 'Kadıköy'), 'istanbul-kadikoy');
  assert.equal(slugify('Samsun', '19 Mayıs'), 'samsun-19-mayis');
  assert.equal(slugify('Adıyaman', 'Kâhta'), 'adiyaman-kahta');
  assert.equal(slugify('IĞDIR', 'Merkez'), 'igdir-merkez');
  assert.equal(slugify('Şanlıurfa', 'Eyyübiye'), 'sanliurfa-eyyubiye');
});

test('geçerli dosya: adlar NFC ve tek boşluk; kaynak izi korunur', () => {
  const { records, errors } = parseDistrictFile(file([row({ district: '  Kadıko\u0308y  ' }), row({ province: 'Samsun', district: '19  Mayıs' })]));
  assert.deepEqual(errors, []);
  assert.equal(records.length, 2);
  assert.equal(records[0]?.district, 'Kadıköy');
  assert.equal(records[1]?.district, '19 Mayıs');
  assert.equal(records[1]?.slug, 'samsun-19-mayis');
  assert.equal(records[0]?.sourceRef, 'Merkez: ilçe belediyesi; derleyen, tarih');
});

test('hatalı satırlar satır numarasıyla bildirilir; hiçbiri yüklenmez', () => {
  const { records, errors } = parseDistrictFile(
    file([
      row(),
      row({ lat: 50 }),
      row({ district: 'K' }),
      row({ district: 'Kadıköy<script>' }),
      row({ source: 'osm' }),
      row({ district: 'Üsküdar', sourceRef: '' }),
      row({ district: 'Beşiktaş', extra: 1 }),
      row(),
    ]),
  );
  assert.equal(records.length, 0);
  assert.deepEqual(errors, [
    'Satır 2: merkez koordinatı Türkiye kutusunun dışında ya da sayı değil.',
    'Satır 2: aynı il ve ilçe dosyada iki kez var.',
    'Satır 3: ilçe adı 2–60 karakter; harf, rakam, boşluk, nokta, kesme ve tire.',
    'Satır 4: ilçe adı 2–60 karakter; harf, rakam, boşluk, nokta, kesme ve tire.',
    'Satır 5: kaynak şunlardan biri olmalı: manual, ibb_open_data, other.',
    'Satır 5: aynı il ve ilçe dosyada iki kez var.',
    'Satır 6: kaynak izi (sourceRef) zorunlu, en çok 200 karakter.',
    'Satır 7: tanımsız alan (extra).',
    'Satır 8: aynı il ve ilçe dosyada iki kez var.',
  ]);
});

test('biçim: JSON değil, sürüm yok, boş liste', () => {
  assert.deepEqual(parseDistrictFile('{').errors, ['Dosya geçerli JSON değil.']);
  assert.deepEqual(parseDistrictFile(JSON.stringify({ districts: [] })).errors, ['Beklenen biçim: { "version": 1, "districts": [...] }.']);
  assert.deepEqual(parseDistrictFile(file([])).errors, ['İlçe listesi boş.']);
});
