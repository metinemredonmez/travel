// AI kapalı yolu (AI-0; PRD AI-03 AC1–AC2; 42-ai-architecture §14; 43-api §5, §8; ARC-05, EXC-01, AI-03, RES-01,
// INP-01, AZ-04). Gerçek PostgreSQL + Valkey, sentetik katalog; AI servisi yok, dışarıya istek yok.
// - Varsayılan: `ai.enabled` ve `ai.narration.enabled` kapalı (migration 0046) → ayrıştırma ve anlatım 503
//   `ai-unavailable` (reason=disabled); Radar formu AI'sız çalışır.
// - Kapılar AI kapalıyken de çalışır: gövde şeması 422, CSRF 403, anonim dakikalık sınır 429.
// - Bayrak açılsa bile AI servisi yokken ücretli çağrı yok: 503 (reason=unavailable); anlatımda önce yetki (404).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { Sessions } from '../src/modules/identity/sessions.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';
import { roomInWindow } from './support/rate-window.js';

interface Client {
  cookie: string;
  csrf: string;
}

interface ProblemBody {
  code: string;
  status: number;
  reason?: string;
  limitClass?: string;
  errors?: { pointer: string; code: string }[];
}

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
let app: NestExpressApplication;
let base = '';

async function newClient(label: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deniz', 'admin_seed') RETURNING id",
    [`asistan.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function call<T>(path: string, client: Client | null, body: unknown, opts: { csrf?: boolean } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json' };
  if (client) {
    headers.cookie = client.cookie;
    if (opts.csrf !== false) headers[CSRF_HEADER] = client.csrf;
  }
  const res = await fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, headers: res.headers };
}

const parse = (c: Client | null, body: unknown = { text: "Kadıköy'den 2 saat, 6 kişi, göl kenarı", locale: 'tr-TR' }, opts = {}) =>
  call<ProblemBody>('/v1/assistant/parse', c, body, opts);
const narrate = (c: Client | null, body: unknown) => call<ProblemBody>('/v1/assistant/narrate', c, body);

async function setFlags(values: { ai: boolean; narration: boolean }): Promise<void> {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key = 'ai.enabled'", [values.ai]);
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key = 'ai.narration.enabled'", [values.narration]);
  app.get(FeatureFlags).invalidate();
}

function unavailable(r: { status: number; body: ProblemBody; headers: Headers }, reason: string, label: string): void {
  assert.deepEqual([r.status, r.body.code, r.body.reason], [503, 'ai-unavailable', reason], `${label}: ${JSON.stringify(r.body)}`);
  assert.match(r.headers.get('content-type') ?? '', /^application\/problem\+json/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(validate('#/components/schemas/Problem', r.body), [], label);
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv();
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await setFlags({ ai: false, narration: false });
  await app.close();
  await asOwner('DELETE FROM radar.radar_search WHERE user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [
    `asistan.%.${run}@example.test`,
  ]);
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`asistan.%.${run}@example.test`]);
});

test('AI kapalı (varsayılan): ayrıştırma ve anlatım 503 disabled; kapılar çalışır; Radar formu AI olmadan çalışır', async () => {
  await roomInWindow(10, 60);
  const flags = await asOwner<{ key: string; enabled: boolean }>(
    "SELECT key, enabled FROM platform.feature_flag WHERE key LIKE 'ai.%' ORDER BY key",
  );
  assert.deepEqual(flags, [
    { key: 'ai.enabled', enabled: false },
    { key: 'ai.narration.enabled', enabled: false },
    { key: 'ai.summary.enabled', enabled: false },
  ]);
  const ece = await newClient('ece');

  // Kullanıcı ve anonim: form geri dönüşü (AI-03 AC1); anlatım plan okunmadan döner (olmayan plan da 503).
  unavailable(await parse(ece), 'disabled', 'kullanıcı ayrıştırma');
  unavailable(await parse(null), 'disabled', 'anonim ayrıştırma');
  unavailable(await narrate(ece, { searchId: uuidv7(), planId: uuidv7() }), 'disabled', 'anlatım');

  // Kapılar AI kapalıyken de önce çalışır: şema (INP-01), CSRF (WEB-03).
  const long = await parse(ece, { text: 'a'.repeat(501) });
  assert.deepEqual([long.status, long.body.errors?.map((e) => [e.pointer, e.code])], [422, [['/text', 'max_length']]]);
  const extra = await parse(ece, { text: 'göl', model: 'x' });
  assert.equal(extra.status, 422);
  const badNarrate = await narrate(ece, { searchId: 'x', planId: uuidv7() });
  assert.equal(badNarrate.status, 422);
  assert.equal((await parse(ece, undefined, { csrf: false })).status, 403);

  // Radar formu AI'sız (AI-03 AC1: hiçbir Must hikâye AI'a bağlı değil); serbest metin his alanı yok sayılır.
  const search = await call<Schemas['RadarSearch']>('/v1/radar/searches', ece, {
    timeWindow: { preset: 'next_weekend' },
    origin: { districtId: S.districtKadikoy },
    maxDriveMinutes: 120,
    party: { adults: 2 },
    vibe: { tags: [{ tag: 'lakeside', required: false }], freeText: 'sakin bir göl kenarı' },
  });
  assert.equal(search.status, 201, JSON.stringify(search.body));
  assert.ok(search.body.plans.length > 0);

  // Anonim dakikalık sınır (`ai-anon`, 3/dk) AI kapalıyken de sayılır (RES-01): dördüncü istek 429.
  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  await r.flushdb();
  r.disconnect();
  for (let i = 0; i < 3; i++) unavailable(await parse(null), 'disabled', `anonim ${i}`);
  const limited = await parse(null);
  assert.deepEqual([limited.status, limited.body.code, limited.body.limitClass], [429, 'rate-limited', 'ai-anon']);
});

test('bayrak açık, AI servisi yok: ücretli çağrı yok, 503 unavailable; anlatımda iki bayrak ve önce yetki (404)', async () => {
  const r = new Redis(process.env.VALKEY_URL_TEST as string);
  await r.flushdb();
  r.disconnect();
  const ece = await newClient('ece2');
  const bora = await newClient('bora');
  const search = await call<Schemas['RadarSearch']>('/v1/radar/searches', ece, {
    timeWindow: { preset: 'next_weekend' },
    origin: { districtId: S.districtKadikoy },
    maxDriveMinutes: 120,
    party: { adults: 2 },
  });
  assert.equal(search.status, 201, JSON.stringify(search.body));
  const plan = search.body.plans[0];
  assert.ok(plan);
  const mine = { searchId: search.body.id, planId: plan.id };

  try {
    // Yalnız ana anahtar: ayrıştırma servise gider ama servis yok; anlatım bayrağı kapalı.
    await setFlags({ ai: true, narration: false });
    unavailable(await parse(ece), 'unavailable', 'ayrıştırma, servis yok');
    unavailable(await narrate(ece, mine), 'disabled', 'anlatım bayrağı kapalı');

    // Yalnız anlatım bayrağı: ana anahtar kapalıyken anlatım da kapalı.
    await setFlags({ ai: false, narration: true });
    unavailable(await narrate(ece, mine), 'disabled', 'ana anahtar kapalı');

    // İkisi açık: başkasının araması ve olmayan plan 404 (AZ-04); kendi planı 503 unavailable.
    await setFlags({ ai: true, narration: true });
    assert.equal((await narrate(bora, mine)).status, 404);
    assert.equal((await narrate(ece, { searchId: search.body.id, planId: uuidv7() })).status, 404);
    unavailable(await narrate(ece, mine), 'unavailable', 'anlatım, servis yok');
  } finally {
    await setFlags({ ai: false, narration: false });
  }
  unavailable(await parse(ece), 'disabled', 'yeniden kapalı');
});
