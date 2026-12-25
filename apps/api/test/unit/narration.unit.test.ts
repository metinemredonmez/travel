// Plan anlatımı, veritabanısız (PRD AI-02 AC1–AC4, AI-03 AC2–AC4; 42 §6 R1–R4, §13 devre kesici, §14; 43-api §8;
// AI-01, AI-02, AI-03, ARC-05, EXC-01, SES-04, API-05): olgular değer ve ad taşımaz; biçimlendirici ve çıkarıcı
// gidiş-dönüşte aynı değeri verir; tek uyumsuz sayı, yasak sözcük ya da bilinmeyen yer tutucu anlatımı şablona
// düşürür; tekrar, önbellek, iptal, oturum sonu ve devre kesici.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { Schemas } from '@travel/contract';
import { AiServiceUnavailable, type AiServiceClient, type AiUsage, type BudgetReservation } from '../../src/modules/assistant/ai-client.js';
import {
  buildNarration,
  checkRendered,
  extractNumbers,
  readNarrateEnvelope,
  renderSentence,
  sourceNumbers,
  templateSpans,
  TERMS,
  weatherClass,
} from '../../src/modules/assistant/narration.js';
import {
  AI_CUTOFF_MS,
  type NarrationEventName,
  type NarrationStream,
  PlanNarrator,
  STREAM_MAX_MS,
} from '../../src/modules/assistant/narrator.js';
import { NarrationBreaker } from '../../src/modules/assistant/narration-breaker.js';
import type { CatalogRadarReads } from '../../src/modules/catalog/index.js';
import type { RadarNarrationSource } from '../../src/modules/radar/index.js';
import type { Principal } from '../../src/platform/access.js';
import type { Db } from '../../src/platform/database.js';
import { FeatureFlags } from '../../src/platform/feature-flags.js';
import type { KvCache } from '../../src/platform/kv-cache.js';
import { ProblemException, Problems } from '../../src/platform/problem.js';
import { fakeBudget, RSV } from '../support/fake-budget.js';

type Plan = Schemas['PlanSuggestion'];
const money = (min: number, max: number) => ({ minKurus: min, maxKurus: max, currency: 'TRY' as const });

function place(name: string, category: 'accommodation' | 'activity' | 'food', subtype: string, tags: string[] = []): Schemas['PlaceCard'] {
  return {
    id: '01938a10-0000-7000-8000-000000000001',
    name,
    category,
    subtype,
    regionId: '01938a00-0000-7000-8000-000000000001',
    district: 'Sapanca',
    location: { lat: 40.7, lon: 30.2 },
    tags: tags as Schemas['PlaceCard']['tags'],
    license:
      category === 'accommodation'
        ? {
            licenseType: 'tourism_operation',
            licenseTypeLabel: 'Turizm işletmesi belgesi',
            licenseNumber: 'TR-2024-1234',
            verifiedAt: '2026-11-01T00:00:00Z',
            statement: 'KTB kayıtlarından doğrulandı',
          }
        : null,
  };
}

function plan(over: Partial<Plan> = {}): Plan {
  return {
    id: '01938a20-0000-7000-8000-000000000001',
    rank: 1,
    score: 80,
    scoreBreakdown: {} as Schemas['ScoreBreakdown'],
    reasons: [],
    region: { id: '01938a00-0000-7000-8000-000000000001', name: 'Sapanca–Kartepe' },
    accommodation: {
      place: place('Paket Göl Evi 2000 (kurgusal)', 'accommodation', 'bungalow', ['lakeside', 'quiet', 'pet_friendly']),
      nights: 2,
      unitOptions: { cheapest: [], fewestUnits: [] },
    },
    activities: [{ place: place('Yürüyüş Parkuru', 'activity', 'hiking'), experienceId: null, driveMinutesFromStay: 10 }],
    food: [{ place: place('Göl Lokantası', 'food', 'restaurant'), experienceId: null, driveMinutesFromStay: 5 }],
    travel: { driveMinutes: 95, approximate: false, note: 'Trafiksiz tahmini süre' },
    timeline: [],
    weather: {
      status: 'available',
      lowConfidence: false,
      days: [
        { date: '2026-12-19', tempMinC: 3.6, tempMaxC: 14.4, precipProbabilityPct: 20, precipMm: 0, windKph: 10, conditionCode: 1, alerts: [] },
        { date: '2026-12-20', tempMinC: 2.2, tempMaxC: 11, precipProbabilityPct: 40, precipMm: 1, windKph: 50, conditionCode: 3, alerts: [] },
      ],
      forecastIssuedAt: '2026-12-17T06:00:00Z',
      note: 'Resmî meteorolojik uyarı değildir.',
    },
    cost: {
      headcount: 4,
      perPerson: money(240_000, 310_000),
      total: money(960_000, 1_240_000),
      components: [],
      excludes: ['road_costs'],
      notice: 'Tahmini; rezervasyon her sağlayıcıyla ayrı yapılır.',
    },
    warnings: [
      { code: 'strong_wind', severity: 'warning', message: 'Kuvvetli rüzgâr.' },
      { code: 'price_stale', severity: 'warning', message: 'Fiyat eski.' },
      { code: 'over_budget', severity: 'warning', message: 'Bütçe üstü.' },
    ],
    outboundLinks: [],
    memberFit: null,
    disclaimer: 'Bu plan bir öneridir.',
    ...over,
  };
}

