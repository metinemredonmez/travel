// AiParseResult → RadarQueryDraft deterministik eşlemesi (AI-01 AC1–AC3; 42 §5; INP-01). Her kural için olumlu ve
// olumsuz örnek: birim çevirisi, yuvarlama, varsayılan, toplam bütçe bölmesi, belirsizlikler, sınır dışı değer
// (sessiz kırpma yok, hata çipi), sözlükten kalkmış etiket, özel nitelikli veri ve kapsam dışı istek.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readParseEnvelope, type AiParseResult } from '../../src/modules/assistant/ai-parse-result.js';
import { formatDuration, mapParseResult, type ParseChip, type ParseLookups } from '../../src/modules/assistant/parse-mapping.js';

const DISTRICT = '01938a30-0000-7000-8000-000000000011';
const REGION = '01938a30-0000-7000-8000-0000000000aa';
const SAVED = '01938a30-0000-7000-8000-0000000000bb';
// Perşembe 17 Aralık 2026, 12:00 İstanbul.
const NOW = Date.parse('2026-12-17T09:00:00Z');

function base(): AiParseResult {
  return {
    timeWindow: { kind: 'unspecified', preset: null, holidayId: null, startDate: null, endDate: null, startTime: null, endTime: null, evidence: null },
    origin: { kind: 'unspecified', districtId: null, placeText: null, evidence: null },
    maxDrive: { value: null, unit: null, evidence: null },
    party: {
      total: { value: null, evidence: null },
      adults: { value: null, evidence: null },
      children: { value: null, evidence: null },
      pets: { present: false, count: null, size: null, evidence: null },
    },
    budget: { perPersonMaxTl: null, totalMaxTl: null, mode: null, evidence: null },
    stay: { type: null, nights: null, accommodationTypes: [], evidence: null },
    vibeTags: [],
    regionIds: [],
    ambiguities: [],
    notUnderstood: [],
    outOfScope: false,
  };
}

function lookups(over: Partial<ParseLookups> = {}): ParseLookups {
  return {
    now: NOW,
    districtName: 'Kadıköy',
    holiday: null,
    savedOrigins: [],
    regions: new Map([[REGION, 'Sapanca–Kartepe']]),
    tagLabels: new Map([
      ['lakeside', 'göl kenarı'],
      ['pet_friendly', 'evcil hayvan kabul'],
      ['forest', 'orman'],
    ]),
    ...over,
  };
}

const chipAt = (chips: ParseChip[], pointer: string) => chips.filter((c) => c.pointer === pointer);

test('dokümandaki örnek: Kadıköy, 2 sa, 6 kişi, kişi başı 3.000 TL, göl kenarı, köpek (42 §5, 43 örneği)', () => {
  const r = base();
  r.origin = { kind: 'district', districtId: DISTRICT, placeText: 'Kadıköy', evidence: "Kadıköy'den" };
  r.maxDrive = { value: 2, unit: 'hour', evidence: '2 saat' };
  r.party.total = { value: 6, evidence: '6 kişi' };
  r.party.pets = { present: true, count: 1, size: null, evidence: 'köpek de geliyor' };
  r.budget = { perPersonMaxTl: 3000, totalMaxTl: null, mode: null, evidence: 'kişi başı 3.000 TL' };
  r.vibeTags = [
    { tag: 'lakeside', required: false, evidence: 'göl kenarı' },
    { tag: 'pet_friendly', required: true, evidence: 'köpek de geliyor' },
  ];
  const out = mapParseResult(r, [], false, lookups());
  assert.deepEqual(out.query, {
    timeWindow: { preset: 'this_weekend' },
    origin: { districtId: DISTRICT },
    maxDriveMinutes: 120,
    party: { adults: 6, pets: { count: 1, size: 'medium' } },
    budget: { perPersonMaxKurus: 300000, mode: 'flexible' },
    vibe: {
      tags: [
        { tag: 'lakeside', required: false },
        { tag: 'pet_friendly', required: true },
      ],
    },
  });
  assert.deepEqual(
    out.chips.map((c) => [c.pointer, c.label, c.source, c.evidence, c.severity]),
    [
      ['/timeWindow', 'Bu hafta sonu', 'default', null, 'info'],
      ['/origin', 'Kadıköy', 'ai', "Kadıköy'den", 'info'],
      ['/maxDriveMinutes', '2 sa', 'ai', '2 saat', 'info'],
      ['/party/adults', '6 yetişkin', 'ai', '6 kişi', 'info'],
      ['/party/pets', '1 evcil hayvan (orta boy varsayıldı)', 'ai', 'köpek de geliyor', 'warning'],
      ['/budget', 'kişi başı ≤ 3.000 TL (esnek, varsayılan)', 'ai', 'kişi başı 3.000 TL', 'info'],
      ['/vibe/tags/0', 'göl kenarı', 'ai', 'göl kenarı', 'info'],
      ['/vibe/tags/1', 'evcil hayvan kabul (şart)', 'ai', 'köpek de geliyor', 'info'],
    ],
  );
  assert.deepEqual(out.unparsed, []);
});

