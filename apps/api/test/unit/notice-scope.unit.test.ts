// Teslim anındaki alıcı kapsamı (D2-02, BUS-05): plan bildirimi üyelik kalmadıysa gönderilmez; günlük özetten yalnız
// üyeliği kalmayan planların bölümü çıkar; bilinmeyen kapsamlı şablon gönderilmez (fail-closed).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scopedPayload } from '../../src/modules/notifications/email-send.handler.js';

const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';

test('plan bildirimi: etkin planda aynı yük, üyelik yoksa null', () => {
  const payload = { kind: 'poll_opened', tripId: A, tripTitle: 'İğneada', body: 'x' };
  assert.equal(scopedPayload('trip_notice', payload, new Set([A])), payload);
  assert.equal(scopedPayload('trip_notice', payload, new Set([B])), null);
  assert.equal(scopedPayload('trip_notice', { kind: 'poll_opened' }, new Set([A])), null);
});

test('günlük özet: yalnız etkin planların bölümleri kalır; hiçbiri kalmazsa null; hepsi etkinse aynı yük', () => {
  const payload = { date: '17.12.2026', groups: [{ tripId: A, lines: ['a'] }, { tripId: B, lines: ['b'] }], more: 0 };
  assert.equal(scopedPayload('daily_digest', payload, new Set([A, B])), payload);
  assert.deepEqual(scopedPayload('daily_digest', payload, new Set([B])), { ...payload, groups: [{ tripId: B, lines: ['b'] }] });
  assert.equal(scopedPayload('daily_digest', payload, new Set()), null);
});

test('bilinmeyen kapsamlı şablon gönderilmez', () => {
  assert.equal(scopedPayload('otp_code', { tripId: A }, new Set([A])), null);
});
