// İşletme panelinin saf kuralları (G-107; docs/58).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Schemas } from '@travel/contract';
import { claimName, claimNote, documentReject, editable, fileProblem, sizeLabel, submitBlock, withdrawable } from './business.ts';

const doc = (state: Schemas['BusinessDocument']['state'], rejectReason: Schemas['BusinessDocument']['rejectReason'] = null): Schemas['BusinessDocument'] =>
  ({ id: '01900000-0000-7000-8000-000000000001', type: 'license', sizeBytes: 1, createdAt: '2026-12-26T00:00:00Z', state, rejectReason });

test('en az bir hazır belge olmadan ve kontrol sürerken gönderilemez', () => {
  assert.match(submitBlock({ documents: [] }) ?? '', /en az bir belge/);
  assert.match(submitBlock({ documents: [doc('rejected', 'decode_failed')] }) ?? '', /en az bir belge/);
  assert.match(submitBlock({ documents: [doc('clean'), doc('pending')] }) ?? '', /kontrol ediliyor/);
  assert.equal(submitBlock({ documents: [doc('clean'), doc('rejected', 'malware')] }), null);
});

test('durum: yalnız taslak ve eksik istenen başvuru değişir; incelemedeki geri çekilebilir', () => {
  assert.deepEqual((['draft', 'submitted', 'info_requested', 'approved', 'rejected', 'withdrawn'] as const).map((status) => [editable({ status }), withdrawable({ status })]),
    [[true, true], [false, true], [true, true], [false, false], [false, false], [false, false]]);
});

test('sahipli tesiste ve itirazda bekleme nedeni yazar; sahibin kim olduğu yazmaz', () => {
  const base = { status: 'submitted', disputed: false, appealText: null, rejectCode: null } as const;
  assert.match(claimNote({ ...base, disputed: true }), /başka biri yönetiyor.*7 gün/);
  assert.match(claimNote({ ...base, appealText: 'x' }), /başkası inceliyor/);
  assert.match(claimNote({ ...base, status: 'rejected', rejectCode: 'document_unreadable' }), /okunmuyor/);
  assert.notEqual(claimNote({ ...base, status: 'rejected' }), '');
});

test('dosya: tür, boş dosya ve boyut sunucuya gitmeden söylenir', () => {
  assert.equal(fileProblem({ type: 'image/png', size: 10 }), null);
  assert.match(fileProblem({ type: 'application/pdf', size: 10 }) ?? '', /PDF kabul edilmiyor/);
  assert.match(fileProblem({ type: 'image/png', size: 0 }) ?? '', /boş/);
  assert.match(fileProblem({ type: 'image/png', size: 10 * 1024 * 1024 + 1 }) ?? '', /10 MB/);
  assert.equal(documentReject(doc('rejected', 'too_large')), 'Dosya çok büyük.');
  assert.deepEqual([sizeLabel(300), sizeLabel(204_800), sizeLabel(1_572_864)], ['1 KB', '200 KB', '1,5 MB']);
});

test('tesisin adı kaydından, listede olmayanda öneriden gelir', () => {
  assert.equal(claimName({ placeName: 'Çam Kamp', proposed: null }), 'Çam Kamp');
  assert.equal(claimName({ placeName: null, proposed: { name: 'Göl Evi', category: 'accommodation', districtId: 'x' } }), 'Göl Evi');
});
