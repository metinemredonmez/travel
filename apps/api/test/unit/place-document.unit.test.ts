// Tesis taslağının saf kuralları (ADM-01, ADM-02): girdi temizliği (PRS-01, EXT-01), kaynak zorunluluğu, yayın eksikleri, fark.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bookingPolicy,
  channelValue,
  diffDocuments,
  type FieldSource,
  foldSearch,
  givenSources,
  isoDate,
  observedAt,
  petPolicy,
  placeBlockers,
  type PlaceDocument,
  placeSlug,
  readDocument,
  reconcileSources,
} from '../../src/modules/backoffice/catalog/place-document.js';
import { normalizeLicenseNumber } from '../../src/platform/text.js';
import { decisionFor } from '../../src/modules/backoffice/catalog/catalog-reads.js';
import type { FieldError } from '../../src/platform/problem.js';

const AT = '2026-12-01T09:00:00.000Z';
const src: FieldSource = { source: 'phone', observedAt: AT };
const doc = (over: Partial<PlaceDocument> = {}): PlaceDocument => ({
  name: 'Göl Kenarı', slug: 'gol-kenari', subtype: 'bungalow', districtId: 'd1', description: null, addressText: null,
  location: { lat: 40.7, lon: 30.2 }, tags: [], petPolicy: null, capacityTotal: null, water: null, bookingPolicy: null,
  sources: { '/name': src, '/location': src, '/district': src },
  units: [{ id: 'u1', name: 'Bungalov', unitType: 'bungalow', capacityAdults: 2, capacityChildren: 1, count: 4, source: src, tags: [], version: 1 }],
  experiences: [], seasons: [],
  contactChannels: [{ id: 'c1', type: 'phone', value: '+902640000000', verifiedAt: AT, version: 1 }],
  photos: [], ...over,
});
const codes = (fn: (errors: FieldError[]) => unknown): string[] => {
  const errors: FieldError[] = [];
  fn(errors);
  return errors.map((e) => `${e.pointer} ${e.code}`);
};

test('iletişim değeri tek biçime iner; tehlikeli adres reddedilir', () => {
  const ok = (type: Parameters<typeof channelValue>[0], raw: string): string => {
    const errors: FieldError[] = [];
    const v = channelValue(type, raw, '/value', errors);
    assert.deepEqual(errors, [], `${type} ${raw}`);
    return v;
  };
  assert.equal(ok('phone', '0264 000 00 00'), '+902640000000');
  assert.equal(ok('whatsapp', '+90 555 000 00 00'), '+905550000000');
  assert.equal(ok('instagram', 'https://www.instagram.com/Gol.Kenari/?hl=tr'), 'gol.kenari');
  assert.equal(ok('instagram', '@golkenari'), 'golkenari');
  assert.equal(ok('email', 'Bilgi@Example.TEST'), 'bilgi@example.test');
  assert.equal(ok('website', 'https://example.test/oda'), 'https://example.test/oda');
  for (const [type, raw] of [
    ['phone', '+49 30 000000'],
    ['website', 'http://example.test'],
    ['website', 'https://user:pw@example.test'],
    ['website', 'https://example.test:8443/'],
    ['website', 'https://127.0.0.1/'],
    ['website', 'https://good.test\\@evil.test/'],
    ['website', 'javascript:alert(1)'],
    ['instagram', 'https://evil.test/golkenari'],
    ['email', 'bozuk@'],
  ] as const) {
    assert.deepEqual(codes((e) => channelValue(type, raw, '/value', e)), ['/value format'], raw);
  }
});

test('tarihler: gelecekteki ve çok eski gözlem reddedilir; olmayan gün geçmez', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  assert.equal(observedAt('2026-12-24T14:00:00+03:00', '/x', [], now), '2026-12-24T11:00:00.000Z');
  assert.deepEqual(codes((e) => observedAt('2026-12-25T12:00:00Z', '/x', e, now)), ['/x max']);
  assert.deepEqual(codes((e) => observedAt('2020-12-25T12:00:00Z', '/x', e, now)), ['/x min']);
  assert.deepEqual(codes((e) => observedAt('2026-12-24', '/x', e, now)), ['/x format']);
  assert.deepEqual(codes((e) => isoDate('2026-02-30', '/x', e)), ['/x format']);
});

