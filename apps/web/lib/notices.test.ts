// Bildirimin açtığı sayfa (NOT-01, U-25; G-107).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noticeHref } from './notices.ts';

const ID = '01900000-0000-7000-8000-000000000001';

test('plan bildirimi planın bölümünü, işletme bildirimi paneli açar', () => {
  assert.equal(noticeHref({ type: 'poll_opened', tripId: ID, subjectId: null }), `/planlar/${ID}/oylama`);
  assert.equal(noticeHref({ type: 'poll_opened', tripId: null, subjectId: ID }), null);
  assert.equal(noticeHref({ type: 'member_removed', tripId: ID, subjectId: null }), null);
  assert.equal(noticeHref({ type: 'business_claim', tripId: null, subjectId: ID }), `/isletme/basvuru/${ID}`);
  assert.equal(noticeHref({ type: 'business_claim', tripId: null, subjectId: null }), '/isletme');
  assert.equal(noticeHref({ type: 'business_dispute', tripId: null, subjectId: ID }), '/isletme');
  assert.equal(noticeHref({ type: 'business_access', tripId: null, subjectId: ID }), '/isletme');
  assert.equal(noticeHref({ type: 'business_change', tripId: null, subjectId: ID }), `/isletme/${ID}`);
  assert.equal(noticeHref({ type: 'business_change', tripId: null, subjectId: null }), '/isletme');
});
