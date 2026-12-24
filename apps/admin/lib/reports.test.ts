// A-06 Bildirimler (ADM-06): kalan süre, sıradaki adım, karar kuralları; kod listelerinin ve rollerin sözleşmeyle eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { catalogTr } from './i18n-catalog.ts';
import { reportsEn, reportsTr } from './i18n-reports.ts';
import {
  addPlaces, canHandOver, CLOSED_STATUSES, countOutcomes, isOpenReport, isReleased, mustTakeDown, nextStep, NOTICE_MAX_DAYS, noteRequired, noticeTimeIssue, OPEN_STATUSES, OUTCOME_TONE, PRIORITY_TONE,
  REASON_TAB, REFERENCE_MAX, REPORT_PRIORITIES, REPORT_REASONS, REPORT_TONE, RESOLUTIONS, SLA_TONE, statusFor, subjectQuery, takeBody, TAKEDOWN_MAX, TAKEDOWN_REASONS, takedownReason, TEXT_MAX, timeLeft,
} from './reports.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const NOW = Date.parse('2026-12-24T12:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

test('kalan süre: gün, saat, dakika ve gecikme', () => {
  assert.deepEqual(timeLeft(at(192), NOW), { late: false, days: 0, hours: 3, minutes: 12 });
  assert.deepEqual(timeLeft(at(0), NOW), { late: false, days: 0, hours: 0, minutes: 0 });
  assert.deepEqual(timeLeft(at(-1), NOW), { late: true, days: 0, hours: 0, minutes: 1 });
  assert.deepEqual(timeLeft(at(-1565), NOW), { late: true, days: 1, hours: 2, minutes: 5 });
});

test('sıradaki adım: kim ne yapmalı', () => {
  const step = (status: 'open' | 'in_progress' | 'resolved' | 'rejected', assigneeAdminId: string | null) => nextStep({ status, assigneeAdminId }, 'ben');
  assert.equal(step('open', null), 'take');
  assert.equal(step('open', 'ben'), 'take');
  assert.equal(step('in_progress', 'ben'), 'work');
  assert.equal(step('in_progress', 'baska'), 'other');
  assert.equal(step('open', 'baska'), 'other');
  // Kuyruğa bırakılan bildirim yeniden alınır.
  assert.equal(step('in_progress', null), 'take');
  assert.equal(isReleased({ status: 'in_progress', assigneeAdminId: null }), true);
  assert.equal(isReleased({ status: 'in_progress', assigneeAdminId: 'ben' }), false);
  assert.equal(isReleased({ status: 'open', assigneeAdminId: null }), false);
  assert.equal(step('resolved', 'ben'), 'closed');
  assert.equal(isOpenReport({ status: 'rejected' }), false);
  assert.deepEqual(takeBody({ status: 'open', version: 3 }, 'ben'), { status: 'in_progress', assigneeAdminId: 'ben', version: 3 });
  // İşlemdeki bildirimde durum yeniden gönderilmez: sunucu "zaten üstlenildi" der.
  assert.deepEqual(takeBody({ status: 'in_progress', version: 4 }, 'ben'), { assigneeAdminId: 'ben', version: 4 });
});

test('devir: üstlenen ya da admin; moderatör başkasınınkini üçüncü kişiye veremez', () => {
  assert.equal(canHandOver({ assigneeAdminId: 'ben' }, 'ben', ['moderator']), true);
  assert.equal(canHandOver({ assigneeAdminId: 'baska' }, 'ben', ['moderator']), false);
  assert.equal(canHandOver({ assigneeAdminId: 'baska' }, 'ben', ['admin']), true);
  assert.equal(canHandOver({ assigneeAdminId: null }, undefined, ['moderator']), false);
});

test('sonuç kararı belirler; not ve yayın koşulu', () => {
  assert.deepEqual(RESOLUTIONS.map(statusFor), ['resolved', 'resolved', 'rejected', 'rejected']);
  assert.equal(noteRequired({ kind: 'user_report' }, 'data_corrected'), false);
  assert.equal(noteRequired({ kind: 'user_report' }, 'no_action'), true);
  assert.equal(noteRequired({ kind: 'official_notice' }, 'content_removed'), true);
  assert.equal(mustTakeDown({ placeStatus: 'published' }, 'content_removed'), true);
  assert.equal(mustTakeDown({ placeStatus: 'suspended' }, 'content_removed'), false);
  assert.equal(mustTakeDown({ placeStatus: 'published' }, 'no_action'), false);
});

