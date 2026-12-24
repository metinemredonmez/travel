// Maskeleme kuralları (41 §14.2, 40 §14.8; LOG-02): olumlu ve olumsuz örnekler.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mask, maskEmail, REDACTED, scrubPersonal, scrubText } from '../../src/platform/redaction.js';

test('anahtar adına göre: sır yok, IBAN son 4, e-posta maskeli, ad ilk harf, koordinat bayrak, serbest metin özet', () => {
  const out = mask({
    status: 'published',
    version: 3,
    amountKurus: 125000,
    id: '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e',
    password: 'hunter2',
    access_token: 'abc',
    'OTP-Code': '123456',
    iban: 'TR33 0006 1005 1978 6457 8413 26',
    contactEmail: 'ayse.yilmaz@example.com',
    holderName: 'Ayşe Yılmaz',
    lat: 41.87,
    note: 'Kapıdaki anahtar saksının altında',
    nested: [{ refreshToken: 'r1', title: 'ok' }],
  }) as Record<string, unknown>;
  assert.equal(out.status, 'published');
  assert.equal(out.version, 3);
  assert.equal(out.amountKurus, 125000);
  assert.equal(out.id, '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e');
  assert.equal(out.password, REDACTED);
  assert.equal(out.access_token, REDACTED);
  assert.equal(out['OTP-Code'], REDACTED);
  assert.equal(out.iban, '****1326');
  assert.equal(out.contactEmail, 'a***@e***.com');
  assert.equal(out.holderName, 'A***');
  assert.equal(out.lat, '[COORDINATE]');
  const note = out.note as { length: number; sha256: string };
  assert.equal(note.length, 33);
  assert.match(note.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(out.nested, [{ refreshToken: REDACTED, title: 'ok' }]);
  assert.ok(!JSON.stringify(out).includes('Ayşe'), 'ad sızmaz');
  assert.ok(!JSON.stringify(out).includes('saksı'), 'serbest metin sızmaz');
});

test('değer biçimine göre: anahtar adı masum olsa da e-posta, TR IBAN ve JWT temizlenir', () => {
  const text = 'iletişim ali@example.org, hesap TR330006100519786457841326, jeton eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl';
  const out = scrubText(text);
  assert.ok(!out.includes('ali@example.org'));
  assert.ok(out.includes('a***@e***.org'));
  assert.ok(!out.includes('TR330006100519786457841326'));
  assert.ok(!out.includes('eyJhbGciOi'));
  // UUID kimlikleri uzun değer sayılıp silinmez.
  assert.equal(scrubText('01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e'), '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e');
});

test('girdi değişmez; derinlik sınırı döngüsel yapıyı keser', () => {
  const input = { password: 'x', a: { b: 1 } };
  mask(input);
  assert.equal(input.password, 'x');
  const deep: Record<string, unknown> = {};
  let cur = deep;
  for (let i = 0; i < 20; i++) {
    const next: Record<string, unknown> = {};
    cur.child = next;
    cur = next;
  }
  assert.ok(JSON.stringify(mask(deep)).includes('[TRUNCATED]'));
  assert.equal(maskEmail('bozuk'), REDACTED);
});

test('denetim gerekçesi: telefon ve e-posta silinir; belge no, tarih, tutar ve kimlik kalır (LOG-02, G-110)', () => {
  for (const phone of ['05321234567', '0532 123 45 67', '+90 (532) 123-45-67', '532 123 45 67', '0212 555 12 34', '+49 151 23456789', '90 532 123 45 67']) {
    assert.equal(scrubPersonal(`Aradım: ${phone}.`), `Aradım: ${REDACTED}.`, phone);
  }
  for (const text of ['Belge 54-0123456 ve SYN-000012', '24.12.2026 15:30, 1.250,00 TL', 'v1.36.2', '01938a2e-90aa-7b3c-8d4e-5f6a7b8c9d0e', 'Sipariş 123456789012345']) {
    assert.equal(scrubPersonal(text), text);
  }
  assert.ok(!scrubPersonal('ali@example.org').includes('ali@'));
  // Nesne içindeki metin de aynı kurala girer; `scrubText` (defter dışa aktarma, bildirim) değişmez.
  assert.deepEqual(mask({ status: 'Tel 0532 123 45 67' }), { status: `Tel ${REDACTED}` });
  assert.equal(scrubText('Tel 0532 123 45 67'), 'Tel 0532 123 45 67');
});