test('sürüş süresi: saat × 60, 15 dk\'ya yuvarlama "~" ile; 30–240 dışı kırpılmaz, hata çipi', () => {
  const at = (value: number, unit: 'hour' | 'minute') => {
    const r = base();
    r.maxDrive = { value, unit, evidence: 'x' };
    return mapParseResult(r, [], false, lookups());
  };
  assert.equal(at(1.5, 'hour').query.maxDriveMinutes, 90);
  assert.equal(at(1.5, 'hour').chips.find((c) => c.pointer === '/maxDriveMinutes')?.label, '1 sa 30 dk');
  const odd = at(100, 'minute');
  assert.equal(odd.query.maxDriveMinutes, 105);
  assert.equal(chipAt(odd.chips, '/maxDriveMinutes')[0]?.label, '~1 sa 45 dk');
  for (const [v, u] of [
    [5, 'hour'],
    [20, 'minute'],
  ] as const) {
    const out = at(v, u);
    assert.equal(out.query.maxDriveMinutes, undefined);
    assert.equal(chipAt(out.chips, '/maxDriveMinutes')[0]?.severity, 'error');
  }
  const none = mapParseResult(base(), [], false, lookups());
  assert.equal(none.query.maxDriveMinutes, 120);
  assert.equal(chipAt(none.chips, '/maxDriveMinutes')[0]?.source, 'default');
  assert.equal(formatDuration(45), '45 dk');
});

test('kişi: yetişkin = toplam − çocuk; çıkarım işaretli; < 1 ya da > 20 hata; party_split alanları atar', () => {
  const r = base();
  r.party.total = { value: 6, evidence: '6 kişiyiz' };
  r.party.children = { value: 2, evidence: '2 çocuk' };
  const out = mapParseResult(r, [], false, lookups());
  assert.deepEqual(out.query.party, { adults: 4, children: 2 });
  assert.deepEqual(chipAt(out.chips, '/party/children').map((c) => c.label), ['2 çocuk']);

  const inferred = base();
  inferred.party.total = { value: 2, evidence: 'eşimle' };
  assert.equal(chipAt(mapParseResult(inferred, ['party.total'], false, lookups()).chips, '/party/adults')[0]?.label, '2 yetişkin (çıkarım)');

  const zero = base();
  zero.party.total = { value: 2, evidence: '2 kişi' };
  zero.party.children = { value: 2, evidence: '2 çocuk' };
  const zeroOut = mapParseResult(zero, [], false, lookups());
  assert.equal(zeroOut.query.party, undefined);
  assert.equal(chipAt(zeroOut.chips, '/party/adults').at(-1)?.severity, 'error');

  const big = base();
  big.party.total = { value: 25, evidence: '25 kişi' };
  const bigOut = mapParseResult(big, [], false, lookups());
  assert.equal(bigOut.query.party, undefined);
  assert.equal(chipAt(bigOut.chips, '/party')[0]?.severity, 'error');

  const split = base();
  split.party.total = { value: 5, evidence: '5 kişiyiz' };
  split.party.adults = { value: 4, evidence: '4 yetişkin' };
  split.ambiguities = ['party_split'];
  const splitOut = mapParseResult(split, [], false, lookups());
  assert.equal(splitOut.query.party, undefined);
  assert.equal(chipAt(splitOut.chips, '/party')[0]?.severity, 'error');

  const pets = base();
  pets.party.pets = { present: true, count: 9, size: 'small', evidence: '9 kedi' };
  const petsOut = mapParseResult(pets, [], false, lookups());
  assert.deepEqual(petsOut.query.party, { adults: 2 });
  assert.equal(chipAt(petsOut.chips, '/party/pets')[0]?.severity, 'error');
});

