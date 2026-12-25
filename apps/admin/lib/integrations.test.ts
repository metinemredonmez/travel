// A-16 Entegrasyonlar (ADM-12): bölüm ve süzgeç adresi, istek aralığı, bağlantı ve ret nedeni metni, bakılması gerekenler; sözleşmeyle eşlik.
// Kodların sunucuyla eşliği: apps/api/test/contract/panel-labels.unit.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { IntegrationStatus } from './api';
import { integrationsEn, integrationsTr } from './i18n-integrations.ts';
import {
  CATEGORIES, connectionError, DECISIONS, eventName, eventReason, GROUPS, HEADLINES, INTEGRATION_TABS, isOn, MANAGE_HREF, MANAGED_IN, needsLook, NO_FILTER, readSecurityHash, SECURITY_RANGES, securityHash,
  type SecurityFilter, securityQuery, SEVERITIES, SEVERITY_TONE, STATE_TONE,
} from './integrations.ts';
import { navForPath } from './nav.ts';
import { opsCodesEn, opsCodesTr } from './ops-codes.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const ID = '01900000-0000-7000-8000-000000000001';

test('adres: süzgeç ve açık olay adreste durur, geri okunur; sondaki boş parça yazılmaz', () => {
  const f: SecurityFilter = { days: 30, category: 'payout', minSeverity: 'medium', decision: 'deny', only: { kind: 'subject', value: '0123456789abcdef' }, open: ID };
  assert.deepEqual(securityHash(f), ['30', 'payout', 'medium', 'deny', 'subject:0123456789abcdef', ID]);
  assert.deepEqual(readSecurityHash(securityHash(f)), f);
  assert.deepEqual(securityHash(NO_FILTER), []);
  assert.deepEqual(readSecurityHash([]), NO_FILTER);
  assert.deepEqual(securityHash({ ...NO_FILTER, open: ID }), ['7', '-', '-', '-', '-', ID]);
  assert.deepEqual(readSecurityHash(['7', '-', '-', '-', '-', ID]), { ...NO_FILTER, open: ID });
  assert.deepEqual(securityHash({ ...NO_FILTER, days: 1 }), ['1']);
  // Genel bakış ve bildirimdeki bağlantı.
  assert.deepEqual(readSecurityHash(['7', '-', 'high']), { ...NO_FILTER, minSeverity: 'high' });
});

test('adres: listede olmayan değer, bozuk kimlik ve serbest metin yok sayılır (INP-01)', () => {
  assert.deepEqual(readSecurityHash(['90', 'hepsi', 'yok', 'belki', 'actor:kisi@example.com', '../../x']), NO_FILTER);
  for (const only of ['subject:XYZ', 'request:a b', 'mail:a', 'actor:', `request:${'a'.repeat(65)}`]) assert.equal(readSecurityHash(['7', '-', '-', '-', only]).only, null, only);
  assert.deepEqual(readSecurityHash(['7', '-', '-', '-', 'request:req-1_a']).only, { kind: 'request', value: 'req-1_a' });
});

test('istek: ilk gün İstanbul gece yarısı, bitiş az ileride; yalnız dolu süzgeç gider ve aralık 31 günü aşmaz', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  assert.deepEqual(securityQuery(NO_FILTER, '2026-12-19', now), { from: '2026-12-18T21:00:00.000Z', to: '2026-12-25T10:01:00.000Z' });
  const q = securityQuery({ days: 30, category: 'login_failed', minSeverity: 'low', decision: 'deny', only: { kind: 'actor', value: ID } }, '2026-11-26', now);
  assert.deepEqual([q.category, q.minSeverity, q.decision, q.actorId, q.subjectKey, q.requestId], ['login_failed', 'low', 'deny', ID, undefined, undefined]);
  // En geniş hâl: günün son anında 30 gün.
  const last = securityQuery({ ...NO_FILTER, days: 30 }, '2026-11-26', new Date('2026-12-25T20:59:59Z'));
  assert.ok(Date.parse(last.to) - Date.parse(last.from) <= 31 * 86_400_000);
});

