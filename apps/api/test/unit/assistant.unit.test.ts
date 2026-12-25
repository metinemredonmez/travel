// AI kapalı yolu ve ayrıştırma akışı, veritabanısız (AI-0, AI-01; EXC-01, ARC-05, AI-01): bayrak okunamazsa
// AI kapalı sayılır (anlatım: narration.unit.test.ts). Ayrıştırmada ai yoksa, süre dolarsa,
// model yanıtı kullanılamazsa ya da yanıt biçimi bozuksa 503; maskeleme engellediyse 200 ve metinsiz `sensitive_omitted`.
// Bütçe (AI-03): rezervasyon yoksa ai çağrılmaz; her çağrı tek kez ve doğru durumla kapanır.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiServiceUnavailable, type AiServiceClient, type AiUsage, type BudgetReservation } from '../../src/modules/assistant/ai-client.js';
import { Assistant } from '../../src/modules/assistant/assistant.js';
import { guestRef, settleStatus } from '../../src/modules/assistant/budget.js';
import type { AssistantSavedOrigins } from '../../src/modules/assistant/ports.js';
import type { CatalogRadarReads } from '../../src/modules/catalog/index.js';
import type { GeoOrigins } from '../../src/modules/geo/index.js';
import type { RadarNarrationSource } from '../../src/modules/radar/index.js';
import type { Analytics } from '../../src/platform/analytics.js';
import type { Principal } from '../../src/platform/access.js';
import type { Db } from '../../src/platform/database.js';
import { FeatureFlags, SAFE_DEFAULTS } from '../../src/platform/feature-flags.js';
import { ProblemException, Problems } from '../../src/platform/problem.js';
import { fakeBudget, RSV } from '../support/fake-budget.js';

const principal = { kind: 'anonymous' } as unknown as Principal;

function flagsFrom(rows: { key: string; enabled: boolean }[] | 'down'): FeatureFlags {
  const db = {
    selectFrom: () => ({
      select: () => ({
        execute: () => (rows === 'down' ? Promise.reject(new Error('bağlantı yok')) : Promise.resolve(rows)),
      }),
    }),
  };
  return new FeatureFlags(db as unknown as Db);
}

function source(behaviour: 'ok' | 'missing'): { port: RadarNarrationSource; calls: number } {
  const state = { calls: 0 };
  const port = {
    plan: () => {
      state.calls++;
      return behaviour === 'ok' ? Promise.resolve({}) : Promise.reject(new ProblemException(Problems.notFound()));
    },
  } as unknown as RadarNarrationSource;
  return {
    port,
    get calls() {
      return state.calls;
    },
  };
}

type AiBehaviour =
  | 'none'
  | 'timeout'
  | 'refused'
  | { status: number; llmReason?: string; usage?: AiUsage }
  | { body: unknown };

interface Harness {
  assistant: Assistant;
  aiCalls: { text: string; now: Date; reservation: BudgetReservation }[];
  tracked: string[];
  savedCalls: number;
  reserves: string[];
  settles: { status: string; usage?: AiUsage; code?: string }[];
}

