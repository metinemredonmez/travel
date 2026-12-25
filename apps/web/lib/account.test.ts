// Hesap ve bildirim sayfalarının saf kuralları.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asksConsent, cleanIban, ibanLooksRight, METHOD_LABELS } from './account.ts';
import { badgeText, noticeHref } from './notices.ts';

const TRIP = '018f0000-0000-7000-8000-000000000001';
const SUBJECT = '018f0000-0000-7000-8000-000000000002';

test('bildirim ilgili bölümü açar; silinen plan ve sonuçlanan bildirim bağlantısızdır', () => {
  const href = (type: Parameters<typeof noticeHref>[0]['type'], tripId: string | null = TRIP) => noticeHref({ type, tripId, subjectId: SUBJECT });
  assert.equal(href('poll_opened'), `/planlar/${TRIP}/oylama`);
  assert.equal(href('transfer_marked_sent'), `/planlar/${TRIP}/hesaplasma`);
  assert.equal(href('expense_added'), `/planlar/${TRIP}/masraflar`);
  assert.equal(href('weather_alert'), `/planlar/${TRIP}`);
  assert.equal(href('member_merge_requested'), `/planlar/${TRIP}/uyeler?birlestir=${SUBJECT}`);
  assert.equal(noticeHref({ type: 'member_merge_requested', tripId: TRIP, subjectId: null }), `/planlar/${TRIP}/uyeler`);
  assert.equal(href('trip_deleted', null), null);
  assert.equal(href('report_reviewed'), null);
  assert.equal(href('member_removed'), null, 'plandan çıkarılan kişi planı açamaz');
  // Sunucu siteden önce yeni bir tür eklerse sayfa bozulmaz.
  assert.equal(noticeHref({ type: 'yeni_tur' as never, tripId: TRIP, subjectId: null }), null);
});

test('rozet dokuzdan sonrasını saymaz', () => {
  assert.deepEqual([1, 9, 10].map(badgeText), ['1', '9', '9+']);
});

test('izin yalnız girişli, etkin ve yanıtlamamış kişiye sorulur', () => {
  const user = { id: 'u1', status: 'active' as const, consents: { privacyNoticeVersion: 'v', analytics: false, marketingEmail: false, updatedAt: '2026-12-25T00:00:00Z' } };
  assert.equal(asksConsent(null, null), false);
  assert.equal(asksConsent(user, null), true);
  assert.equal(asksConsent(user, 'u1'), false);
  assert.equal(asksConsent(user, 'u2'), true, 'aynı tarayıcıdaki başka hesabın yanıtı sayılmaz');
  assert.equal(asksConsent({ ...user, consents: { ...user.consents, analytics: true } }, null), false);
  assert.equal(asksConsent({ ...user, status: 'pending_deletion' }, null), false);
});

test('IBAN boşluk ve küçük harfle yazılabilir; giriş yollarının adı var', () => {
  assert.equal(cleanIban(' tr33 0006 1005-1978 6457 8413 26 '), 'TR330006100519786457841326');
  assert.deepEqual(Object.values(METHOD_LABELS), ['E-posta kodu', 'Şifre', 'Google', 'Apple']);
});

test('IBAN kod istenmeden önce denetlenir: ülke, uzunluk ve kontrol basamağı', () => {
  // Bankacılık belgelerindeki örnek IBAN; gerçek bir hesap değildir.
  const sample = cleanIban('tr33 0006 1005 1978 6457 8413 26');
  assert.equal(ibanLooksRight(sample), true);
  for (const bad of [sample.slice(0, -1), `${sample.slice(0, -1)}7`, `DE${sample.slice(2)}`, `${sample}0`, '']) assert.equal(ibanLooksRight(bad), false, bad);
});