test('ad, belge no ve arama metni Türkçe harflerle tek biçime iner', () => {
  assert.equal(placeSlug('Işık Gölü Çadır & Kamp İĞNEADA'), 'isik-golu-cadir-kamp-igneada');
  assert.match(placeSlug('!!'), /^[a-z0-9-]{3,}$/);
  assert.equal(normalizeLicenseNumber(' 54-ış/ 0123 '), '54-IS-0123');
  assert.equal(normalizeLicenseNumber('--'), '');
  assert.equal(normalizeLicenseNumber(`${'-'.repeat(50_000)}54${'-'.repeat(50_000)}7${'-'.repeat(50_000)}`), '54-7');
  assert.equal(placeSlug(`--${'a'.repeat(119)} b--`), 'a'.repeat(119));
  assert.equal(foldSearch('İĞNEADA Işık'), 'igneada isik');
});

test('evcil hayvan ve kapora: tutarsız değer reddedilir, boş nesne null olur', () => {
  assert.equal(petPolicy({ allowed: null }, []), null);
  assert.deepEqual(codes((e) => petPolicy({ allowed: true, feeKurus: 1000 }, e)), ['/petPolicy/feeBasis invariant']);
  assert.deepEqual(codes((e) => petPolicy({ allowed: false, maxCount: 2 }, e)), ['/petPolicy/allowed invariant']);
  assert.equal(bookingPolicy({ depositPercent: null, depositDueDays: null, freeCancellationDays: null }), null);
});

test('değeri değişen alanın eski kaynağı düşer; bilinmeyen alan ve KTB etiketi reddedilir (ADM-01 AC2)', () => {
  const before = doc();
  const after = { ...before, name: 'Yeni Ad' };
  assert.deepEqual(Object.keys(reconcileSources(before, after, {})), ['/location', '/district']);
  assert.deepEqual(Object.keys(reconcileSources(before, after, { '/name': src })), ['/name', '/location', '/district']);
  // Boş alanın kaynağı tutulmaz.
  assert.equal(reconcileSources(before, after, { '/water': src })['/water'], undefined);
  assert.deepEqual(codes((e) => givenSources({ '/status': src }, e)), ['/sources/~1status unknown_field']);
  assert.deepEqual(codes((e) => givenSources({ '/tags': { ...src, source: 'ktb_query' } }, e)), ['/sources/~1tags/source enum']);
});

test('yayın eksikleri: gönderim ve onay aşaması ayrı (ADM-01 AC1, İL-01)', () => {
  const of = (d: PlaceDocument, state: Parameters<typeof placeBlockers>[2], clean = new Set<string>(), category: Parameters<typeof placeBlockers>[0] = 'accommodation') =>
    placeBlockers(category, d, state, clean).map((b) => `${b.stage} ${b.pointer} ${b.code}`);
  assert.deepEqual(of(doc(), { state: 'verified', live: true }), []);
  assert.deepEqual(of(doc(), { state: 'missing', live: false }), ['submit /license license_required']);
  assert.deepEqual(of(doc(), { state: 'unverified', live: false }), ['approve /license/verificationStatus license_unverified']);
  assert.deepEqual(of(doc(), { state: 'expired', live: false }), ['approve /license/verificationStatus license_expired']);
  // Yeni belge doğrulanana kadar yayındaki doğrulanmış belge geçerlidir.
  assert.deepEqual(of(doc(), { state: 'unverified', live: true }), []);
  assert.deepEqual(
    of(doc({ units: [], sources: {}, contactChannels: [], tags: ['forest'] }), { state: 'verified', live: true }),
    ['submit /name source_required', 'submit /location source_required', 'submit /district source_required', 'submit /tags source_required',
      'submit /units unit_required', 'submit /contactChannels contact_required'],
  );
  assert.deepEqual(of(doc({ units: [] }), { state: 'missing', live: false }, new Set(), 'activity'), ['submit /experiences experience_required']);
  assert.deepEqual(of(doc({ contactChannels: [{ id: 'c', type: 'email', value: 'a@b.test', verifiedAt: null, version: 1 }] }), { state: 'missing', live: false }, new Set(), 'food'),
    ['submit /contactChannels contact_unverified']);
  // Doğa noktasının işletmecisi yoktur: kanal zorunlu değil.
  assert.deepEqual(of(doc({ units: [], contactChannels: [] }), { state: 'missing', live: false }, new Set(), 'poi'), []);
  const photos = [{ mediaId: 'm1', alt: null, credit: null, sortOrder: 0 }, { mediaId: 'm2', alt: 'Göl', credit: null, sortOrder: 1 }];
  assert.deepEqual(of(doc({ photos }), { state: 'verified', live: true }, new Set(['m1'])), ['submit /photos/m1/alt photo_alt_required', 'submit /photos/m2 photo_not_ready']);
});