test('süzgeç ve kaldırma nedeni', () => {
  assert.deepEqual(subjectQuery(''), {});
  assert.deepEqual(subjectQuery('official_notice'), { kind: 'official_notice' });
  assert.deepEqual(subjectQuery('price'), { reason: 'price' });
  assert.equal(takedownReason({ kind: 'official_notice', reason: null }), 'official_notice');
  assert.equal(takedownReason({ kind: 'user_report', reason: 'license' }), 'license_issue');
  assert.equal(takedownReason({ kind: 'user_report', reason: 'closed' }), 'other');
});

test('toplu seçim: yinelenen eklenmez, sınır aşılmaz; sonuç sayısı', () => {
  const place = (n: number) => ({ id: `t${n}` });
  assert.deepEqual(addPlaces([place(1)], [place(1), place(2)]), [place(1), place(2)]);
  assert.equal(addPlaces([place(0)], Array.from({ length: 150 }, (_, i) => place(i))).length, TAKEDOWN_MAX);
  assert.deepEqual(countOutcomes([{ placeId: 'a', outcome: 'suspended' }, { placeId: 'b', outcome: 'suspended' }, { placeId: 'c', outcome: 'not_found' }]), { suspended: 2, already_suspended: 0, not_published: 0, not_found: 1 });
});

test('resmî yazının geldiği an', () => {
  assert.equal(noticeTimeIssue(null, NOW), 'required');
  assert.equal(noticeTimeIssue(at(0), NOW), null);
  assert.equal(noticeTimeIssue(at(5), NOW), 'future');
  assert.equal(noticeTimeIssue(at(-NOTICE_MAX_DAYS * 1440 + 1), NOW), null);
  assert.equal(noticeTimeIssue(at(-NOTICE_MAX_DAYS * 1440 - 1), NOW), 'old');
});

test('kod listeleri ve sınırlar sözleşmeyle aynı, her kodun iki dilde adı var', () => {
  const spec = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, { properties: Record<string, { enum?: (string | null)[]; maxLength?: number; maxItems?: number }> }> } };
  const codes = (schema: string, key: string) => (spec.components.schemas[schema]?.properties[key]?.enum ?? []).filter((x) => x !== null).sort();
  const sorted = (x: readonly string[]) => [...x].sort();
  assert.deepEqual(sorted(REPORT_REASONS), codes('AdminReport', 'reason'));
  assert.deepEqual(sorted(REPORT_PRIORITIES), codes('AdminReport', 'priority'));
  assert.deepEqual(sorted(RESOLUTIONS), codes('AdminReport', 'resolution'));
  assert.deepEqual(sorted([...OPEN_STATUSES, ...CLOSED_STATUSES]), codes('AdminReport', 'status'));
  assert.deepEqual(sorted(Object.keys(SLA_TONE)), codes('AdminReport', 'slaState'));
  assert.deepEqual(sorted(TAKEDOWN_REASONS), codes('BulkTakedownInput', 'reason'));
  assert.equal(spec.components.schemas['BulkTakedownInput']?.properties['placeIds']?.maxItems, TAKEDOWN_MAX);
  assert.equal(spec.components.schemas['BulkTakedownInput']?.properties['note']?.maxLength, TEXT_MAX);
  assert.equal(spec.components.schemas['OfficialNoticeInput']?.properties['reference']?.maxLength, REFERENCE_MAX);
  for (const p of [reportsTr, reportsEn]) {
    assert.deepEqual(sorted(Object.keys(p.subjects)), sorted(['official_notice', ...REPORT_REASONS]));
    assert.deepEqual(Object.keys(p.priorities), Object.keys(PRIORITY_TONE));
    assert.deepEqual(sorted(Object.keys(p.statuses)), sorted(Object.keys(REPORT_TONE)));
    assert.deepEqual(sorted(Object.keys(p.resolutions)), sorted(RESOLUTIONS));
    assert.deepEqual(sorted(Object.keys(p.reporters)), codes('AdminReport', 'reporterKind'));
    assert.deepEqual(sorted(Object.keys(p.bulk.outcomes)), sorted(Object.keys(OUTCOME_TONE)));
  }
  for (const tab of Object.values(REASON_TAB)) assert.ok(Object.hasOwn(catalogTr.catalog.detail.tabs, tab), tab);
});
