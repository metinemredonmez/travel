// A-23 Sağlayıcılar (ADM-18): durum, kurulum adımları, fiyatın süresi, kod listelerinin sözleşme ve worker ile eşliği.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { OfferProvider } from './api.ts';
import { providersEn, providersTr } from './i18n-providers.ts';
import { BOOKING_EVENTS, BOOKING_TONE, duration, freshPrice, HEALTH_TONE, keyProblem, missingSteps, OPERATIONS, OUTCOMES, outcomeTone, priceText, providerHealth, REFUSALS, SETUP_STEPS, whole } from './providers.ts';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const BASE: OfferProvider = {
  code: 'viator', name: 'Viator', termsUrl: 'https://example.com/', partnerId: null, partnerName: null, partnerStatus: null, enabled: false, environment: 'sandbox', dailyLimit: 500, keepMinutes: 60,
  comparison: 'unknown', aiUse: 'unknown', rightsNote: null, rightsReviewedAt: null, rightsReviewedByName: null, keySet: false, keyHint: null, version: 1, updatedByName: null, updatedAt: null,
  blockedUntil: null, lastOkAt: null, lastErrorAt: null, lastErrorCode: null, destinationsAt: null, bookingsAt: null, destinations: 0, productsActive: 0, productsInactive: 0, calls24h: 0, bookings30d: 0,
};
const OK = { keySet: true, enabled: true, blockedUntil: null, lastOkAt: '2026-12-24T11:00:00Z', lastErrorAt: null };

test('durum: anahtar, açık mı, bekleme, son sonuç sırasıyla; en yeni sonuç belirler', () => {
  assert.equal(providerHealth(BASE, NOW), 'no_key');
  assert.equal(providerHealth({ ...OK, enabled: false }, NOW), 'off');
  assert.equal(providerHealth({ ...OK, blockedUntil: '2026-12-24T12:01:00Z' }, NOW), 'waiting');
  assert.equal(providerHealth({ ...OK, blockedUntil: '2026-12-24T11:59:00Z' }, NOW), 'ok');
  assert.equal(providerHealth({ ...OK, lastErrorAt: '2026-12-24T11:30:00Z' }, NOW), 'error');
  assert.equal(providerHealth({ ...OK, lastErrorAt: '2026-12-24T10:30:00Z' }, NOW), 'ok');
  assert.equal(providerHealth({ ...OK, lastOkAt: null, lastErrorAt: '2026-12-24T10:30:00Z' }, NOW), 'error');
  assert.equal(providerHealth({ ...OK, lastOkAt: null }, NOW), 'untested');
});

test('kurulum: biten adım listeden düşer, hepsi bitince liste boş', () => {
  assert.deepEqual(missingSteps(BASE), [...SETUP_STEPS]);
  assert.deepEqual(missingSteps({ ...BASE, partnerId: 'x', rightsReviewedAt: '2026-12-24T10:00:00Z', keySet: true, enabled: true }), ['tested', 'production']);
  assert.deepEqual(missingSteps({ ...BASE, partnerId: 'x', rightsReviewedAt: '2026-12-24T10:00:00Z', keySet: true, enabled: true, lastOkAt: '2026-12-24T10:00:00Z', destinations: 4, environment: 'production' }), []);
});

test('fiyat: süresi dolan ya da hiç bakılmayan tutar gösterilmez; para birimi çevrilmez', () => {
  assert.equal(freshPrice({ fromPrice: 1250, offerExpiresAt: '2026-12-24T12:30:00Z' }, NOW), 1250);
  assert.equal(freshPrice({ fromPrice: 1250, offerExpiresAt: '2026-12-24T12:00:00Z' }, NOW), null);
  assert.equal(freshPrice({ fromPrice: 1250, offerExpiresAt: null }, NOW), null);
  assert.equal(freshPrice({ fromPrice: null, offerExpiresAt: '2026-12-24T12:30:00Z' }, NOW), null);
  assert.match(priceText(1250, 'TRY', 'tr'), /1\.250$/);
  assert.match(priceText(45.5, 'EUR', 'en'), /45\.50$/);
  assert.equal(priceText(10, null, 'tr'), '10');
  assert.equal(priceText(10, 'bozuk', 'tr'), '10');
});

test('girişler: anahtar, sınır ve süre', () => {
  for (const good of ['abcdefgh', ` ${'a'.repeat(200)} `]) assert.equal(keyProblem(good), false, good.length.toString());
  for (const bad of ['', 'kisa', 'boşluk var içinde', 'şifreliği', 'a'.repeat(201)]) assert.equal(keyProblem(bad), true, bad.slice(0, 10));
  assert.equal(whole(' 60 ', 5, 60), 60);
  for (const bad of ['4', '61', '5,5', '-5', '', '1e2']) assert.equal(whole(bad, 5, 60), null, bad);
  assert.deepEqual(duration(1590), { days: 1, hours: 2, minutes: 30 });
});

test('kodlar sözleşme ve worker ile aynı; her kodun iki dilde metni ve rengi var', () => {
  const root = join(import.meta.dirname, '..', '..', '..');
  const spec = readFileSync(join(root, 'docs/43-openapi-admin.yaml'), 'utf8');
  const listed = (schema: string): string[] => {
    const at = spec.indexOf(`    ${schema}:\n`);
    assert.notEqual(at, -1, schema);
    return (/enum: \[([^\]]+)\]/.exec(spec.slice(at, at + 400))?.[1] ?? '').split(',').map((x) => x.trim()).sort();
  };
  assert.deepEqual([...OPERATIONS].sort(), listed('ProviderOperation'));
  assert.deepEqual([...OUTCOMES].sort(), listed('ProviderOutcome'));
  assert.deepEqual([...BOOKING_EVENTS].sort(), listed('ProviderBookingEvent'));
  const gateway = readFileSync(join(root, 'apps/api/src/modules/outbound/providers/gateway.ts'), 'utf8');
  const refusals = [...(/ProviderRefusal = ([^;]+);/.exec(gateway)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((x) => x[1] ?? '');
  assert.deepEqual([...REFUSALS].sort(), [...refusals, 'stale'].sort());
  for (const m of [providersTr, providersEn]) {
    for (const code of [...REFUSALS, ...OUTCOMES.filter((x) => x !== 'ok')]) assert.ok(m.errors[code], code);
    for (const x of OUTCOMES) assert.ok(m.calls.outcomes[x] && outcomeTone(x), x);
    for (const x of BOOKING_EVENTS) assert.ok(m.bookings.events[x] && BOOKING_TONE[x], x);
    for (const x of Object.keys(HEALTH_TONE) as (keyof typeof HEALTH_TONE)[]) assert.ok(m.health[x] && m.healthHelp[x], x);
  }
});