test('bütçe: toplam / kişi aşağı yuvarlanır; kişi sayısı yoksa bölünmez; tavan 100.000 TL; mod etiketi', () => {
  const r = base();
  r.party.total = { value: 6, evidence: '6 kişi' };
  r.budget = { perPersonMaxTl: null, totalMaxTl: 18_001, mode: 'strict', evidence: 'toplam 18 bin en fazla' };
  r.ambiguities = ['budget_basis'];
  const out = mapParseResult(r, [], false, lookups());
  assert.deepEqual(out.query.budget, { perPersonMaxKurus: 300000, mode: 'strict' });
  const c = chipAt(out.chips, '/budget')[0];
  assert.equal(c?.label, 'toplam 18.001 TL → kişi başı ≤ 3.000 TL');
  assert.equal(c?.severity, 'warning');

  const unknown = base();
  unknown.budget = { perPersonMaxTl: null, totalMaxTl: 18_000, mode: null, evidence: '18 bin' };
  const unknownOut = mapParseResult(unknown, [], false, lookups());
  assert.equal(unknownOut.query.budget, undefined);
  assert.equal(chipAt(unknownOut.chips, '/budget')[0]?.severity, 'warning');

  const huge = base();
  huge.budget = { perPersonMaxTl: 150_000, totalMaxTl: null, mode: 'flexible', evidence: '150 bin' };
  const hugeOut = mapParseResult(huge, [], false, lookups());
  assert.equal(hugeOut.query.budget, undefined);
  assert.equal(chipAt(hugeOut.chips, '/budget')[0]?.severity, 'error');

  const strict = base();
  strict.budget = { perPersonMaxTl: 2500, totalMaxTl: null, mode: 'strict', evidence: 'en fazla 2.500' };
  assert.equal(chipAt(mapParseResult(strict, [], false, lookups()).chips, '/budget')[0]?.label, 'kişi başı ≤ 2.500 TL (sıkı)');
});

test('zaman: hazır seçim, açık tarih (09:00/19:00 varsayılanı, İstanbul saati), geçmiş tarih hata, date_conflict', () => {
  const preset = base();
  preset.timeWindow = { ...preset.timeWindow, kind: 'preset', preset: 'next_weekend', evidence: 'gelecek hafta sonu' };
  assert.deepEqual(mapParseResult(preset, [], false, lookups()).query.timeWindow, { preset: 'next_weekend' });

  const dates = base();
  dates.timeWindow = { ...dates.timeWindow, kind: 'dates', startDate: '2026-12-26', endDate: '2026-12-27', startTime: '10:30', evidence: '26-27 Aralık saat 10:30' };
  const out = mapParseResult(dates, [], false, lookups());
  assert.deepEqual(out.query.timeWindow, { start: '2026-12-26T07:30:00Z', end: '2026-12-27T16:00:00Z' });
  assert.equal(chipAt(out.chips, '/timeWindow')[0]?.label, '26 Ara 10:30 – 27 Ara 19:00');
  assert.ok(!out.chips.some((c) => c.severity === 'error' && c.pointer.startsWith('/timeWindow')));

  const past = base();
  past.timeWindow = { ...past.timeWindow, kind: 'dates', startDate: '2026-12-10', endDate: '2026-12-10', evidence: '10 Aralık' };
  assert.ok(mapParseResult(past, [], false, lookups()).chips.some((c) => c.severity === 'error' && c.pointer.startsWith('/timeWindow')));

  const conflict = base();
  conflict.timeWindow = dates.timeWindow;
  conflict.ambiguities = ['date_conflict'];
  const conflictOut = mapParseResult(conflict, [], false, lookups());
  assert.deepEqual(conflictOut.query.timeWindow, { preset: 'this_weekend' });
  assert.equal(chipAt(conflictOut.chips, '/timeWindow')[0]?.severity, 'warning');
});

