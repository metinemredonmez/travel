// Bildirim kuyruğunun uyarı iletisi (ADM-06 AC3) ve bildiren kişiye giden sonuç metni: konu en acil kaydı söyler, bağlantı sabit
// origin'den, tesis adı yok; geçersiz yük gönderilmez.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TEXTS } from '../../src/modules/notifications/notice-text.js';
import { renderEmail } from '../../src/modules/notifications/templates.js';

const ctx = { appPublicOrigin: 'https://ornek.app', adminPublicOrigin: 'https://yonetim.ornek.app' };
const render = (payload: unknown, c = ctx) => renderEmail('admin_report_alert', '1', payload as Record<string, unknown>, {}, c);
const id = (n: number): string => `0190a000-0000-7000-8000-00000000000${n}`;
const alert = (n: number, kind: string, official = true) => ({ reportId: id(n), alert: kind, official, receivedAt: '2026-12-24T06:00:00.000Z', dueAt: '2026-12-25T06:00:00.000Z' });

test('tek kayıt: tür, durum ve son saat (İstanbul); panel bağlantısı', () => {
  const m = render({ alerts: [alert(1, 'received')], more: 0 });
  assert.equal(m.subject, 'Bildirim: Resmî yazı, yeni');
  assert.ok(m.text.startsWith(`Resmî yazı: yeni. Son saat: 25 Aralık 09:00\r\nhttps://yonetim.ornek.app/bildirimler#${id(1)}\r\n`), m.text);
  assert.equal(render({ alerts: [alert(1, 'received', false)], more: 0 }).subject, 'Bildirim: Belge sorunu, yeni');
});

test('çok kayıt: konu sayıyı ve en acil durumu söyler; sığmayanlar sayıyla', () => {
  const m = render({ alerts: [alert(1, 'warning'), alert(2, 'breached'), alert(3, 'alarm')], more: 4 });
  assert.equal(m.subject, 'Bildirim kuyruğu: 7 kayıt, en acili süresi doldu');
  assert.ok(m.text.includes('4 kayıt daha: https://yonetim.ornek.app/bildirimler\r\n'));
  assert.equal(m.text.match(/#0190a000/g)?.length, 3);
});

test('geçersiz yük ve eksik panel adresi gönderilmez', () => {
  for (const bad of [{}, { alerts: [], more: 0 }, { alerts: [alert(1, 'bilinmeyen')], more: 0 }, { alerts: [{ ...alert(1, 'alarm'), reportId: '"><a' }], more: 0 }, { alerts: [{ ...alert(1, 'alarm'), dueAt: 'yarın' }], more: 0 }, { alerts: [alert(1, 'alarm')], more: -1 }]) {
    assert.throws(() => render(bad), /template_data_invalid/);
  }
  assert.throws(() => render({ alerts: [alert(1, 'alarm')], more: 0 }, { ...ctx, adminPublicOrigin: undefined as never }), /template_origin_missing/);
});

test('sonuç metni: her karar için kısa cümle, iç not yok', () => {
  assert.equal(TEXTS.reportReviewed('content_removed'), 'Bildirimin incelendi: tesis yayından kaldırıldı. Teşekkürler.');
  assert.equal(TEXTS.reportReviewed('no_action'), 'Bildirimin incelendi: bilgi kontrol edildi, değişiklik gerekmedi. Teşekkürler.');
  assert.equal(TEXTS.reportReviewed('duplicate'), 'Bildirimin incelendi: aynı konu daha önce bildirilmişti. Teşekkürler.');
});