function harness(
  flags: FeatureFlags,
  _plans: RadarNarrationSource,
  ai: AiBehaviour = 'none',
  saved: { id: string; label: string }[] = [],
  budget: 'reserved' | 'denied' | 'price_missing' | 'unavailable' = 'reserved',
): Harness {
  const h = { aiCalls: [], tracked: [], savedCalls: 0, reserves: [], settles: [] } as unknown as Harness;
  const client = {
    configured: ai !== 'none',
    parse: (text: string, now: Date, reservation: BudgetReservation) => {
      h.aiCalls.push({ text, now, reservation });
      if (ai === 'timeout') return Promise.reject(new AiServiceUnavailable('timeout'));
      if (ai === 'refused') return Promise.reject(new AiServiceUnavailable('unavailable', undefined, undefined, undefined, true));
      if (typeof ai === 'object' && 'status' in ai) {
        return Promise.reject(
          new AiServiceUnavailable(ai.llmReason === 'timeout' ? 'timeout' : 'unavailable', ai.status, ai.llmReason, ai.usage),
        );
      }
      return Promise.resolve(typeof ai === 'object' ? ai.body : null);
    },
  } as unknown as AiServiceClient;
  const analytics = { track: (e: string) => h.tracked.push(e) } as unknown as Analytics;
  const geo = {
    fromDistrict: (id: string) =>
      Promise.resolve(id === DISTRICT ? { ok: true, origin: { districtId: id, districtName: 'Kadıköy' } } : { ok: false, reason: 'district_not_found' }),
  } as unknown as GeoOrigins;
  const catalog = {
    publishedRegions: (ids: string[]) => Promise.resolve(ids.includes(REGION) ? [{ id: REGION, name: 'Sapanca–Kartepe' }] : []),
    tagLabels: () => Promise.resolve(new Map([['lakeside', 'göl kenarı'], ['pet_friendly', 'evcil hayvan kabul']])),
  } as unknown as CatalogRadarReads;
  const savedOrigins: AssistantSavedOrigins = {
    list: () => {
      h.savedCalls++;
      return Promise.resolve(saved);
    },
  };
  h.assistant = new Assistant(flags, client, analytics, geo, catalog, savedOrigins, fakeBudget(budget, h));
  return h;
}

const DISTRICT = '01938a30-0000-7000-8000-000000000011';
const REGION = '01938a30-0000-7000-8000-0000000000aa';
const TEXT = { text: "Kadıköy'den 2 saat, 6 kişi" };
const user = { kind: 'user', userId: '01938a30-0000-7000-8000-0000000000u1' } as unknown as Principal;

async function reasonOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    assert.ok(err instanceof ProblemException);
    const { status, code, extensions } = err.init;
    if (status === 404) return 'not-found';
    assert.deepEqual([status, code], [503, 'ai-unavailable']);
    return String(extensions?.reason);
  }
  throw new Error('hata bekleniyordu');
}

test('güvenli varsayılan: iki AI bayrağı da kapalı', () => {
  assert.equal(SAFE_DEFAULTS['ai.enabled'], false);
  assert.equal(SAFE_DEFAULTS['ai.narration.enabled'], false);
});

test('bayrak okunamazsa AI kapalı (EXC-01); ai çağrılmaz', async () => {
  const h = harness(flagsFrom('down'), source('ok').port, { body: {} });
  assert.equal(await reasonOf(h.assistant.parse(principal, TEXT)), 'disabled');
  assert.equal(h.aiCalls.length, 0);
  const notConfigured = harness(flagsFrom([{ key: 'ai.enabled', enabled: true }]), source('ok').port);
  assert.equal(await reasonOf(notConfigured.assistant.parse(principal, TEXT)), 'unavailable');
});

const ON = [{ key: 'ai.enabled', enabled: true }];

function envelope(result: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'ok',
    result,
    dropped: [],
    inferred: [],
    sensitiveOmitted: false,
    promptVersion: 'parse-1.abcdef012345',
    snapshotVersion: '0123456789abcdef',
    tagVocabularyVersion: 1,
    model: 'scripted',
    usage: {},
    ...extra,
  };
}

function result(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    timeWindow: { kind: 'unspecified', preset: null, holidayId: null, startDate: null, endDate: null, startTime: null, endTime: null, evidence: null },
    origin: { kind: 'district', districtId: DISTRICT, placeText: null, evidence: "Kadıköy'den" },
    maxDrive: { value: 2, unit: 'hour', evidence: '2 saat' },
    party: {
      total: { value: 6, evidence: '6 kişi' },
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
    ...over,
  };
}