test('çıkış noktası: bulunamayan ilçe, origin_multiple, ev/iş eşleşmesi, konum, tek kayıt varsayılanı', () => {
  const district = base();
  district.origin = { kind: 'district', districtId: DISTRICT, placeText: null, evidence: "Kadıköy'den" };
  assert.equal(mapParseResult(district, [], false, lookups({ districtName: null })).query.origin, undefined);
  district.ambiguities = ['origin_multiple'];
  const multiple = mapParseResult(district, [], false, lookups());
  assert.equal(chipAt(multiple.chips, '/origin')[0]?.severity, 'warning');

  const work = base();
  work.origin = { kind: 'saved_work', districtId: null, placeText: null, evidence: 'işten' };
  const saved = [
    { id: '01938a30-0000-7000-8000-0000000000cc', label: 'Ev' },
    { id: SAVED, label: 'Ofis' },
  ];
  assert.deepEqual(mapParseResult(work, [], false, lookups({ savedOrigins: saved })).query.origin, { savedOriginId: SAVED });
  const noWork = mapParseResult(work, [], false, lookups({ savedOrigins: [saved[0] as { id: string; label: string }] }));
  assert.equal(noWork.query.origin, undefined);
  assert.equal(chipAt(noWork.chips, '/origin')[0]?.label, 'Kayıtlı iş adresin yok');

  const here = base();
  here.origin = { kind: 'current_location', districtId: null, placeText: null, evidence: 'buradan' };
  assert.equal(chipAt(mapParseResult(here, [], false, lookups()).chips, '/origin')[0]?.severity, 'error');

  const one = mapParseResult(base(), [], false, lookups({ savedOrigins: [{ id: SAVED, label: 'Yazlık' }] }));
  assert.deepEqual(one.query.origin, { savedOriginId: SAVED });
  assert.equal(chipAt(one.chips, '/origin')[0]?.source, 'default');
  const many = mapParseResult(base(), [], false, lookups({ savedOrigins: saved }));
  assert.equal(many.query.origin, undefined);
  assert.equal(chipAt(many.chips, '/origin')[0]?.severity, 'error');
});

test('konaklama, etiket ve bölge: tür tek başına 1 gece; günübirlik; sözlükte olmayan etiket ve bölge atılır', () => {
  const s = base();
  s.stay = { type: null, nights: null, accommodationTypes: ['bungalow', 'glamping'], evidence: null };
  const out = mapParseResult(s, [], false, lookups());
  assert.deepEqual(out.query.stay, { type: 'overnight', nights: 1, accommodationTypes: ['bungalow', 'glamping'] });
  assert.equal(chipAt(out.chips, '/stay')[0]?.label, '1 gece (varsayıldı) · bungalov, glamping');

  const day = base();
  day.stay = { type: 'day_trip', nights: null, accommodationTypes: [], evidence: 'günübirlik' };
  assert.deepEqual(mapParseResult(day, [], false, lookups()).query.stay, { type: 'day_trip' });

  const many = base();
  many.stay = { type: 'overnight', nights: 5, accommodationTypes: [], evidence: '5 gece' };
  assert.equal(mapParseResult(many, [], false, lookups()).query.stay, undefined);

  const v = base();
  v.vibeTags = [
    { tag: 'forest', required: false, evidence: 'orman' },
    { tag: 'snow', required: false, evidence: 'kar' },
    { tag: 'forest', required: true, evidence: 'mutlaka orman' },
  ];
  v.regionIds = [REGION, '01938a30-0000-7000-8000-0000000000ff'];
  const vo = mapParseResult(v, [], false, lookups());
  assert.deepEqual(vo.query.vibe, { tags: [{ tag: 'forest', required: true }] });
  assert.deepEqual(vo.query.regionIds, [REGION]);
  assert.equal(chipAt(vo.chips, '/regionIds')[0]?.label, 'Bölge: Sapanca–Kartepe');
});

