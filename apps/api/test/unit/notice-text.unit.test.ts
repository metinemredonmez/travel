// Uygulama içi bildirim metinleri (NOT-01; PRD §11): tarih ve tutar biçimi, kısaltma ve temizleme, dil kuralı (İL-03).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dateLabel, money, snippet, TEXTS, title } from '../../src/modules/notifications/notice-text.js';

test('tarih ve tutar: Türkçe ay adları, aralık biçimleri; kuruş → gruplanmış TL', () => {
  assert.equal(dateLabel('2027-05-15', '2027-05-16'), '15–16 Mayıs');
  assert.equal(dateLabel('2027-05-30', '2027-06-01'), '30 Mayıs – 1 Haziran');
  assert.equal(dateLabel('2027-12-31', '2028-01-02'), '31 Aralık 2027 – 2 Ocak 2028');
  assert.equal(dateLabel('2027-05-15', '2027-05-15'), '15 Mayıs');
  assert.deepEqual([money(0), money(5), money(123456), money(511329), money(100000000)], ['0,00 TL', '0,05 TL', '1.234,56 TL', '5.113,29 TL', '1.000.000,00 TL']);
});

test('kısa metin: tek satır, kırpılır; IBAN ve e-posta temizlenir; boş başlık yerine "Grup planı"', () => {
  assert.equal(snippet('Odun\n  ve   kömür'), 'Odun ve kömür');
  const long = 'Market alışverişi ve odun '.repeat(5);
  assert.equal([...snippet(long)].length, 60);
  assert.ok(snippet(long).endsWith('…'));
  assert.ok(!snippet('TR33 0006 1005 1978 6457 8413 26 hesabı').includes('0006'));
  assert.ok(!snippet('ece@example.test yazdı').includes('example.test'));
  assert.equal(title('   '), 'Grup planı');
});

test('olay metinleri: anlamlı, tek satır, en çok 300 karakter; "öde", "bakiye", "cüzdan" yok', () => {
  const all = [
    TEXTS.memberJoined('Deniz'),
    TEXTS.mergeRequested('Mert', 'Mert Laptop', new Date('2027-05-15T15:00:00Z')),
    TEXTS.pollOpened('date'),
    TEXTS.pollOpened('plan'),
    TEXTS.pollClosed('date'),
    TEXTS.decisionLocked('2027-05-15', '2027-05-16', 'Göl Kenarı Bungalov'),
    TEXTS.rsvpConfirmation('2027-05-15', '2027-05-16'),
    TEXTS.decisionReopened(),
    TEXTS.placeUnpublished('Göl Kenarı Bungalov'),
    TEXTS.placeRelisted(null),
    TEXTS.expense('added', 'Deniz', 'Market', 90000),
    TEXTS.expense('updated', 'Deniz', 'Market', 90000),
    TEXTS.expense('deleted', 'Deniz', 'Market', 90000),
    TEXTS.transfer('marked_sent', 'Mert', 30000),
    TEXTS.transfer('confirmed', 'Barış', 30000),
    TEXTS.transfer('disputed', 'Barış', 30000),
    TEXTS.transfer('cancelled', 'Mert', 30000),
    TEXTS.tripOrphaned('2027-01-15'),
    TEXTS.bookingDeadline('deposit', '2027-05-08', 'Göl Kenarı Bungalov', 30),
    TEXTS.bookingDeadline('cancellation', '2027-05-10', null, null),
  ];
  for (const t of all) {
    assert.ok(t.length > 0 && t.length <= 300 && !/[\r\n]/.test(t), t);
    assert.doesNotMatch(t, /\böde|bakiye|cüzdan/i, t);
  }
  assert.equal(TEXTS.decisionLocked('2027-05-15', '2027-05-16', 'Göl Kenarı Bungalov'), 'Karar kilitlendi: 15–16 Mayıs, Göl Kenarı Bungalov.');
  assert.equal(TEXTS.expense('added', 'Deniz', 'Market', 90000), 'Deniz harcama ekledi: Market (900,00 TL).');
  assert.equal(TEXTS.transfer('marked_sent', 'Mert', 30000), 'Mert sana 300,00 TL gönderdiğini işaretledi. Aldıysan onayla.');
  assert.equal(TEXTS.tripOrphaned('2027-01-15'), 'Organizatör hesabını sildi ve planda başka kayıtlı üye yok. Plan 15 Ocak tarihinde silinecek.');
  assert.equal(TEXTS.bookingDeadline('deposit', '2027-05-08', 'Göl Kenarı Bungalov', 30), 'Göl Kenarı Bungalov için %30 kaporanın son günü 8 Mayıs. Gönderdiysen planda işaretle.');
  assert.equal(TEXTS.bookingDeadline('cancellation', '2027-05-10', null, null), 'Ücretsiz iptalin son günü 10 Mayıs. Koşulu tesisten doğrula.');
});
