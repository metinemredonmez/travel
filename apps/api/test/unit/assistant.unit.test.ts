// AI kapalı yolu, veritabanısız (AI-0; EXC-01, ARC-05, AZ-04): bayrak okunamazsa AI kapalı sayılır; kapalıyken plan
// okunmaz; açıkken plan önce yetkiyle okunur, AI servisi yokken 503 `unavailable`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Assistant } from '../../src/modules/assistant/assistant.js';
import type { RadarNarrationSource } from '../../src/modules/radar/index.js';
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
  const assistant = new Assistant(flagsFrom('down'), src.port);
  assert.equal(await reasonOf(assistant.parse()), 'disabled');
  assert.equal(await reasonOf(assistant.narrate(principal, ids)), 'disabled');
  assert.equal(src.calls, 0);
});

test('anlatım iki bayrağı ister; açıkken önce yetki (404), sonra AI servisi yok (unavailable)', async () => {
  const on = [
    { key: 'ai.enabled', enabled: true },
    { key: 'ai.narration.enabled', enabled: true },
  ];
  const onlyMain = new Assistant(flagsFrom([on[0] as { key: string; enabled: boolean }]), source('ok').port);
  assert.equal(await reasonOf(onlyMain.parse()), 'unavailable');
  assert.equal(await reasonOf(onlyMain.narrate(principal, ids)), 'disabled');

  const missing = source('missing');
  assert.equal(await reasonOf(new Assistant(flagsFrom(on), missing.port).narrate(principal, ids)), 'not-found');
  assert.equal(missing.calls, 1);
  const found = source('ok');
  assert.equal(await reasonOf(new Assistant(flagsFrom(on), found.port).narrate(principal, ids)), 'unavailable');
  assert.equal(found.calls, 1);
});
