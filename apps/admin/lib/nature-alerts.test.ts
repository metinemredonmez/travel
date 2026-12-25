// A-25 Doğa uyarıları (G-15): form okuma, durum, süzme ve sözleşmeyle eşlik.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { NatureAlert } from './api';
import { natureEn, natureTr } from './i18n-nature.ts';
import {
  filterNatureAlerts, MANUAL_KINDS, NATURE_DETAIL, NATURE_KINDS, NATURE_MAX_DAYS, NATURE_MAX_DISTRICTS, NATURE_SEVERITIES, NATURE_SOURCE, NATURE_STATES, NATURE_TITLE, NATURE_URL_MAX, type NatureAlertForm, natureForm, natureState,
  readNatureAlert,
} from './nature-alerts.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const form = (patch: Partial<NatureAlertForm> = {}): NatureAlertForm => ({
  ...natureForm(null), title: ' Ormana giriş yasağı ', startsOn: '2027-05-01', endsOn: '2027-10-30', source: 'Kırklareli Valiliği', districtIds: ['a'], ...patch,
});

test('form okunur: boşluklar kırpılır, boş açıklama ve bağlantı null gider', () => {
  const ok = readNatureAlert(form());
  assert.deepEqual(ok.issues, {});
  assert.deepEqual(ok.value, { kind: 'forest_ban', severity: 'warning', title: 'Ormana giriş yasağı', detail: null, startsOn: '2027-05-01', endsOn: '2027-10-30', source: 'Kırklareli Valiliği', sourceUrl: null, districtIds: ['a'] });
  assert.deepEqual(readNatureAlert(natureForm(null)).issues, { title: 'title', startsOn: 'date', endsOn: 'date', source: 'source', districtIds: 'districts' });
});

test('yanlış tarih, uzun süre, bozuk bağlantı ve çok ilçe gönderilmeden yakalanır', () => {
  assert.deepEqual(readNatureAlert(form({ endsOn: '2027-04-30' })).issues, { endsOn: 'order' });
  assert.deepEqual(readNatureAlert(form({ endsOn: '2027-10-31' })).issues, { endsOn: 'long' });
  for (const sourceUrl of ['http://ornek.gov.tr', 'ornek.gov.tr', 'javascript:alert(1)']) assert.deepEqual(readNatureAlert(form({ sourceUrl })).issues, { sourceUrl: 'url' }, sourceUrl);
  assert.equal(readNatureAlert(form({ sourceUrl: ' https://ornek.gov.tr/duyuru ' })).value.sourceUrl, 'https://ornek.gov.tr/duyuru');
  assert.deepEqual(readNatureAlert(form({ detail: ' a ' })).issues, { detail: 'detail' });
  assert.deepEqual(readNatureAlert(form({ districtIds: Array.from({ length: NATURE_MAX_DISTRICTS + 1 }, (_, i) => String(i)) })).issues, { districtIds: 'tooMany' });
});

test('durum: kaldırılan, süresi geçen ve yayındaki ayrı; süzgeç', () => {
  const row = (kind: NatureAlert['kind'], severity: NatureAlert['severity'], status: NatureAlert['status'], expired: boolean) => ({ kind, severity, status, expired });
  const rows = [row('forest_ban', 'critical', 'active', false), row('earthquake', 'info', 'active', true), row('road_closed', 'warning', 'cancelled', true)];
  assert.deepEqual(rows.map(natureState), ['active', 'expired', 'cancelled']);
  assert.equal(filterNatureAlerts(rows, { kind: '', severity: '', state: '' }).length, 3);
  assert.deepEqual(filterNatureAlerts(rows, { kind: 'earthquake', severity: '', state: '' }), [rows[1]]);
  assert.deepEqual(filterNatureAlerts(rows, { kind: '', severity: 'warning', state: 'cancelled' }), [rows[2]]);
  assert.deepEqual(filterNatureAlerts(rows, { kind: '', severity: 'warning', state: 'active' }), []);
});

test('sınırlar, kodlar ve metinler sözleşmeyle aynı', () => {
  type Schema = { enum?: string[]; minLength?: number; maxLength?: number; maxItems?: number; description?: string; properties?: Record<string, Schema> };
  const { components: { schemas } } = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const input = schemas.NatureAlertInput?.properties ?? {};
  for (const [key, limit] of [['title', NATURE_TITLE], ['detail', NATURE_DETAIL], ['source', NATURE_SOURCE]] as const) assert.deepEqual([input[key]?.minLength, input[key]?.maxLength], [limit.min, limit.max], key);
  assert.deepEqual([input.sourceUrl?.maxLength, input.districtIds?.maxItems], [NATURE_URL_MAX, NATURE_MAX_DISTRICTS]);
  assert.match(input.endsOn?.description ?? '', new RegExp(`en çok ${NATURE_MAX_DAYS} gün`));
  assert.deepEqual(schemas.NatureAlertKind?.enum, [...NATURE_KINDS]);
  assert.deepEqual(input.severity?.enum, [...NATURE_SEVERITIES]);
  assert.ok(!(MANUAL_KINDS as readonly string[]).includes('earthquake'), 'deprem elle girilmez');
  for (const m of [natureTr, natureEn]) {
    assert.deepEqual(Object.keys(m.kinds), [...NATURE_KINDS]);
    assert.deepEqual(Object.keys(m.severities), [...NATURE_SEVERITIES]);
    assert.deepEqual(Object.keys(m.states), [...NATURE_STATES]);
  }
});
