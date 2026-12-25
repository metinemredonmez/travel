import assert from 'node:assert/strict';
import { test } from 'node:test';
import { iysActions, messageRef } from './consents.ts';
import { consentsEn, consentsTr } from './i18n-consents.ts';

const request = { requestedBy: 'a', requestedByName: 'A', requestedAt: '2026-12-25T09:00:00Z', reason: 'Yeterince uzun gerekçe' };

test('takılan karar: talep eden onaylayamaz, başkası onaylar; bekleyen karar yoksa düğme yok', () => {
  assert.deepEqual(iysActions({ needsDecision: false, voidRequest: null }, 'a'), []);
  assert.deepEqual(iysActions({ needsDecision: true, voidRequest: null }, 'a'), ['retry', 'request_void']);
  assert.deepEqual(iysActions({ needsDecision: true, voidRequest: request }, 'a'), ['retry', 'reject_void']);
  assert.deepEqual(iysActions({ needsDecision: true, voidRequest: request }, 'b'), ['approve_void', 'reject_void', 'retry']);
  assert.equal(iysActions({ needsDecision: true, voidRequest: request }, null).includes('approve_void'), true);
});

test('ileti referansı: şablon ve gün; bozuk değer gösterilmez', () => {
  assert.deepEqual(messageRef('monthly_news:2026-12-20'), { template: 'monthly_news', day: '2026-12-20' });
  for (const bad of [null, '', 'monthly_news', 'a:2026-1-2', 'X:2026-12-20']) assert.equal(messageRef(bad), null);
});

test('metinler: iki dilde aynı bildirim türleri', () => {
  assert.deepEqual(Object.keys(consentsTr.notices).sort(), Object.keys(consentsEn.notices).sort());
});
