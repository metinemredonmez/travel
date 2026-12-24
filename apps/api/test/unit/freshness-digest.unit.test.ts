// Haftalık tazelik özeti (ADM-04 AC2): hafta anahtarı İstanbul takvimiyle, sayıların bölgelere toplanması, 4 KB sınırı ve
// ileti metni (panele bağlantı; geçersiz yük gönderilmez).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type DigestCount, freshnessDigest, weekOf } from '../../src/modules/notifications/freshness-digest.handler.js';
import { renderEmail } from '../../src/modules/notifications/templates.js';

const ctx = { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://yonetim.ornek.app' };
const row = (region_name: string, field: string, overdue: number, due_soon = 0): DigestCount => ({ region_name, field, overdue, due_soon });
const render = (payload: unknown) => renderEmail('admin_freshness_digest', '1', payload as Record<string, unknown>, {}, ctx);

test('hafta anahtarı İstanbul takvimindeki pazartesidir', () => {
  assert.equal(weekOf(new Date('2026-12-28T05:00:00Z')), '2026-12-28');
  assert.equal(weekOf(new Date('2026-12-27T20:59:00Z')), '2026-12-21', 'İstanbul’da hâlâ pazar');
  assert.equal(weekOf(new Date('2026-12-27T21:00:00Z')), '2026-12-28', 'İstanbul’da pazartesi');
  assert.equal(weekOf(new Date('2027-01-01T09:00:00Z')), '2026-12-28', 'yıl sınırı');
});

test('özet: bölge başına sayılar, çok geciken önce; kontrol yoksa ileti yok', () => {
  assert.equal(freshnessDigest([]), null);
  assert.equal(freshnessDigest([row('İğneada', 'price', 0, 0)]), null);
  const d = freshnessDigest([row('İğneada', 'license', 1), row('İğneada', 'price', 0, 4), row('Sapanca', 'contact', 2, 1), row('Sapanca', 'price', 1)]);
  assert.deepEqual(d, {
    overdue: 4, dueSoon: 5, more: 0,
    regions: [{ name: 'Sapanca', overdue: { contact: 2, price: 1 } }, { name: 'İğneada', overdue: { license: 1 } }],
  });
  // Çok bölgede yük e-posta kutusunun 4 KB sınırında kalır, kalan bölge sayıyla yazılır.
  const fields = ['license', 'price', 'season', 'pet_policy', 'contact', 'photo'];
  const many = freshnessDigest(Array.from({ length: 40 }, (_, i) => fields.map((f) => row(`Örnek Bölge ${String(i).padStart(2, '0')}`, f, 1000 + i))).flat());
  assert.deepEqual([many?.regions.length, many?.more, many?.regions[0]?.name], [20, 20, 'Örnek Bölge 39']);
  assert.ok(Buffer.byteLength(JSON.stringify(many)) < 4096);
});

test('ileti: konu, bölge satırları ve panoya bağlantı; geçersiz yük reddedilir', () => {
  const r = render({ overdue: 4, dueSoon: 5, more: 2, regions: [{ name: 'Sapanca–Kartepe', overdue: { contact: 2, pet_policy: 1 } }, { name: 'İğneada', overdue: { license: 1 } }] });
  assert.equal(r.subject, 'Tazelik özeti: 4 kontrol gecikti');
  for (const line of ['Geciken kontrol: 4', 'Önümüzdeki 14 günde günü gelecek kontrol: 5', '- Sapanca–Kartepe: 3 (iletişim 2, evcil hayvan 1)', '- İğneada: 1 (belge 1)', '- 2 bölge daha panoda', 'Tazelik panosu: https://yonetim.ornek.app/tazelik']) {
    assert.ok(r.text.split('\r\n').includes(line), `${line}\n---\n${r.text}`);
  }
  assert.ok(r.text.endsWith('\r\n') && !/[^\r]\n/.test(r.text));
  const soon = render({ overdue: 0, dueSoon: 3, more: 0, regions: [] });
  assert.equal(soon.subject, 'Tazelik özeti: 3 kontrol yaklaşıyor');
  assert.ok(!soon.text.includes('Gecikenler'));
  const good = { overdue: 1, dueSoon: 0, more: 0, regions: [{ name: 'A', overdue: { price: 1 } }] };
  for (const bad of [
    { ...good, overdue: -1 }, { ...good, dueSoon: 1.5 }, { ...good, more: '2' }, { ...good, regions: null },
    { ...good, regions: [{ name: 'A\r\nBcc: x@y', overdue: { price: 1 } }] }, { ...good, regions: [{ name: 'A', overdue: { bilinmeyen: 1 } }] },
    { ...good, regions: [{ name: 'A', overdue: {} }] }, { ...good, regions: [{ name: '', overdue: { price: 1 } }] },
  ]) assert.throws(() => render(bad), /template_data_invalid/, JSON.stringify(bad));
});