const LABELS = new Map([
  ['lakeside', 'göl kenarı'],
  ['quiet', 'sakin'],
  ['pet_friendly', 'evcil hayvan kabul'],
]);

test('olgular beyaz listedir: değer, ad, açıklama ve koordinat yok (AI-02 AC1)', () => {
  const n = buildNarration(plan(), LABELS);
  assert.deepEqual(n.facts, {
    category: 'accommodation',
    subtype: 'bungalow',
    dayTrip: false,
    tags: ['lakeside', 'quiet', 'pet_friendly'],
    weather: 'cloudy',
    lowConfidence: false,
    activities: ['hiking'],
    food: ['restaurant'],
    facts: ['driveMinutes', 'tempMax', 'tempMin', 'rainChance', 'pricePerPersonRange', 'totalRange', 'nights', 'headcount', 'license'],
    names: ['name', 'region'],
    warnings: ['strong_wind', 'price_stale'],
  });
  const wire = JSON.stringify(n.facts);
  assert.ok(!/\d/.test(wire) && !wire.includes('Göl') && !wire.includes('Sapanca') && !wire.includes('lat'));
  assert.equal(n.values.driveMinutes?.text, '1 sa 35 dk');
  assert.equal(n.values.pricePerPersonRange?.text, '2.400–3.100 TL');
  assert.equal(n.values.tempMax?.text, '14 °C');
  assert.equal(n.values.license?.text, 'TR-2024-1234');

  const dayTrip = buildNarration(plan({ accommodation: null, weather: { ...plan().weather, status: 'unavailable', days: [] } }), LABELS);
  assert.equal(dayTrip.facts.dayTrip, true);
  assert.equal(dayTrip.facts.category, 'activity');
  assert.equal(dayTrip.names.name, 'Yürüyüş Parkuru');
  assert.equal(dayTrip.facts.weather, 'unknown');
  assert.ok(!dayTrip.facts.facts.includes('tempMax') && !dayTrip.facts.facts.includes('nights'));
});

test('hava sınıfı: fırtına, yağış, güneşli, bulutlu, bilinmiyor', () => {
  const base = plan();
  const day = base.weather.days[0]!;
  const with_ = (days: typeof base.weather.days, warnings: Plan['warnings'] = []) => weatherClass({ ...base, weather: { ...base.weather, days }, warnings });
  assert.equal(with_([{ ...day, alerts: ['thunderstorm'] }]), 'storm');
  assert.equal(with_([day], [{ code: 'storm', severity: 'critical', message: '' }]), 'storm');
  assert.equal(with_([{ ...day, precipProbabilityPct: 60 }]), 'rain_risk');
  assert.equal(with_([{ ...day, conditionCode: 0 }]), 'sunny');
  assert.equal(with_([{ ...day, conditionCode: 45 }]), 'cloudy');
  assert.equal(weatherClass({ ...base, weather: { ...base.weather, status: 'out_of_range' } }), 'unknown');
});

test('şablon her zaman hazır ve kendi denetiminden geçer', () => {
  const n = buildNarration(plan(), LABELS);
  assert.equal(
    n.template,
    'Paket Göl Evi 2000 (kurgusal) · Sapanca–Kartepe · yol 1 sa 35 dk · hava: bulutlu, en yüksek 14 °C · kişi başı tahmini 2.400–3.100 TL · öne çıkanlar: göl kenarı, sakin, evcil hayvan kabul · dikkat: kuvvetli rüzgâr bekleniyor, fiyat bilgisi güncel olmayabilir.',
  );
  // Tesis adında "Paket" ve rakam var: ad aralığı R2 ve R3'te okunmaz.
  assert.deepEqual(checkRendered(templateSpans(n), sourceNumbers(n), 2000), []);
  for (const p of [plan({ accommodation: null }), plan({ warnings: [] }), plan({ cost: { ...plan().cost, perPerson: null } })]) {
    const m = buildNarration(p, new Map());
    assert.deepEqual(checkRendered(templateSpans(m), sourceNumbers(m), 2000), [], m.template);
  }
});

