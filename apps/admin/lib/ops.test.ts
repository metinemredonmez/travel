// İşletim ekranlarının saf yardımcıları (A-14, A-19, A-20): zamanlama ve hata kodu metni, ölçüm boyutu, grafik ölçeği.
// Kodların arka uçla eşliği apps/api/test/contract/panel-labels.unit.test.ts içinde.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { attentionItems } from './attention.ts';
import { niceMax, percent, sparkPath } from './chart-math.ts';
import { opsEn, opsTr } from './i18n-ops.ts';
import { described, dimensionText, label, opsCodesEn, opsCodesTr, reasonText, scheduleText } from './ops-codes.ts';

test('zamanlama kalıbı okunur metne çevrilir, tanınmayan kalıp olduğu gibi kalır', () => {
  const tr = (p: string) => scheduleText(opsCodesTr, p);
  assert.equal(tr('* * * * *'), 'Her dakika');
  assert.equal(tr('*/15 * * * *'), '15 dakikada bir');
  assert.equal(tr('5 * * * *'), 'Saatte bir (:05)');
  assert.equal(tr('7,37 * * * *'), '30 dakikada bir');
  assert.equal(tr('20 */3 * * *'), '3 saatte bir (:20)');
  assert.equal(tr('0 19 * * *'), 'Her gün 19:00');
  assert.equal(tr('10 1-6 * * *'), 'Her gün 01:10–06:10, saatte bir');
  assert.equal(tr('0 8 * * 1'), 'Her pazartesi 08:00');
  assert.equal(tr('30 9 * * 0'), 'Her pazar 09:30');
  assert.equal(scheduleText(opsCodesEn, '0 19 * * *'), 'Daily at 19:00');
  assert.equal(scheduleText(opsCodesEn, '0 8 * * 1'), 'Mondays at 08:00');
  for (const odd of ['0 19 * * 1-5', '0 19 * * 7', '*/5 * * * 1', '0 0 1 * 1', '0 0 * 2 1', '0 0 1 * *', '0 0 * * * *', '1,2 * * * *', '', 'x']) assert.equal(tr(odd), odd);
});

test('hata kodu: sabit kod, sayılı kod ve bilinmeyen kod', () => {
  const tr = (c: string) => reasonText(opsCodesTr, c);
  assert.equal(tr('smtp_timeout'), 'E-posta sunucusu zamanında yanıt vermedi');
  assert.match(tr('smtp_rcpt_550'), /550/);
  assert.match(tr('sendmail_exit_67'), /67/);
  assert.match(tr('netgsm_30'), /^NetGSM .*30/);
  assert.match(tr('iletimerkezi_http_500'), /^İleti Merkezi .*500/);
  assert.equal(tr('yeni_bir_kod'), 'yeni_bir_kod');
  // Nesnenin kendi alanı olmayan ad sözlükten okunmaz.
  assert.equal(tr('constructor'), 'constructor');
  assert.equal(label(opsCodesTr.services, 'toString'), 'toString');
  assert.deepEqual(described(opsCodesTr.queues, 'yok'), { name: 'yok', what: '' });
});

test('ölçüm boyutu anahtar ve değere ayrılır', () => {
  assert.deepEqual(dimensionText(opsCodesTr, 'poll=date'), { key: 'poll', text: 'Tarih' });
  assert.deepEqual(dimensionText(opsCodesTr, 'surface=yeni'), { key: 'surface', text: 'yeni' });
  assert.equal(dimensionText(opsCodesTr, '').key, '');
});

test('grafik ölçeği: üst sınır değerin altında kalmaz, yarısı tam sayıdır', () => {
  for (const [n, top] of [[0, 2], [1, 2], [2, 2], [3, 4], [7, 8], [9, 10], [11, 20], [61, 80], [100, 100], [101, 200], [1234, 2000]] as const) assert.equal(niceMax(n), top, String(n));
  for (let n = 0; n <= 3000; n += 7) {
    assert.ok(niceMax(n) >= n);
    assert.ok(Number.isInteger(niceMax(n) / 2));
  }
  assert.equal(niceMax(Number.NaN), 2);
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(4, 0), 0);
});

