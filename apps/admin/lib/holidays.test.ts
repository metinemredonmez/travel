// A-24 Tatil takvimi (G-13): form okuma, süzme ve sözleşmeyle eşlik.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Holiday } from './api';
import { dayCount, filterHolidays, HOLIDAY_KINDS, HOLIDAY_MAX_DAYS, HOLIDAY_NAME, HOLIDAY_SOURCE, type HolidayForm, holidayForm, holidayYears, readHoliday, withStart } from './holidays.ts';
import { holidaysEn, holidaysTr } from './i18n-holidays.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const yaml = createRequire(join(ROOT, 'packages', 'contract', 'package.json'))('yaml') as { parse: (s: string) => unknown };
const form = (patch: Partial<HolidayForm> = {}): HolidayForm => ({ ...holidayForm(null, 'religious'), nameTr: ' Ramazan Bayramı ', nameEn: 'Ramadan Feast', startsOn: '2027-03-09', endsOn: '2027-03-11', eveHalfDay: true, source: 'Diyanet 2027 takvimi', ...patch });

test('form okunur: boşluklar kırpılır, eksik ve ters tarih gönderilmez', () => {
  const ok = readHoliday(form());
  assert.deepEqual(ok.issues, {});
  assert.deepEqual(ok.value, { nameTr: 'Ramazan Bayramı', nameEn: 'Ramadan Feast', kind: 'religious', startsOn: '2027-03-09', endsOn: '2027-03-11', eveHalfDay: true, source: 'Diyanet 2027 takvimi' });
  assert.deepEqual(readHoliday(holidayForm(null)).issues, { nameTr: 'name', nameEn: 'name', startsOn: 'date', endsOn: 'date', source: 'source' });
  assert.deepEqual(readHoliday(form({ nameEn: ' a ', endsOn: '2027-03-08' })).issues, { nameEn: 'name', endsOn: 'order' });
  assert.deepEqual(readHoliday(form({ endsOn: '2027-03-22' })).issues, {});
  assert.deepEqual(readHoliday(form({ endsOn: '2027-03-23' })).issues, { endsOn: 'long' });
});

test('ilk gün seçilince son gün eşitlenir, kişinin uzattığı son gün korunur', () => {
  assert.deepEqual(withStart({ startsOn: '', endsOn: '' }, '2027-01-01'), { startsOn: '2027-01-01', endsOn: '2027-01-01' });
  assert.deepEqual(withStart({ startsOn: '2027-01-01', endsOn: '2027-01-01' }, '2027-01-04'), { startsOn: '2027-01-04', endsOn: '2027-01-04' });
  assert.deepEqual(withStart({ startsOn: '2027-03-09', endsOn: '2027-03-11' }, '2027-03-08'), { startsOn: '2027-03-08', endsOn: '2027-03-11' });
  assert.deepEqual(withStart({ startsOn: '2027-03-09', endsOn: '2027-03-11' }, '2027-03-20'), { startsOn: '2027-03-20', endsOn: '2027-03-20' });
  assert.equal(dayCount('2027-12-31', '2028-01-01'), 2);
});

test('yıl, tür ve durum süzgeci', () => {
  const row = (startsOn: string, kind: Holiday['kind'], status: Holiday['status']) => ({ startsOn, kind, status });
  const rows = [row('2028-01-01', 'national', 'active'), row('2027-03-09', 'religious', 'active'), row('2027-05-31', 'administrative', 'cancelled')];
  assert.deepEqual(holidayYears(rows), ['2027', '2028']);
  assert.equal(filterHolidays(rows, { year: '', kind: '', status: '' }).length, 3);
  assert.deepEqual(filterHolidays(rows, { year: '2027', kind: '', status: 'active' }), [rows[1]]);
  assert.deepEqual(filterHolidays(rows, { year: '', kind: 'administrative', status: '' }), [rows[2]]);
});

test('sınırlar, kodlar ve metinler sözleşmeyle aynı', () => {
  type Schema = { enum?: string[]; minLength?: number; maxLength?: number; description?: string; properties?: Record<string, Schema> };
  const { components: { schemas } } = yaml.parse(readFileSync(join(ROOT, 'docs', '43-openapi-admin.yaml'), 'utf8')) as { components: { schemas: Record<string, Schema> } };
  const input = schemas.HolidayInput?.properties ?? {};
  assert.deepEqual([input.nameTr?.minLength, input.nameTr?.maxLength], [HOLIDAY_NAME.min, HOLIDAY_NAME.max]);
  assert.deepEqual([input.nameEn?.minLength, input.nameEn?.maxLength], [HOLIDAY_NAME.min, HOLIDAY_NAME.max]);
  assert.deepEqual([input.source?.minLength, input.source?.maxLength], [HOLIDAY_SOURCE.min, HOLIDAY_SOURCE.max]);
  assert.match(input.endsOn?.description ?? '', new RegExp(`en çok ${HOLIDAY_MAX_DAYS} gün`));
  assert.deepEqual(schemas.HolidayKind?.enum, [...HOLIDAY_KINDS]);
  for (const m of [holidaysTr, holidaysEn]) {
    assert.deepEqual(Object.keys(m.kinds), [...HOLIDAY_KINDS]);
    assert.deepEqual(Object.keys(m.states), schemas.Holiday?.properties?.status?.enum);
  }
});