test('biçimlendirici ve çıkarıcı gidiş-dönüşte aynı değeri verir (tolerans 0)', () => {
  for (const minutes of [5, 30, 59, 60, 61, 95, 120, 135, 600]) {
    const n = buildNarration(plan({ travel: { driveMinutes: minutes, approximate: false, note: '' } }), new Map());
    assert.deepEqual(extractNumbers(`Yol ${n.values.driveMinutes!.text}.`), [`min:${minutes}`]);
  }
  for (const [a, b] of [
    [5_000, 5_000],
    [99_950, 150_049],
    [240_000, 310_000],
    [1_000_000, 12_345_678],
  ] as const) {
    const n = buildNarration(plan({ cost: { ...plan().cost, perPerson: money(a, b) } }), new Map());
    const v = n.values.pricePerPersonRange!;
    assert.deepEqual(extractNumbers(`Kişi başı ${v.text}.`), v.numbers);
  }
  for (const t of [-7.6, -0.4, 0, 14.4, 38.5]) {
    const day = { ...plan().weather.days[0]!, tempMaxC: t, tempMinC: t - 5 };
    const n = buildNarration(plan({ weather: { ...plan().weather, days: [day] } }), new Map());
    assert.deepEqual(extractNumbers(`En yüksek ${n.values.tempMax!.text}.`), n.values.tempMax!.numbers);
  }
  assert.deepEqual(extractNumbers('%40 yağış, 2 gece, 4 kişi, 3 bin TL, ₺1.200 ve 12 derece'), [
    'try:1200',
    'try:3000',
    'temp:12',
    'pct:40',
    'night:2',
    'person:4',
  ]);
  // Belirsiz ondalık ve birimsiz sayı hiçbir kaynakla eşleşmez.
  assert.ok(extractNumbers('1,5 sa').some((x) => x.startsWith('bare:')));
  assert.deepEqual(extractNumbers('Yaklaşık 7 tane.'), ['bare:7']);
});

test('R1: yer tutucu doldurma; bilinmeyen kimlik ya da kalan ayraç reddedilir', () => {
  const n = buildNarration(plan(), LABELS);
  const r = renderSentence('{{P:name}}, {{P:region}} bölgesinde; yol {{F:driveMinutes}} ve {{W:strong_wind}}.', n);
  assert.ok(r);
  assert.equal(r.text, 'Paket Göl Evi 2000 (kurgusal), Sapanca–Kartepe bölgesinde; yol 1 sa 35 dk ve kuvvetli rüzgâr bekleniyor.');
  assert.deepEqual(r.references, ['driveMinutes']);
  assert.deepEqual(checkRendered(r, sourceNumbers(n)), []);
  const lic = renderSentence('Belge numarası {{F:license}}.', n);
  assert.ok(lic);
  assert.deepEqual(checkRendered(lic, sourceNumbers(n)), []);
  for (const bad of ['{{F:distance}} yol.', '{{W:storm}} var.', '{{P:owner}} karşılar.', 'Yol {F:driveMinutes}.', 'Yol {{F:driveMinutes}.']) {
    assert.equal(renderSentence(bad, n), null, bad);
  }
  const noName = buildNarration(plan({ accommodation: null, activities: [] }), LABELS);
  assert.equal(renderSentence('{{P:name}} güzel.', noName), null);
});

test('R2–R4: uyumsuz sayı, sayı sözcüğü, yasak sözcük ve uzunluk', () => {
  const n = buildNarration(plan(), LABELS);
  const src = sourceNumbers(n);
  const check = (text: string) => checkRendered({ text, nameSpans: [], literals: [] }, src);
  assert.deepEqual(check('Yol 1 sa 35 dk, en yüksek 14 °C.'), []);
  assert.deepEqual(check('Yol 2 sa sürer.'), ['NUMERIC_MISMATCH']);
  assert.deepEqual(check('Kişi başı 2.500 TL.'), ['NUMERIC_MISMATCH']);
  assert.deepEqual(check('Yol 1,5 sa sürer.'), ['NUMERIC_MISMATCH']);
  assert.deepEqual(check('Yol iki saat sürer.'), ['NUMERIC_MISMATCH']);
  assert.deepEqual(check('Belge TR-2024-1234.'), ['NUMERIC_MISMATCH']); // birebir dize yalnız yer tutucuyla gelince
  assert.deepEqual(check('Hemen rezervasyon yap.'), ['FORBIDDEN_TERM']);
  assert.deepEqual(check('Her Şey Dahil bir yer.'), ['FORBIDDEN_TERM']);
  assert.deepEqual(check('Paylaşımlı mutfak var.'), []);
  assert.deepEqual(check(`${'a'.repeat(601)}.`), ['LENGTH']);
});