test('günlük çizgi: boş seri, tek gün ve sıfırlar', () => {
  assert.equal(sparkPath([], 100, 20), '');
  assert.equal(sparkPath([5], 100, 20), 'M0.0 1.5');
  assert.equal(sparkPath([0, 0], 100, 20), 'M0.0 18.5 L100.0 18.5');
  assert.equal(sparkPath([0, 4, 2], 100, 20), 'M0.0 18.5 L50.0 1.5 L100.0 10.0');
});

test('süreler okunur yazılır; TR ve EN aynı alanları taşır', () => {
  assert.equal(opsTr.ops.ms(420), '420 ms');
  assert.equal(opsTr.ops.ms(23_500), '23,5 sn');
  assert.notEqual(opsTr.ops.duration(45), opsTr.ops.duration(3 * 3600));
  const keys = (o: object): string[] => Object.entries(o).flatMap(([k, v]) => (v !== null && typeof v === 'object' ? keys(v as object).map((x) => `${k}.${x}`) : [k]));
  assert.deepEqual(keys(opsTr).sort(), keys(opsEn).sort());
});

test('bakılması gerekenler: sorun yoksa boş, varsa önem sırasıyla; işçi durunca en üstte', () => {
  const calm = {
    generatedAt: '2026-12-24T00:00:00Z',
    reports: { open: 4, slaBreached: 0, slaDueIn24h: 1 },
    revisions: { pending: 0, oldestSubmittedAt: null },
    business: { claims: 0, changes: 0 },
    licenses: { expiringIn30Days: 0 },
    freshness: { overdue: 0 },
    jobs: { deadLast24h: 0, pausedQueues: 0, workerUp: true },
    outbox: { pending: 3, oldestSeconds: 40 },
    email: { failed: 0 },
    retention: { errorsLast24h: 0, lastOkAt: null },
    ai: { costTodayMicros: 0 },
    integrations: { failing: 0 },
    security: { importantLast24h: 0 },
  } as unknown as Parameters<typeof attentionItems>[0];
  assert.deepEqual(attentionItems(calm, ['admin']), []);
  const busy = {
    ...calm,
    reports: { ...calm.reports, slaBreached: 2 },
    jobs: { deadLast24h: 1, pausedQueues: 1, workerUp: false },
    outbox: { pending: 3, oldestSeconds: 301 },
    email: { failed: 5 },
    revisions: { pending: 2, oldestSubmittedAt: '2026-12-23T10:00:00Z' },
    business: { claims: 1, changes: 3 },
  };
  const bad = attentionItems(busy, ['admin']);
  assert.deepEqual(bad.map((i) => [i.key, i.tile, i.count]), [
    ['worker', 'jobs', 1], ['reports', 'reports', 2], ['jobs', 'jobs', 1], ['outbox', 'outbox', 3], ['email', 'email', 5], ['paused', 'jobs', 1], ['revisions', 'revisions', 2],
    ['businessClaims', 'business', 1], ['businessChanges', 'business', 3],
  ]);
  assert.deepEqual(attentionItems(busy, ['ops_editor']).filter((i) => i.tile === 'business').map((i) => i.key), ['businessChanges'], 'başvuruları göremeyen role sayısı da gösterilmez');
});

test('panelde istek atan her zamanlayıcı lib/use-refresh.ts içinden geçer (SES-03)', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = ['app', 'components', 'lib'].flatMap((d) =>
    readdirSync(join(root, d), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts')).map((f) => join(d, f)),
  );
  // Yalnız saati ilerleten zamanlayıcı serbest: istek atmaz.
  const loose = files.filter((f) => !f.endsWith('use-refresh.ts') && /setInterval\((?!\(\) => setNow\()/.test(readFileSync(join(root, f), 'utf8')));
  assert.deepEqual(loose, []);
});
