// AI kapalı yolu ve ayrıştırma akışı, veritabanısız (AI-0, AI-01; EXC-01, ARC-05, AZ-04, AI-01): bayrak okunamazsa
// AI kapalı sayılır; kapalıyken plan okunmaz; açıkken plan önce yetkiyle okunur. Ayrıştırmada ai yoksa, süre dolarsa,
// model yanıtı kullanılamazsa ya da yanıt biçimi bozuksa 503; maskeleme engellediyse 200 ve metinsiz `sensitive_omitted`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AiServiceUnavailable, type AiServiceClient, type BudgetReservation } from '../../src/modules/assistant/ai-client.js';
import { Assistant, PARSE_MAX_COST_MICROS } from '../../src/modules/assistant/assistant.js';
import type { AssistantSavedOrigins } from '../../src/modules/assistant/ports.js';
import type { CatalogRadarReads } from '../../src/modules/catalog/index.js';
import type { GeoOrigins } from '../../src/modules/geo/index.js';
import type { RadarNarrationSource } from '../../src/modules/radar/index.js';
import type { Analytics } from '../../src/platform/analytics.js';
import type { Principal } from '../../src/platform/access.js';
import type { Db } from '../../src/platform/database.js';
import { FeatureFlags, SAFE_DEFAULTS } from '../../src/platform/feature-flags.js';
import { ProblemException, Problems } from '../../src/platform/problem.js';

const principal = { kind: 'anonymous' } as unknown as Principal;
const ids = { searchId: '01938a30-2222-7ccc-9ddd-000000000010', planId: '01938a30-2222-7ccc-9ddd-000000000011' };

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

type AiBehaviour = 'none' | 'timeout' | { status: number; llmReason?: string } | { body: unknown };

interface Harness {
  assistant: Assistant;
  aiCalls: { text: string; now: Date; reservation: BudgetReservation }[];
  tracked: string[];
  savedCalls: number;
}

function harness(
  flags: FeatureFlags,
  plans: RadarNarrationSource,
  ai: AiBehaviour = 'none',
  saved: { id: string; label: string }[] = [],
): Harness {
  const h = { aiCalls: [], tracked: [], savedCalls: 0 } as unknown as Harness;
  const client = {
    configured: ai !== 'none',
    parse: (text: string, now: Date, reservation: BudgetReservation) => {
      h.aiCalls.push({ text, now, reservation });
      if (ai === 'timeout') return Promise.reject(new AiServiceUnavailable('timeout'));
      if (typeof ai === 'object' && 'status' in ai) {
        return Promise.reject(new AiServiceUnavailable(ai.llmReason === 'timeout' ? 'timeout' : 'unavailable', ai.status, ai.llmReason));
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
  h.assistant = new Assistant(flags, plans, client, analytics, geo, catalog, savedOrigins);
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

test('bayrak okunamazsa AI kapalı (EXC-01); kapalıyken plan okunmaz', async () => {
  const src = source('ok');
  const h = harness(flagsFrom('down'), src.port, { body: {} });
  assert.equal(await reasonOf(h.assistant.parse(principal, TEXT)), 'disabled');
  assert.equal(await reasonOf(h.assistant.narrate(principal, ids)), 'disabled');
  assert.equal(src.calls, 0);
  assert.equal(h.aiCalls.length, 0);
});

test('anlatım iki bayrağı ister; açıkken önce yetki (404), sonra AI servisi yok (unavailable)', async () => {
  const on = [
    { key: 'ai.enabled', enabled: true },
    { key: 'ai.narration.enabled', enabled: true },
  ];
  const onlyMain = harness(flagsFrom([on[0] as { key: string; enabled: boolean }]), source('ok').port);
  assert.equal(await reasonOf(onlyMain.assistant.parse(principal, TEXT)), 'unavailable');
  assert.equal(await reasonOf(onlyMain.assistant.narrate(principal, ids)), 'disabled');

  const missing = source('missing');
  assert.equal(await reasonOf(harness(flagsFrom(on), missing.port).assistant.narrate(principal, ids)), 'not-found');
  assert.equal(missing.calls, 1);
  const found = source('ok');
  assert.equal(await reasonOf(harness(flagsFrom(on), found.port).assistant.narrate(principal, ids)), 'unavailable');
  assert.equal(found.calls, 1);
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
  assert.equal(h.aiCalls[0]?.reservation.maxCostMicros, PARSE_MAX_COST_MICROS);
  assert.match(h.aiCalls[0]?.reservation.rsv ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-7/);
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
