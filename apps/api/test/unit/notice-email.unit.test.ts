// Bildirim e-postaları (NOT-02): şablonlar (konu, bağlantı, pazarlama dışı notu), geçersiz yük reddi, günlük özet yükü
// (plan başına satır, 4 KB sınırında kalan satır sayısı).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digestPayload } from '../../src/modules/notifications/digest.handler.js';
import { renderEmail } from '../../src/modules/notifications/templates.js';

const TRIP = '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10';
const TRIP2 = '01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a11';
const ctx = { appPublicOrigin: 'https://ornek.app' };

test('anlık bildirim e-postası: konu türden ve plan adından; metin, bağlantı ve not; geçersiz yük reddedilir', () => {
  const r = renderEmail('trip_notice', '1', { kind: 'decision_locked', tripId: TRIP, tripTitle: 'İğneada kampı', body: 'Karar kilitlendi: 15–16 Mayıs.' }, {}, ctx);
  assert.equal(r.subject, 'Karar kilitlendi: İğneada kampı');
  assert.ok(r.text.includes('Karar kilitlendi: 15–16 Mayıs.') && r.text.includes(`https://ornek.app/planlar/${TRIP}`));
  assert.ok(r.text.includes('pazarlama iletisi değildir') && r.text.includes('para tutmaz ve aktarmaz'));
  assert.ok(r.text.endsWith('\r\n') && !/[^\r]\n/.test(r.text));
  for (const bad of [
    { kind: 'expense_added', tripId: TRIP, tripTitle: 'P', body: 'b' },
    { kind: 'decision_locked', tripId: 'x', tripTitle: 'P', body: 'b' },
    { kind: 'decision_locked', tripId: TRIP, tripTitle: 'P\nBcc: x@y', body: 'b' },
    { kind: 'decision_locked', tripId: TRIP, tripTitle: 'P', body: '' },
  ]) {
    assert.throws(() => renderEmail('trip_notice', '1', bad, {}, ctx), /template_data_invalid/, JSON.stringify(bad));
  }
});

test('günlük özet: plan başına satırlar ve bağlantı; boş özet yok; 4 KB sınırında kalanlar sayılır', () => {
  assert.equal(digestPayload('2027-05-15', []), null);
  const p = digestPayload('2027-05-15', [
    { trip_id: TRIP, title: 'İğneada kampı', body: 'Deniz plana katıldı.' },
    { trip_id: TRIP2, title: 'Sapanca', body: 'Ece harcama ekledi: Odun (300,00 TL).' },
    { trip_id: TRIP, title: 'İğneada kampı', body: 'Mert harcama ekledi: Market (900,00 TL).' },
    { trip_id: null, title: 'x', body: 'y' },
  ]);
  assert.deepEqual(p, {
    date: '2027-05-15',
    groups: [
      { tripId: TRIP, tripTitle: 'İğneada kampı', lines: ['Deniz plana katıldı.', 'Mert harcama ekledi: Market (900,00 TL).'] },
      { tripId: TRIP2, tripTitle: 'Sapanca', lines: ['Ece harcama ekledi: Odun (300,00 TL).'] },
    ],
    more: 0,
  });
  const r = renderEmail('daily_digest', '1', p ?? {}, {}, ctx);
  assert.ok(r.text.includes('İğneada kampı\r\n- Deniz plana katıldı.\r\n- Mert harcama ekledi: Market (900,00 TL).') && r.text.includes(`/planlar/${TRIP2}`));
  // Çok satır: yük 3,6 KB'ı aşmaz, kalanlar "N bildirim daha".
  const many = Array.from({ length: 80 }, (_, i) => ({ trip_id: TRIP, title: 'İğneada kampı', body: `Üye ${i} harcama ekledi: Çok uzun açıklamalı market alışverişi ve odun (900,00 TL).` }));
  const big = digestPayload('2027-05-15', many);
  assert.ok(big && big.more > 0 && Buffer.byteLength(JSON.stringify(big)) <= 3_600);
  assert.equal((big?.groups[0]?.lines.length ?? 0) + (big?.more ?? 0), 80);
  assert.ok(renderEmail('daily_digest', '1', big ?? {}, {}, ctx).text.includes(`Uygulamada ${big?.more} bildirim daha var.`));
});

test('hesap silme planlandı (ACC-05): İstanbul saatiyle tarih, geri alma yolu, "siz yapmadıysanız" uyarısı; geçersiz tarih reddedilir', () => {
  const r = renderEmail('account_deletion_scheduled', '1', { effectiveAt: '2027-01-15T21:30:00.000Z' }, {}, ctx);
  assert.equal(r.subject, 'Hesabınız silinecek');
  assert.ok(r.text.includes('16 Ocak 2027 00:30'), r.text);
  assert.ok(/(?:^|\s)https:\/\/ornek\.app\/giris(?:\s|$)/m.test(r.text) && r.text.includes('Bu isteği siz yapmadıysanız'));
  assert.ok(r.text.endsWith('\r\n') && !/[^\r]\n/.test(r.text));
  for (const bad of [{}, { effectiveAt: '2027-01-15' }, { effectiveAt: '2027-13-45T00:00:00Z' }, { effectiveAt: 'x\nBcc: y' }]) {
    assert.throws(() => renderEmail('account_deletion_scheduled', '1', bad, {}, ctx), /template_data_invalid/, JSON.stringify(bad));
  }
});