test("sözcük listeleri ai'daki terms.json ile birebir", () => {
  const file = new URL('../../../../ai/travel_ai/narrate/terms.json', import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), TERMS);
});

test('ai yanıt zarfı bütünüyle doğrulanır', () => {
  const meta = { promptVersion: 'narrate-1.abc', snapshotVersion: '0123456789abcdef', model: 'scripted', usage: {} };
  assert.deepEqual(readNarrateEnvelope({ status: 'ok', sentences: ['A.'], ...meta }), {
    status: 'ok',
    sentences: ['A.'],
    promptVersion: 'narrate-1.abc',
    model: 'scripted',
  });
  const rejection = { layer: 'V4', reasons: ['NUMERIC_IN_TEXT'], sentenceIndex: 0 };
  assert.equal(readNarrateEnvelope({ status: 'rejected', rejection, ...meta })?.status, 'rejected');
  for (const bad of [
    { status: 'ok', sentences: ['A.'], ...meta, extra: 1 },
    { status: 'ok', sentences: ['A.', 'B.', 'C.', 'D.'], ...meta },
    { status: 'ok', sentences: [''], ...meta },
    { status: 'ok', sentences: ['A.'], ...meta, promptVersion: 'X Y' },
    { status: 'rejected', rejection: { ...rejection, layer: 'R2' }, ...meta },
    { status: 'rejected', rejection: { ...rejection, reasons: ['OTHER'] }, ...meta },
    { status: 'blocked', ...meta },
    null,
  ]) {
    assert.equal(readNarrateEnvelope(bad), null, JSON.stringify(bad));
  }
});

// --- Akış ------------------------------------------------------------------------------------------------------

class FakeKv {
  data = new Map<string, string>();
  get(k: string) {
    return Promise.resolve(this.data.get(k) ?? null);
  }
  set(k: string, v: string) {
    this.data.set(k, v);
    return Promise.resolve();
  }
  setPersistent(k: string, v: string) {
    this.data.set(k, v);
    return Promise.resolve();
  }
  setIfAbsent(k: string, v: string) {
    if (this.data.has(k)) return Promise.resolve(false);
    this.data.set(k, v);
    return Promise.resolve(true);
  }
  delete(k: string) {
    this.data.delete(k);
    return Promise.resolve();
  }
  increment(k: string) {
    const v = Number(this.data.get(k) ?? 0) + 1;
    this.data.set(k, String(v));
    return Promise.resolve(v);
  }
  getMany(keys: string[]) {
    return Promise.resolve(keys.map((k) => this.data.get(k) ?? null));
  }
}

function flagsFrom(rows: { key: string; enabled: boolean }[]): FeatureFlags {
  const db = { selectFrom: () => ({ select: () => ({ execute: () => Promise.resolve(rows) }) }) };
  return new FeatureFlags(db as unknown as Db);
}
const ON = [
  { key: 'ai.enabled', enabled: true },
  { key: 'ai.narration.enabled', enabled: true },
];
const META = { promptVersion: 'narrate-1.abc', snapshotVersion: '0123456789abcdef', model: 'scripted', usage: {} };
const USAGE = { inputTokens: 800, outputTokens: 90, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 1 };
const GOOD = ['{{P:name}}, göl kenarında sakin bir bungalov.', 'Yol {{F:driveMinutes}} sürüyor ve {{W:strong_wind}}.'];

type AiReply = unknown;

class Stream implements NarrationStream {
  events: { event: NarrationEventName; data: unknown }[] = [];
  opened = false;
  ended = false;
  readonly ctrl = new AbortController();
  constructor(
    readonly idempotencyKey?: string,
    private readonly active = true,
  ) {}
  get signal() {
    return this.ctrl.signal;
  }
  open() {
    this.opened = true;
  }
  send(event: NarrationEventName, data: unknown) {
    this.events.push({ event, data });
  }
  comment() {}
  end() {
    this.ended = true;
  }
  sessionActive() {
    return Promise.resolve(this.active);
  }
  names() {
    return this.events.map((e) => e.event);
  }
}

/** Veritabanı satırı yerine bellek; sayaç ve eşik gerçek sınıftadır. */
class MemoryBreaker extends NarrationBreaker {
  row: { epoch: number; open: boolean } | undefined = { epoch: 1, open: false };
  opened: [number, number][] = [];
  failing = false;
  constructor(kv: FakeKv) {
    super(null as unknown as Db, kv as unknown as KvCache);
  }
  protected override state() {
    return this.failing ? Promise.reject(new Error('veritabanı kapalı')) : Promise.resolve(this.row);
  }
  protected override trip(epoch: number, samples: number, rejected: number) {
    if (this.row === undefined || this.row.epoch !== epoch || this.row.open) return Promise.resolve(false);
    this.row = { epoch, open: true };
    this.opened.push([samples, rejected]);
    return Promise.resolve(true);
  }
}