test('çevrilemeyenler: özel nitelikli metin gösterilmez, mesafe desteklenmez, kapsam dışı isteğe alan yok', () => {
  const r = base();
  r.notUnderstood = [
    { text: '[SAĞLIK]', reason: 'special_category_masked' },
    { text: "Kaş'ta", reason: 'non_pilot_destination' },
    { text: 'jakuzi değil havuz', reason: 'unclear' },
  ];
  r.ambiguities = ['drive_vs_distance'];
  const out = mapParseResult(r, [], true, lookups());
  assert.deepEqual(out.unparsed, [
    { text: null, reason: 'sensitive_omitted' },
    { text: "Kaş'ta", reason: 'non_pilot_destination' },
    { text: 'jakuzi değil havuz', reason: 'not_filterable' },
    { text: 'mesafe (km)', reason: 'unsupported_filter' },
  ]);

  const oos = base();
  oos.outOfScope = true;
  oos.maxDrive = { value: 2, unit: 'hour', evidence: '2 saat' };
  oos.notUnderstood = [{ text: "Paris'e uçuş", reason: 'out_of_scope' }];
  assert.deepEqual(mapParseResult(oos, [], false, lookups()), {
    query: {},
    chips: [],
    unparsed: [{ text: "Paris'e uçuş", reason: 'out_of_scope' }],
  });
});

test('yanıt zarfı: biçime tam uyan kabul, sınır dışı ve fazlalık reddedilir', () => {
  const ok = {
    status: 'ok',
    result: base() as unknown as Record<string, unknown>,
    inferred: [],
    sensitiveOmitted: false,
    promptVersion: 'parse-1.abcdef012345',
    snapshotVersion: '0123456789abcdef',
    tagVocabularyVersion: 1,
    model: 'scripted',
    usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 1 },
  };
  assert.deepEqual(readParseEnvelope(ok)?.usage, ok.usage);
  const bad = (mut: (r: Record<string, unknown>) => void) => {
    const copy = structuredClone(ok);
    mut(copy.result);
    return readParseEnvelope(copy);
  };
  assert.equal(bad((r) => ((r.party as Record<string, unknown>).total = { value: -1, evidence: null })), null);
  assert.equal(bad((r) => ((r.budget as Record<string, unknown>).evidence = 'x'.repeat(81))), null);
  assert.equal(bad((r) => (r.vibeTags = Array.from({ length: 9 }, () => ({ tag: 'forest', required: false, evidence: 'o' })))), null);
  assert.equal(bad((r) => ((r.timeWindow as Record<string, unknown>).startDate = '26.12.2026')), null);
  assert.equal(readParseEnvelope({ ...ok, status: 'blocked' }), null);
  assert.equal(readParseEnvelope({ ...ok, tagVocabularyVersion: '1' }), null);
  // AI-03: model zorunlu ve biçimli; bozuk kullanım yok sayılır (defter rezervasyon tutarını sayar).
  assert.equal(readParseEnvelope({ ...ok, model: undefined }), null);
  assert.equal(readParseEnvelope({ ...ok, model: 'a b' }), null);
  assert.equal(readParseEnvelope({ ...ok, usage: { ...ok.usage, inputTokens: -1 } })?.usage, undefined);
  assert.equal(readParseEnvelope({ ...ok, usage: { ...ok.usage, llmCalls: 1.5 } })?.usage, undefined);
});

test('tatil (RAD-13): pencere takvimden, çipte ad ve tarih; takvimde yoksa ya da geçtiyse varsayılan hafta sonu', () => {
  const r = base();
  r.timeWindow = { ...r.timeWindow, kind: 'holiday', holidayId: REGION, evidence: 'yılbaşında' };
  const holiday = { name: 'Yılbaşı', start: Date.parse('2026-12-31T06:00:00Z'), end: Date.parse('2027-01-03T16:00:00Z') };
  const out = mapParseResult(r, [], false, lookups({ holiday }));
  assert.deepEqual(out.query.timeWindow, { start: '2026-12-31T06:00:00Z', end: '2027-01-03T16:00:00Z' });
  assert.deepEqual(chipAt(out.chips, '/timeWindow'), [
    { pointer: '/timeWindow', label: 'Yılbaşı: 31 Ara – 3 Oca', source: 'ai', evidence: 'yılbaşında', severity: 'info' },
  ]);
  const same = mapParseResult(r, [], false, lookups({ holiday: { ...holiday, start: Date.parse('2027-01-01T06:00:00Z') } }));
  assert.equal(chipAt(same.chips, '/timeWindow')[0]?.label, 'Yılbaşı: 1–3 Oca');
  const gone = mapParseResult(r, [], false, lookups());
  assert.deepEqual(gone.query.timeWindow, { preset: 'this_weekend' });
  assert.equal(chipAt(gone.chips, '/timeWindow')[0]?.source, 'default');
});
