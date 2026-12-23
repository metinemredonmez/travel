// Sistem durumu kararları ve iş geçmişi yardımcıları (ADM-10, A-14, A-19; EXC-01, LOG-02).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { UnrecoverableError } from 'bullmq';
import { queueHealth, type QueueFacts, serviceState } from '../../src/modules/backoffice/system-health.js';
import { QUEUES } from '../../src/platform/queues.js';
import { failedOutcome, jobErrorCode, jobTrigger } from '../../src/platform/worker/job-history.js';
import { waitingDelayed } from '../../src/platform/worker/job-monitor.js';

const NOW = new Date('2026-12-23T09:30:00Z');
const ago = (s: number) => new Date(NOW.getTime() - s * 1000);
const good: QueueFacts = { capturedAt: ago(10), hasConsumer: true, paused: false, scheduled: true, nextRunAt: ago(-50), lastRunFailed: false };

test('servis durumu: nabız yok, eski, hazır değil ve hazır ayrı görünür', () => {
  assert.equal(serviceState({ readyInstances: 0, freshInstances: 0, lastSeenAt: null }), 'unknown');
  assert.equal(serviceState({ readyInstances: 0, freshInstances: 0, lastSeenAt: ago(600) }), 'down');
  assert.equal(serviceState({ readyInstances: 0, freshInstances: 1, lastSeenAt: ago(5) }), 'degraded');
  assert.equal(serviceState({ readyInstances: 1, freshInstances: 2, lastSeenAt: ago(5) }), 'up');
});

test('kuyruk sağlığı: tek değişken değişince beklenen sözcük; eski bilgi hiçbir zaman "ok" olmaz', () => {
  assert.equal(queueHealth(good, NOW), 'ok');
  assert.equal(queueHealth({ ...good, lastRunFailed: true }, NOW), 'failing');
  assert.equal(queueHealth({ ...good, nextRunAt: ago(121) }, NOW), 'late');
  assert.equal(queueHealth({ ...good, nextRunAt: ago(119) }, NOW), 'ok');
  assert.equal(queueHealth({ ...good, nextRunAt: null }, NOW), 'late');
  assert.equal(queueHealth({ ...good, scheduled: false, nextRunAt: null }, NOW), 'ok');
  assert.equal(queueHealth({ ...good, paused: true, nextRunAt: ago(600) }, NOW), 'paused');
  assert.equal(queueHealth({ ...good, hasConsumer: false, paused: true }, NOW), 'no_consumer');
  assert.equal(queueHealth({ ...good, capturedAt: ago(91), lastRunFailed: true }, NOW), 'stale');
  assert.equal(queueHealth({ ...good, capturedAt: null }, NOW), 'unknown');
});

test('iş geçmişi: tetikleyici, sonuç ve hata kodu; hata metni hiçbir zaman koda girmez', () => {
  assert.equal(jobTrigger({ id: 'manual-1', repeatJobKey: 'x' }), 'manual');
  assert.equal(jobTrigger({ id: 'repeat:x:1', repeatJobKey: 'x' }), 'schedule');
  assert.equal(jobTrigger({ id: 'abc' }), 'event');
  assert.equal(failedOutcome(new Error('x'), 1, 3), 'retry');
  assert.equal(failedOutcome(new Error('x'), 3, 3), 'dead');
  assert.equal(failedOutcome(new Error('x'), 1, undefined), 'dead');
  assert.equal(failedOutcome(new UnrecoverableError('x'), 1, 3), 'dead');
  assert.equal(jobErrorCode(Object.assign(new Error('ece@example.com reddedildi'), { code: 'smtp_timeout' })), 'smtp_timeout');
  assert.equal(jobErrorCode(new UnrecoverableError('invalid_job_data')), 'invalid_job_data');
  assert.equal(jobErrorCode(new UnrecoverableError('ece@example.com reddedildi')), 'UnrecoverableError');
  assert.equal(jobErrorCode(new Error('invalid_job_data')), 'Error');
  assert.equal(jobErrorCode(new TypeError('ece@example.com')), 'TypeError');
  assert.equal(jobErrorCode({ code: 'kod ece@example.com' }), 'kod_ece_example.com');
  assert.equal(jobErrorCode({ code: 'a'.repeat(200) }).length, 80);
  for (const v of [null, undefined, 'metin', 5, {}]) assert.equal(jobErrorCode(v), 'error');
});

test('gecikmeli iş sayısı sıradaki zamanlanmış çalışmayı içermez ve eksiye düşmez', () => {
  assert.equal(waitingDelayed(3, [NOW.getTime() + 1000], NOW.getTime()), 2);
  assert.equal(waitingDelayed(1, [NOW.getTime() - 1000], NOW.getTime()), 1);
  assert.equal(waitingDelayed(0, [NOW.getTime() + 1000], NOW.getTime()), 0);
});

test('0070 fonksiyonlarındaki deneme sınırı `email-send` kuyruğununkiyle aynı', () => {
  const sql = readFileSync(fileURLToPath(new URL('../../../../../packages/db/migrations/0070_admin_deliveries.sql', import.meta.url)), 'utf8');
  const limits = [...sql.matchAll(/attempts (?:<|>=) (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(new Set(limits), new Set([QUEUES['email-send'].attempts]));
  assert.equal(limits.length, 3);
});