function narrator(
  o: {
    reply?: AiReply;
    configured?: boolean;
    flags?: FeatureFlags;
    plans?: RadarNarrationSource;
    visible?: () => Promise<boolean>;
    kv?: FakeKv;
    breaker?: MemoryBreaker;
    budget?: 'reserved' | 'denied' | 'price_missing' | 'unavailable';
  } = {},
) {
  const calls: { facts: unknown; reservation: BudgetReservation }[] = [];
  const ledger = { reserves: [] as string[], settles: [] as { status: string; usage?: AiUsage; code?: string }[], prompts: [] as (string | undefined)[] };
  const ai = {
    configured: o.configured ?? true,
    narrate: (facts: unknown, reservation: BudgetReservation, signal?: AbortSignal) => {
      calls.push({ facts, reservation });
      const r = o.reply ?? { status: 'ok', sentences: GOOD, ...META };
      if (r instanceof Error) return Promise.reject(r);
      if (typeof r === 'function') return (r as (s?: AbortSignal) => Promise<unknown>)(signal);
      return Promise.resolve(r);
    },
  } as unknown as AiServiceClient;
  const planReads = { reads: 0 };
  const plans =
    o.plans ??
    ({
      plan: () => {
        planReads.reads++;
        return Promise.resolve(plan());
      },
      visible: o.visible ?? (() => Promise.resolve(true)),
    } as unknown as RadarNarrationSource);
  const kv = o.kv ?? new FakeKv();
  const catalog = { tagLabels: () => Promise.resolve(LABELS) } as unknown as CatalogRadarReads;
  const breaker = o.breaker ?? new MemoryBreaker(kv);
  const n = new PlanNarrator(o.flags ?? flagsFrom(ON), plans, ai, kv as unknown as KvCache, catalog, fakeBudget(o.budget ?? 'reserved', ledger), breaker);
  return { n, calls, kv, planReads, ledger, breaker };
}

const anon = { kind: 'anonymous' } as Principal;
const user = { kind: 'user', userId: '01938a30-0000-7000-8000-0000000000a1', sessionId: 's1' } as unknown as Principal;
const ids = { searchId: '01938a30-2222-7ccc-9ddd-000000000010', planId: '01938a30-2222-7ccc-9ddd-000000000011' };

async function problemOf(p: Promise<unknown>): Promise<[number, string, unknown]> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof ProblemException);
    return [err.init.status, err.init.code, err.init.extensions?.reason];
  }
  throw new Error('hata bekleniyordu');
}

test('akış başlamadan: bayrak, devre kesici, yetki, servis yok ve tek akış JSON problemdir', async () => {
  const off = narrator({ flags: flagsFrom([{ key: 'ai.enabled', enabled: true }]) });
  assert.deepEqual(await problemOf(off.n.narrate(anon, ids, new Stream())), [503, 'ai-unavailable', 'disabled']);
  assert.equal(off.planReads.reads, 0);

  // Açık, okunamayan ya da satırı olmayan devre kesici: anlatım yok (EXC-01).
  for (const set of [(b: MemoryBreaker) => (b.row = { epoch: 1, open: true }), (b: MemoryBreaker) => (b.failing = true), (b: MemoryBreaker) => (b.row = undefined)]) {
    const breaker = new MemoryBreaker(new FakeKv());
    set(breaker);
    assert.deepEqual(await problemOf(narrator({ breaker }).n.narrate(anon, ids, new Stream())), [503, 'ai-unavailable', 'disabled']);
  }

  const missing = narrator({ plans: { plan: () => Promise.reject(new ProblemException(Problems.notFound())) } as unknown as RadarNarrationSource });
  assert.equal((await problemOf(missing.n.narrate(anon, ids, new Stream())))[0], 404);

  const none = narrator({ configured: false });
  const s = new Stream();
  assert.deepEqual(await problemOf(none.n.narrate(anon, ids, s)), [503, 'ai-unavailable', 'unavailable']);
  assert.equal(s.opened, false);

  const busy = narrator();
  busy.kv.data.set(`ainarr:lock:u-01938a30-0000-7000-8000-0000000000a1`, '1');
  assert.deepEqual((await problemOf(busy.n.narrate(user, ids, new Stream()))).slice(0, 2), [429, 'rate-limited']);
});