test('fark: alan, öğe ekleme, silme ve öğe alanı; sürüm farkta yok', () => {
  const before = doc();
  const after = doc({
    name: 'Göl Kenarı 2',
    units: [{ ...before.units[0]!, count: 6, version: 2 }, { ...before.units[0]!, id: 'u2', name: 'Çadır', version: 1 }],
    contactChannels: [],
  });
  const d = diffDocuments(before, after, { districts: new Map([['d1', 'Sapanca, Sakarya']]) });
  assert.deepEqual(d.map((x) => [x.pointer, x.label]), [
    ['/name', null], ['/units/u1/count', 'Bungalov'], ['/units/u2', 'Çadır'], ['/contactChannels/c1', '+902640000000'],
  ]);
  assert.deepEqual([d[1]?.before, d[1]?.after, d[2]?.before, d[3]?.after], [4, 6, null, null]);
  assert.deepEqual(diffDocuments(before, doc({ units: [{ ...before.units[0]!, version: 9 }] }), { districts: new Map() }), []);
  // İlk yayında her dolu alan yeni; ilçe adıyla görünür.
  const first = diffDocuments(null, before, { districts: new Map([['d1', 'Sapanca, Sakarya']]) });
  assert.equal(first.find((x) => x.pointer === '/district')?.after, 'Sapanca, Sakarya');
  assert.ok(first.every((x) => x.before === null));
});

test('jsonb anahtar sırası farklı gelse de belge aynı sayılır', () => {
  const a = readDocument(JSON.parse(JSON.stringify(doc({ petPolicy: { allowed: true, maxCount: 1, maxWeightKg: null, feeKurus: null, feeBasis: null, notes: null } }))));
  const shuffled = Object.fromEntries(Object.entries({ ...a, petPolicy: { notes: null, feeBasis: null, maxCount: 1, allowed: true, feeKurus: null, maxWeightKg: null } }).reverse());
  assert.deepEqual(JSON.stringify(readDocument(shuffled)), JSON.stringify(a));
});

test('dört göz: gönderen, taslağı değiştiren ve rolü olmayan karar veremez (BUS-01)', () => {
  const r = { status: 'pending', submitted_by_admin_id: 'a', editor_ids: ['a', 'b'] };
  assert.deepEqual(decisionFor(r, { adminId: 'c', roles: ['ops_verifier'] }), { allowed: true, reason: null });
  assert.equal(decisionFor(r, { adminId: 'a', roles: ['ops_editor', 'ops_verifier'] }).reason, 'own_submission');
  assert.equal(decisionFor(r, { adminId: 'b', roles: ['ops_verifier'] }).reason, 'own_edit');
  assert.equal(decisionFor(r, { adminId: 'c', roles: ['admin'] }).reason, 'role');
  assert.equal(decisionFor({ ...r, status: 'approved' }, { adminId: 'c', roles: ['ops_verifier'] }).reason, 'not_pending');
});