test('ayrıştırma: ai süre dolumu `timeout`, model hatası ve bozuk yanıt `unavailable`; olay sayılmaz', async () => {
  const flags = flagsFrom(ON);
  assert.equal(await reasonOf(harness(flags, source('ok').port, 'timeout').assistant.parse(principal, TEXT)), 'timeout');
  assert.equal(await reasonOf(harness(flags, source('ok').port, { status: 502, llmReason: 'schema' }).assistant.parse(principal, TEXT)), 'unavailable');
  assert.equal(await reasonOf(harness(flags, source('ok').port, { status: 502, llmReason: 'timeout' }).assistant.parse(principal, TEXT)), 'timeout');
  // Fazla alan, eksik alan ve yanlış tür: yanıtın tamamı atılır (alan alan kurtarma yok).
  for (const body of [
    envelope({ ...result(), extra: 1 }),
    envelope(result({ maxDrive: { value: '2', unit: 'hour', evidence: '2 saat' } })),
    envelope(result({ vibeTags: [{ tag: 'casino', required: false, evidence: 'x' }] })),
    envelope(result({ origin: { kind: 'district', districtId: "1 OR 1=1", placeText: null, evidence: 'x' } })),
    envelope(result(), { promptVersion: '<script>' }),
    { ...envelope(result()), status: 'maybe' },
    null,
  ]) {
    const h = harness(flags, source('ok').port, { body });
    assert.equal(await reasonOf(h.assistant.parse(principal, TEXT)), 'unavailable');
    assert.deepEqual(h.tracked, []);
  }
});

test('ayrıştırma: istek rezervasyonla gider; maskeleme engellediyse 200 ve metinsiz sensitive_omitted', async () => {
  const h = harness(flagsFrom(ON), source('ok').port, {
    body: { ...envelope(null), status: 'blocked', sensitiveOmitted: true },
  });
  const out = await h.assistant.parse(principal, TEXT);
  assert.deepEqual(out, {
    query: {},
    chips: [],
    unparsed: [{ text: null, reason: 'sensitive_omitted' }],
    promptVersion: 'parse-1.abcdef012345',
  });
  assert.equal(h.aiCalls.length, 1);
  assert.equal(h.aiCalls[0]?.text, TEXT.text);
  assert.equal(h.aiCalls[0]?.reservation.maxCostMicros, RSV.maxCostMicros);
  assert.equal(h.aiCalls[0]?.reservation.rsv, RSV.rsv);
  assert.deepEqual(h.reserves, ['parse']);
  // Maskelemenin engellediği metin defterde nedeniyle görünür (A-15).
  assert.deepEqual(h.settles, [{ status: 'ok', code: 'mask_blocked' }]);
  assert.deepEqual(h.tracked, ['ai_parse_used']);
});

test('ayrıştırma: ilçe adı geo\'dan, kayıtlı çıkış noktası yalnız gerektiğinde ve yalnız kullanıcıda okunur', async () => {
  const ok = harness(flagsFrom(ON), source('ok').port, { body: envelope(result()) });
  const out = await ok.assistant.parse(user, TEXT);
  assert.deepEqual(out.query.origin, { districtId: DISTRICT });
  assert.equal(out.chips.find((c) => c.pointer === '/origin')?.label, 'Kadıköy');
  assert.equal(out.query.maxDriveMinutes, 120);
  assert.deepEqual(out.query.party, { adults: 6 });
  assert.equal(ok.savedCalls, 0);

  const home = result({ origin: { kind: 'saved_home', districtId: null, placeText: null, evidence: 'evden' } });
  const anon = harness(flagsFrom(ON), source('ok').port, { body: envelope(home) }, [{ id: DISTRICT, label: 'Ev' }]);
  const anonOut = await anon.assistant.parse(principal, TEXT);
  assert.equal(anon.savedCalls, 0);
  assert.equal(anonOut.query.origin, undefined);
  assert.equal(anonOut.chips.find((c) => c.pointer === '/origin')?.severity, 'error');

  const signed = harness(flagsFrom(ON), source('ok').port, { body: envelope(home) }, [{ id: DISTRICT, label: 'Ev' }]);
  const signedOut = await signed.assistant.parse(user, TEXT);
  assert.equal(signed.savedCalls, 1);
  assert.deepEqual(signedOut.query.origin, { savedOriginId: DISTRICT });
});