test('bağlantı hatası ve ret nedeni okunur yazılır; tanınmayan kod gizlenmez', () => {
  for (const [t, ops] of [[integrationsTr, opsCodesTr], [integrationsEn, opsCodesEn]] as const) {
    assert.equal(connectionError(t, ops, 'timeout'), t.codes['timeout']);
    assert.equal(connectionError(t, ops, 'http_503'), t.http('503'));
    assert.notEqual(connectionError(t, ops, 'sendmail_exit_75'), 'sendmail_exit_75');
    assert.notEqual(connectionError(t, ops, 'netgsm_30'), 'netgsm_30');
    assert.equal(connectionError(t, ops, 'yeni_kod'), 'yeni_kod');
    assert.equal(connectionError(t, ops, 'constructor'), 'constructor');
    assert.equal(eventReason(t, { type: 'auth.otp.failed', reasonCode: null }), null);
    assert.equal(eventReason(t, { type: 'auth.otp.failed', reasonCode: 'wrong' }), t.reasons['wrong']);
    assert.equal(eventReason(t, { type: 'auth.oidc.failed', reasonCode: 'status_exchanged' }), t.statusReason);
    assert.equal(eventReason(t, { type: 'auth.oidc.failed', reasonCode: 'status_changed' }), t.reasons['status_changed']);
    assert.equal(eventReason(t, { type: 'ratelimit.exceeded', reasonCode: 'write' }), t.limitReason('write'));
    assert.equal(eventReason(t, { type: 'auth.otp.failed', reasonCode: 'toString' }), 'toString');
    assert.equal(eventName(t, 'eski.surum'), 'eski.surum');
    assert.notEqual(eventName(t, 'ledger.payout_info.viewed'), 'ledger.payout_info.viewed');
  }
});

test('durum: hata, durma ve bilinmeyen bakılmalı; kapalı bağlantı bakılmalı sayılmaz', () => {
  const states: IntegrationStatus['state'][] = ['ok', 'failing', 'down', 'idle', 'off', 'unknown'];
  assert.deepEqual(states.filter((state) => needsLook({ state })), ['failing', 'down', 'unknown']);
  assert.deepEqual(states.filter((s) => STATE_TONE[s] === 'pos'), ['ok'], 'yalnız çalışan bağlantı olumlu renkte');
  assert.deepEqual([isOn({ mode: 'live' }), isOn({ mode: 'test' }), isOn({ mode: 'off' }), isOn({ mode: null })], [true, true, false, false]);
});

test('listeler sözleşmeyle aynı; yönetim bağlantıları menüde var olan ekrana gider', () => {
  const spec = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as {
    components: { schemas: Record<string, { enum?: unknown[]; properties?: Record<string, { enum?: unknown[] }> }> };
    paths: Record<string, Record<string, { parameters?: { name?: string; schema?: { enum?: unknown[] } }[] }>>;
  };
  const schema = (name: string) => spec.components.schemas[name]?.enum;
  assert.deepEqual([...GROUPS.flatMap((g) => g.items)].sort(), [...(schema('IntegrationId') ?? [])].sort());
  assert.deepEqual(CATEGORIES, schema('SecurityEventCategory'));
  assert.deepEqual(SEVERITIES, schema('SecuritySeverity'));
  assert.deepEqual([...DECISIONS, null], spec.components.schemas['SecurityEvent']?.properties?.['decision']?.enum);
  assert.deepEqual(spec.paths['/admin/v1/security-events/summary']?.['get']?.parameters?.find((x) => x.name === 'days')?.schema?.enum?.map(Number), [...SECURITY_RANGES]);
  assert.deepEqual(Object.keys(SEVERITY_TONE), [...SEVERITIES]);
  assert.ok(HEADLINES.every((h) => CATEGORIES.includes(h)));
  for (const target of new Set(Object.values(MANAGED_IN))) {
    const [path = '', hash] = MANAGE_HREF[target].split('#');
    assert.ok(navForPath(path) !== undefined, path);
    if (path === '/entegrasyonlar') assert.ok(INTEGRATION_TABS.some((x) => x === hash));
  }
});

test('iki dil aynı alanları taşır; metinde uzun çizgi ve boş ad yok', () => {
  const walk = (o: object, at = ''): [string, unknown][] => Object.entries(o).flatMap(([k, v]) => (v !== null && typeof v === 'object' ? walk(v as object, `${at}${k}.`) : [[`${at}${k}`, v] as [string, unknown]]));
  const [tr, en] = [walk(integrationsTr), walk(integrationsEn)];
  assert.deepEqual(tr.map(([k]) => k).sort(), en.map(([k]) => k).sort());
  for (const [k, v] of [...tr, ...en]) {
    if (typeof v !== 'string') continue;
    assert.ok(v !== '' && !v.includes('—'), k);
  }
});