test('doğrulanmış cümleler sentence olayıyla gider; ikinci istek önbellekten (LLM yok)', async () => {
  const h = narrator();
  const s = new Stream();
  await h.n.narrate(user, ids, s);
  assert.deepEqual(s.names(), ['sentence', 'sentence', 'done']);
  assert.deepEqual(s.events[0]!.data, { index: 0, text: 'Paket Göl Evi 2000 (kurgusal), göl kenarında sakin bir bungalov.' });
  assert.deepEqual(s.events[1]!.data, { index: 1, text: 'Yol 1 sa 35 dk sürüyor ve kuvvetli rüzgâr bekleniyor.' });
  const done = s.events[2]!.data as { narrationId: string; status: string; sentenceCount: number };
  assert.equal(done.status, 'completed');
  assert.equal(done.sentenceCount, 2);
  assert.ok(s.ended);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]!.reservation.maxCostMicros, RSV.maxCostMicros);
  assert.deepEqual(h.ledger.reserves, ['narrate']);
  assert.deepEqual(h.ledger.settles, [{ status: 'ok' }]);
  assert.deepEqual(h.ledger.prompts, ['narrate-1.abc']);
  assert.ok(!/\d/.test(JSON.stringify(h.calls[0]!.facts)));
  assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:lock:')));

  const again = new Stream();
  await h.n.narrate(user, ids, again);
  assert.deepEqual(again.names(), ['sentence', 'sentence', 'done']);
  assert.equal(h.calls.length, 1);
  // Önbellekten gelen anlatımda rezervasyon da kapanış da yok.
  assert.deepEqual(h.ledger.reserves, ['narrate']);
  assert.equal(h.ledger.settles.length, 1);
});

test('ret, uyumsuz sayı, süre, model reddi ve bozuk yanıt şablona düşer; hiçbir cümle gönderilmez', async () => {
  // Son sütun: defterdeki neden (panel, A-15).
  const cases: [AiReply, string, string, string][] = [
    [{ status: 'rejected', rejection: { layer: 'V4', reasons: ['NUMERIC_IN_TEXT'], sentenceIndex: 0 }, ...META }, 'validation_failed', 'rejected_output', 'v4_numeric_in_text'],
    [{ status: 'ok', sentences: [GOOD[0], 'Yol 2 sa sürüyor ve {{W:strong_wind}}.'], ...META }, 'validation_failed', 'rejected_output', 'r2_numeric_mismatch'],
    [{ status: 'ok', sentences: ['{{F:unknown}} var.'], ...META }, 'validation_failed', 'rejected_output', 'r1_unknown_fact_ref'],
    [{ status: 'ok', sentences: ['Garantili bir yer {{W:strong_wind}}.'], ...META }, 'validation_failed', 'rejected_output', 'r3_forbidden_term'],
    [new AiServiceUnavailable('timeout'), 'ai_timeout', 'timeout', 'timeout'],
    [new AiServiceUnavailable('unavailable', 502, 'refusal'), 'content_filter', 'unknown', 'refusal'],
    [new AiServiceUnavailable('unavailable', 502, 'schema', USAGE), 'ai_error', 'error', 'schema'],
    [new AiServiceUnavailable('unavailable', undefined, undefined, undefined, true), 'ai_error', 'released', 'unavailable'],
    [{ status: 'ok', sentences: GOOD }, 'ai_error', 'unknown', 'response_shape'],
    [{ status: 'ok', sentences: GOOD, ...META, model: 'baska-model' }, 'ai_error', 'error', 'model_mismatch'],
  ];
  for (const [reply, reason, settled, code] of cases) {
    const h = narrator({ reply });
    const s = new Stream();
    await h.n.narrate(anon, ids, s);
    assert.deepEqual(s.names(), ['fallback', 'done'], reason);
    const fb = s.events[0]!.data as { text: string; reason: string };
    assert.equal(fb.reason, reason);
    assert.ok(fb.text.startsWith('Paket Göl Evi 2000 (kurgusal) · Sapanca–Kartepe'));
    assert.equal((s.events[1]!.data as { status: string }).status, 'fallback');
    // Reddedilen anlatım önbelleğe yazılmaz.
    assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:c:')));
    assert.deepEqual(h.ledger.settles.map((x) => [x.status, x.code]), [[settled, code]], reason);
  }
});

test('bütçe (AI-03): fiyat yok ya da bütçe dolu ise akış açılmaz, ai çağrılmaz, kilit kalmaz', async () => {
  for (const [budget, reason] of [['price_missing', 'unavailable'], ['unavailable', 'unavailable'], ['denied', 'budget_exhausted']] as const) {
    const h = narrator({ budget });
    const s = new Stream();
    assert.deepEqual(await problemOf(h.n.narrate(user, ids, s)), [503, 'ai-unavailable', reason]);
    assert.equal(s.opened, false);
    assert.equal(h.calls.length, 0);
    assert.deepEqual(h.ledger.settles, []);
    assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:lock:')));
  }
});