test('bütçe (AI-03): rezervasyon yoksa ai çağrılmaz; fiyat ya da defter yok `unavailable`, bütçe dolu `budget_exhausted`', async () => {
  const body = { body: { ...envelope(null), status: 'blocked', sensitiveOmitted: true } };
  const denied = harness(flagsFrom(ON), source('ok').port, body, [], 'denied');
  assert.equal(await reasonOf(denied.assistant.parse(principal, TEXT)), 'budget_exhausted');
  const missing = harness(flagsFrom(ON), source('ok').port, body, [], 'price_missing');
  assert.equal(await reasonOf(missing.assistant.parse(principal, TEXT)), 'unavailable');
  // Defter okunamazsa da çağrı başlamaz (EXC-01).
  const down = harness(flagsFrom(ON), source('ok').port, body, [], 'unavailable');
  assert.equal(await reasonOf(down.assistant.parse(principal, TEXT)), 'unavailable');
  for (const h of [denied, missing, down]) {
    assert.equal(h.aiCalls.length, 0);
    assert.deepEqual(h.settles, []);
    assert.deepEqual(h.tracked, []);
  }
});

test('bütçe (AI-03): her sonuç tek kapanış; ulaşmayan istek bırakılır, süre dolumu ve bozuk yanıt tutarı sayar', async () => {
  const usage = { inputTokens: 900, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 2 };
  const cases: [AiBehaviour, { status: string; usage?: AiUsage; code?: string }][] = [
    ['refused', { status: 'released', code: 'unavailable' }],
    ['timeout', { status: 'timeout', code: 'timeout' }],
    [{ status: 502, llmReason: 'schema', usage }, { status: 'error', usage, code: 'schema' }],
    [{ status: 502 }, { status: 'unknown', code: 'http_502' }],
    [{ body: null }, { status: 'unknown', code: 'response_shape' }],
    [{ body: { ...envelope(null), status: 'blocked', sensitiveOmitted: true, model: 'baska-model', usage } }, { status: 'error', usage, code: 'model_mismatch' }],
    [{ body: { ...envelope(null), status: 'blocked', sensitiveOmitted: true, usage } }, { status: 'ok', usage, code: 'mask_blocked' }],
    [{ body: envelope(result(), { usage }) }, { status: 'ok', usage }],
    [{ body: envelope(result(), { usage, dropped: ['stay.nights'] }) }, { status: 'ok', usage, code: 'evidence_dropped' }],
  ];
  for (const [ai, expected] of cases) {
    const h = harness(flagsFrom(ON), source('ok').port, ai);
    await h.assistant.parse(principal, TEXT).catch(() => undefined);
    assert.deepEqual(h.settles, [expected], JSON.stringify(ai).slice(0, 60));
  }
});

test('defter: jeton sayısı gelmeyen çağrı sıfır maliyet yazılmaz; misafirin sayacı oturuma değil üyeliğe bağlı (AI-03, RES-01)', () => {
  const usage = (over: Partial<AiUsage>): AiUsage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 0, ...over });
  const failed = (u?: AiUsage) => settleStatus(new AiServiceUnavailable('unavailable', 502, 'provider_error', u));
  assert.deepEqual([failed(), failed(usage({ llmCalls: 1 })), failed(usage({ llmCalls: 1, inputTokens: 900 })), failed(usage({}))], ['unknown', 'unknown', 'error', 'error']);
  assert.equal(settleStatus(new AiServiceUnavailable('timeout')), 'timeout');
  assert.equal(settleStatus(new AiServiceUnavailable('unavailable', undefined, undefined, undefined, true)), 'released');
  assert.equal(guestRef('biber', 'uye-1'), guestRef('biber', 'uye-1'));
  assert.notEqual(guestRef('biber', 'uye-1'), guestRef('biber', 'uye-2'));
});
