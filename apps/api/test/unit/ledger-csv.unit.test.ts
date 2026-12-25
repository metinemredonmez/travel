// Defter CSV dosyası (LED-05 AC1): Türkçe Excel biçimi, tırnak ve formül enjeksiyonu, satır etkileri ve toplam net,
// IBAN temizliği. Saf fonksiyon.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ledgerCsv, textCell, tl } from '../../src/modules/ledger/csv.js';

const A = '01938a2f-1111-7aaa-8bbb-000000000001';
const B = '01938a2f-1111-7aaa-8bbb-000000000002';
const C = '01938a2f-1111-7aaa-8bbb-000000000003';

test('tutar: kuruştan TL, ondalık virgül, binlik ayırıcı yok, eksi başta', () => {
  assert.deepEqual([tl(0), tl(5), tl(100), tl(123456), tl(-33400), tl(-1)], ['0,00', '0,05', '1,00', '1234,56', '-334,00', '-0,01']);
});

test('metin hücresi: formülle başlayan metin etkisiz; ayırıcı, tırnak ve satır sonu tırnaklanır', () => {
  assert.equal(textCell('Market'), 'Market');
  assert.equal(textCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  for (const lead of ['+', '-', '@', '\t']) assert.ok(textCell(`${lead}1`).replace(/^"/, '').startsWith(`'${lead}`), lead);
  assert.equal(textCell('Odun; kömür'), '"Odun; kömür"');
  assert.equal(textCell('a"b'), '"a""b"');
});

test('dosya: BOM, CRLF, başlık; satırlar tarih sırasıyla; üye etkileri ve toplam net sıfır; IBAN ve e-posta temizlenir; aynı ad ayrılır', () => {
  const csv = ledgerCsv(
    [
      { memberId: A, name: 'Ece' },
      { memberId: B, name: 'Mert' },
      { memberId: C, name: 'Mert' },
    ],
    [
      {
        spentOn: '2027-05-16',
        description: 'Yakıt TR33 0006 1005 1978 6457 8413 26 hesabına',
        category: 'fuel',
        amountKurus: 30000,
        payers: [{ memberId: B, amountKurus: 30000 }],
        shares: [{ memberId: A, amountKurus: 10000 }, { memberId: B, amountKurus: 10000 }, { memberId: C, amountKurus: 10000 }],
      },
      {
        spentOn: '2027-05-15',
        description: '=1+1 kahvaltı; ece@example.test',
        category: 'food',
        amountKurus: 1000,
        payers: [{ memberId: A, amountKurus: 1000 }],
        shares: [{ memberId: A, amountKurus: 500 }, { memberId: B, amountKurus: 500 }],
      },
    ],
    [{ confirmedOn: '2027-05-17', amountKurus: 500, fromMemberId: B, toMemberId: A }],
  );
  assert.ok(csv.startsWith('\uFEFF'), 'BOM');
  assert.ok(csv.endsWith('\r\n') && !/[^\r]\n/.test(csv), 'CRLF');
  const lines = csv.slice(1).split('\r\n').slice(0, -1);
  assert.equal(lines[0], 'Tarih;Tür;Açıklama;Kategori;Tutar (TL);Ödeyen / Gönderen;Alan;Ece;Mert;Mert (2)');
  assert.ok(lines[1]?.startsWith('2027-05-15;Harcama;"\'=1+1 kahvaltı; e***@e***.test";Yemek;10,00;Ece;;5,00;-5,00;'), lines[1]);
  assert.ok(lines[2]?.startsWith('2027-05-16;Harcama;Yakıt [REDACTED] hesabına;Yakıt;300,00;Mert;;-100,00;200,00;-100,00'), lines[2]);
  assert.equal(lines[3], '2027-05-17;Transfer;Onaylı transfer;;5,00;Mert;Ece;-5,00;5,00;');
  assert.equal(lines[4], 'Toplam (net);;;;;;;-100,00;200,00;-100,00');
  assert.ok(!csv.includes('0006') && !csv.includes('@example'), 'IBAN ve e-posta yok');
});

test('çok ödeyen (LED-06): ödeyen sütununda adlar ve tutarlar; etki her ödeyenin kendi tutarıyla', () => {
  const csv = ledgerCsv(
    [{ memberId: A, name: 'Ece' }, { memberId: B, name: 'Mert' }],
    [
      {
        spentOn: '2027-05-16',
        description: 'Kamp yeri',
        category: 'accommodation',
        amountKurus: 1000,
        payers: [{ memberId: B, amountKurus: 700 }, { memberId: A, amountKurus: 300 }],
        shares: [{ memberId: A, amountKurus: 500 }, { memberId: B, amountKurus: 500 }],
      },
    ],
    [],
  );
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[1], '2027-05-16;Harcama;Kamp yeri;Konaklama;10,00;Mert (7,00), Ece (3,00);;-2,00;2,00');
  assert.equal(lines[2], 'Toplam (net);;;;;;;-2,00;2,00');
});