test('aynı Idempotency-Key tekrarı saklı olayları gönderir; farklı gövde 422', async () => {
  const h = narrator();
  const first = new Stream('anahtar-1234567890ab');
  await h.n.narrate(user, ids, first);
  const replay = new Stream('anahtar-1234567890ab');
  h.kv.data.delete([...h.kv.data.keys()].find((k) => k.startsWith('ainarr:c:'))!);
  await h.n.narrate(user, ids, replay);
  assert.deepEqual(replay.events, first.events);
  assert.equal(h.calls.length, 1);
  const other = { ...ids, planId: '01938a30-2222-7ccc-9ddd-000000000099' };
  assert.deepEqual((await problemOf(h.n.narrate(user, other, new Stream('anahtar-1234567890ab')))).slice(0, 2), [422, 'idempotency-key-reused']);
});

test('istemci kapanınca olay yazılmaz; oturum biterse error session_revoked', async () => {
  const s = new Stream();
  const h = narrator({
    reply: (signal?: AbortSignal) =>
      new Promise((_, reject) => {
        s.ctrl.abort();
        signal?.addEventListener('abort', () => reject(new AiServiceUnavailable('unavailable')));
        if (signal?.aborted) reject(new AiServiceUnavailable('unavailable'));
      }),
  });
  await h.n.narrate(user, ids, s);
  assert.deepEqual(s.events, []);
  assert.ok(s.ended);
  // İstemci kapanınca istek iptal edilir; model çalışmış olabilir: tutar maliyet sayılır.
  assert.deepEqual(h.ledger.settles, [{ status: 'unknown', code: 'aborted' }]);

  const revoked = new Stream(undefined, false);
  await narrator().n.narrate(user, ids, revoked);
  assert.deepEqual(revoked.events, [{ event: 'error', data: { code: 'session_revoked' } }]);
});

test('teslim kapısı (D2-04): okumadan sonra plan yetkisi düşerse canlı ve saklı sonuç gitmez; oturum düşerse de', async () => {
  // Canlı: plan okunduktan sonra üyelik düşer; ai çalışır ama hiçbir cümle gönderilmez.
  let visible = true;
  const h = narrator({ visible: () => Promise.resolve(visible) });
  visible = false;
  const live = new Stream('anahtar-kapi-0000000001');
  await h.n.narrate(user, ids, live);
  assert.deepEqual(live.events, [{ event: 'error', data: { code: 'session_revoked' } }]);
  assert.ok(live.ended);
  assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:idem:')), 'reddedilen teslim tekrar kaydı bırakmaz');

  // Saklı: yetkili üye önce alır; aynı anahtarla tekrar, yetki düştükten sonra veri vermez.
  visible = true;
  const first = new Stream('anahtar-kapi-0000000002');
  await h.n.narrate(user, ids, first);
  assert.deepEqual(first.names(), ['sentence', 'sentence', 'done']);
  const again = new Stream('anahtar-kapi-0000000002');
  await h.n.narrate(user, ids, again);
  assert.deepEqual(again.events, first.events, 'yetkili üye saklı sonucu alır');
  visible = false;
  const lost = new Stream('anahtar-kapi-0000000002');
  await h.n.narrate(user, ids, lost);
  assert.deepEqual(lost.events, [{ event: 'error', data: { code: 'session_revoked' } }]);
  visible = true;
  const revoked = new Stream('anahtar-kapi-0000000002', false);
  await h.n.narrate(user, ids, revoked);
  assert.deepEqual(revoked.events, [{ event: 'error', data: { code: 'session_revoked' } }]);
});

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), 'koşul gerçekleşmedi');
}

test('kesin kapanış (D2-04): teslim kapısı takılsa da akış 20 sn’de kapanır; sonra olay ve tekrar kaydı yok; bütçe kapanır', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release: ((v: boolean) => void) | undefined;
  const h = narrator();
  const s = new Stream('anahtar-kapanis-00000001');
  s.sessionActive = () => new Promise<boolean>((r) => (release = r));
  const done = h.n.narrate(user, ids, s);
  await until(() => release !== undefined);
  assert.equal(s.ended, false);
  t.mock.timers.tick(STREAM_MAX_MS);
  assert.ok(s.ended, 'tavanda kapandı');
  release?.(true);
  await done;
  assert.deepEqual(s.events, []);
  assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:idem:')));
  assert.deepEqual(h.ledger.settles.map((x) => x.status), ['ok']);
  assert.ok(![...h.kv.data.keys()].some((k) => k.startsWith('ainarr:lock:')));
});

test('kesin kapanış, saklı yanıt (D3-03): tekrar yolunda teslim kapısı takılırsa akış 20 sn’de kapanır, veri olayı çıkmaz', async (t) => {
  const h = narrator();
  const first = new Stream('anahtar-tekrar-kapanis-01');
  await h.n.narrate(user, ids, first);
  assert.deepEqual(first.names(), ['sentence', 'sentence', 'done']);

  // Geçerli tekrar aynı olayları verir.
  const again = new Stream('anahtar-tekrar-kapanis-01');
  await h.n.narrate(user, ids, again);
  assert.deepEqual(again.events, first.events);
  assert.ok(again.ended);

  // Son yetki kapısı takılır: tavandan hemen önce açık, tavanda kapalı; kapı sonradan açılsa da olay yazılmaz.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release: ((v: boolean) => void) | undefined;
  const stuck = new Stream('anahtar-tekrar-kapanis-01');
  stuck.sessionActive = () => new Promise<boolean>((r) => (release = r));
  const done = h.n.narrate(user, ids, stuck);
  await until(() => release !== undefined);
  assert.ok(stuck.opened);
  t.mock.timers.tick(STREAM_MAX_MS - 1);
  assert.equal(stuck.ended, false);
  t.mock.timers.tick(1);
  assert.ok(stuck.ended, 'tavanda kapandı');
  release?.(true);
  await done;
  assert.deepEqual(stuck.events, []);

  // Kapı hata verirse başlıklardan sonra yalnız error olayı ve kapanış.
  const failing = new Stream('anahtar-tekrar-kapanis-01');
  failing.sessionActive = () => Promise.reject(new Error('valkey kapalı'));
  await h.n.narrate(user, ids, failing);
  assert.deepEqual(failing.events, [{ event: 'error', data: { code: 'internal_error' } }]);
  assert.ok(failing.ended);
});

test('ai yanıt vermezse çağrı 18 sn’de kesilir; şablon yedeği kesin kapanıştan önce gider', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let waiting = false;
  const h = narrator({
    reply: (signal?: AbortSignal) =>
      new Promise((_, reject) => {
        waiting = true;
        signal?.addEventListener('abort', () => reject(new AiServiceUnavailable('timeout')));
      }),
  });
  const s = new Stream();
  const done = h.n.narrate(user, ids, s);
  await until(() => waiting);
  t.mock.timers.tick(AI_CUTOFF_MS);
  await done;
  assert.deepEqual(s.names(), ['fallback', 'done']);
  assert.equal((s.events[0]!.data as { reason: string }).reason, 'ai_timeout');
  assert.ok(AI_CUTOFF_MS < STREAM_MAX_MS);
});

test('devre kesici: son 60 dk ≥ 50 anlatımda red > %5 ise açılır, kendiliğinden kapanmaz; kapatılınca sayım baştan başlar', async () => {
  const kv = new FakeKv();
  const bucket = Math.floor(Date.now() / 300_000);
  kv.data.set(`ainarr:n:1:${bucket}`, '49');
  kv.data.set(`ainarr:r:1:${bucket - 1}`, '2');
  const reject = { status: 'rejected', rejection: { layer: 'V5', reasons: ['FORBIDDEN_TERM'], sentenceIndex: 0 }, ...META };
  const breaker = new MemoryBreaker(kv);
  await narrator({ kv, breaker, reply: reject }).n.narrate(anon, ids, new Stream());
  assert.deepEqual(breaker.opened, [[50, 3]]);
  assert.deepEqual(await problemOf(narrator({ kv, breaker }).n.narrate(anon, ids, new Stream())), [503, 'ai-unavailable', 'disabled']);

  // Yönetici kapattı: dönem ilerler, eski sayılar yeni dönemi açamaz.
  breaker.row = { epoch: 2, open: false };
  await narrator({ kv, breaker, reply: reject }).n.narrate(anon, ids, new Stream());
  assert.equal(breaker.opened.length, 1);
  assert.equal(kv.data.get(`ainarr:r:2:${Math.floor(Date.now() / 300_000)}`), '1');

  const low = new FakeKv();
  low.data.set(`ainarr:n:1:${bucket}`, '10');
  low.data.set(`ainarr:r:1:${bucket}`, '5');
  const lowBreaker = new MemoryBreaker(low);
  await narrator({ kv: low, breaker: lowBreaker, reply: reject }).n.narrate(anon, ids, new Stream());
  assert.deepEqual(lowBreaker.opened, []); // 50 örnekten az
});
