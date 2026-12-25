// Plan anlatımı uçtan uca (AI-02; PRD AI-02 AC1–AC4, AI-03 AC2–AC4; 42 §3 UC-2, §6, §13, §14; 43-api §8; AI-01,
// AI-02, ARC-05, EXC-01, LOG-02, API-05). Gerçek PostgreSQL + Valkey, sentetik katalog, gerçek ai süreci
// (apps/ai/.venv) ve senaryolu model (`AI_LLM_PROVIDER=scripted`): ağa ve ücretli bir modele çıkılmaz.
// - api olguları (değer ve ad yok) ai'a gönderir; model yer tutuculu cümleler yazar; ai V1–V7, api R1–R4 denetler;
//   cümleler `text/event-stream` olarak akar. Senaryo anahtarı olguların kanonik JSON özetidir.
// - Sayı içeren cümle (V4), yasak sözcük, model reddi: hiçbir cümle gitmez, şablon `fallback` ile gider.
// - Aynı olgular önbellekten (LLM yok); aynı Idempotency-Key tekrarı aynı olayları verir; ai logu metin taşımaz.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { buildNarration, type Narration } from '../src/modules/assistant/narration.js';
import { AiReferenceHandler } from '../src/modules/assistant/reference.handler.js';
import { CatalogRadarReads } from '../src/modules/catalog/index.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { RadarNarrationSource } from '../src/modules/radar/index.js';
import { type Principal, SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { canonicalJson } from '../src/platform/idempotency.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, ensureScriptedPrice, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const AI_DIR = fileURLToPath(new URL('../../../ai/', import.meta.url));
const PYTHON = join(AI_DIR, '.venv', 'bin', 'python');
const ORIGIN = 'http://127.0.0.1:3000';
const run = Date.now().toString(36);
const ed = () => generateKeyPairSync('ed25519');
const pem = (k: ReturnType<typeof ed>, part: 'public' | 'private') =>
  part === 'public' ? k.publicKey.export({ type: 'spki', format: 'pem' }).toString() : k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const apiKey = ed();
const referenceKey = ed();
let dir = '';
let script = '';
let worker: INestApplicationContext;
let app: NestExpressApplication;
let ai: ChildProcess | undefined;
let aiOutput = '';
let base = '';
let valkey: Redis;

interface Client {
  userId: string;
  cookie: string;
  csrf: string;
}
interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

/** ScriptedLlm anahtarı: olguların kanonik JSON'unun (Python `sort_keys`, boşluksuz) SHA-256 özetinin ilk 16 hanesi. */
const scriptKey = (n: Narration) => createHash('sha256').update(canonicalJson(n.facts)).digest('hex').slice(0, 16);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function waitReady(url: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${url}/readyz`)).status === 200) return;
    } catch {
      // süreç henüz dinlemiyor
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`ai hazır olmadı: ${aiOutput.slice(-500)}`);
}

async function newClient(label: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Deniz', 'admin_seed') RETURNING id",
    [`anlatim.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { userId: u.id, cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

function headers(c: Client, extra: Record<string, string> = {}): Record<string, string> {
  return { origin: ORIGIN, 'content-type': 'application/json', cookie: c.cookie, [CSRF_HEADER]: c.csrf, ...extra };
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .filter((block) => block.trim() !== '' && !block.startsWith(':'))
    .map((block) => {
      const lines = block.split('\n');
      const event = lines.find((l) => l.startsWith('event: '))?.slice(7) ?? '';
      const data = JSON.parse(lines.find((l) => l.startsWith('data: '))?.slice(6) ?? '{}') as Record<string, unknown>;
      return { event, data };
    });
}

async function narrate(c: Client, body: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}/v1/assistant/narrate`, { method: 'POST', headers: headers(c, extra), body: JSON.stringify(body) });
  const text = await res.text();
  const events = res.headers.get('content-type')?.startsWith('text/event-stream') ? parseSse(text) : [];
  // Her olay sözleşmedeki `NarrationEvent` şemasına uyar.
  for (const e of events) assert.deepEqual(validate('#/components/schemas/NarrationEvent', e), [], JSON.stringify(e));
  return { status: res.status, headers: res.headers, text, events };
}

async function setScript(entries: Record<string, unknown[]>): Promise<void> {
  // mtime değişsin: ai dosyayı her çağrıda mtime'a bakarak yeniden okur.
  await new Promise((r) => setTimeout(r, 15));
  await writeFile(script, JSON.stringify(entries));
}

async function setFlags(on: boolean): Promise<void> {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key IN ('ai.enabled', 'ai.narration.enabled')", [on]);
  app.get(FeatureFlags).invalidate();
}

async function searchAndNarration(c: Client): Promise<{ ids: { searchId: string; planId: string }; n: Narration }> {
  const res = await fetch(`${base}/v1/radar/searches`, {
    method: 'POST',
    headers: headers(c),
    body: JSON.stringify({
      timeWindow: { preset: 'next_weekend' },
      origin: { districtId: S.districtKadikoy },
      maxDriveMinutes: 150,
      party: { adults: 4 },
      vibe: { tags: [{ tag: 'lakeside', required: false }] },
    }),
  });
  const search = (await res.json()) as Schemas['RadarSearch'];
  assert.equal(res.status, 201, JSON.stringify(search));
  const plan = search.plans[0];
  assert.ok(plan);
  const ids = { searchId: search.id, planId: plan.id };
  const principal = { kind: 'user', userId: c.userId, sessionId: 'x' } as unknown as Principal;
  const full = await app.get(RadarNarrationSource).plan(principal, ids.searchId, ids.planId);
  return { ids, n: buildNarration(full, await app.get(CatalogRadarReads).tagLabels()) };
}

/** Planın sahip olduğu olgu ve uyarılara göre geçerli yer tutuculu cümleler. */
function goodSentences(n: Narration): string[] {
  const first = n.facts.facts.includes('driveMinutes') ? '{{P:name}}, {{P:region}} bölgesinde; yol {{F:driveMinutes}}.' : '{{P:name}}, {{P:region}} bölgesinde.';
  const required = n.facts.warnings.filter((w) => ['storm', 'heavy_rain', 'strong_wind'].includes(w));
  const second = required.length > 0 ? `Dikkat: ${required.map((w) => `{{W:${w}}}`).join(' ve ')}.` : 'Sakin bir hafta sonu için uygun görünüyor.';
  return [first, second];
}

before(async () => {
  if (!existsSync(PYTHON)) throw new Error('apps/ai/.venv yok: `cd apps/ai && uv sync --frozen` çalıştırın');
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await ensureScriptedPrice();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  valkey = new Redis(url);
  await valkey.flushdb();

  dir = await mkdtemp(join(tmpdir(), 'travel-ai-narrate-'));
  script = join(dir, 'script.json');
  await writeFile(script, '{}');
  const port = await freePort();
  const aiBase = `http://127.0.0.1:${port}`;
  useTestEnv({
    AI_REFERENCE_TRANSPORT: 'file',
    AI_REFERENCE_DIR: dir,
    AI_REFERENCE_SIGNING_KEY: pem(referenceKey, 'private'),
    AI_SERVICE_URL: aiBase,
    AI_SVC_JWT_PRIVATE_KEY: pem(apiKey, 'private'),
    AI_MODEL_ID: 'scripted',
  });
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
  await worker.get(AiReferenceHandler).run(new Date());

  ai = spawn(PYTHON, ['-m', 'travel_ai'], {
    cwd: AI_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      APP_PROFILE: 'ci',
      AI_HOST: '127.0.0.1',
      AI_PORT: String(port),
      AI_SVC_JWT_PUBLIC_KEY_API: pem(apiKey, 'public'),
      AI_REFERENCE_PUBLIC_KEY: pem(referenceKey, 'public'),
      AI_REFERENCE_TRANSPORT: 'file',
      AI_REFERENCE_DIR: dir,
      AI_LLM_PROVIDER: 'scripted',
      AI_LLM_SCRIPT_FILE: script,
      PYTHONDONTWRITEBYTECODE: '1',
    },
  });
  ai.stdout?.on('data', (d: Buffer) => (aiOutput += d.toString()));
  ai.stderr?.on('data', (d: Buffer) => (aiOutput += d.toString()));
  await waitReady(aiBase);

  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  await setFlags(true);
});

after(async () => {
  ai?.kill('SIGTERM');
  await setFlags(false);
  await app.close();
  await worker.close();
  valkey.disconnect();
  await rm(dir, { recursive: true, force: true });
  await asOwner('DELETE FROM radar.radar_search WHERE user_id IN (SELECT id FROM identity.app_user WHERE email_normalized LIKE $1)', [
    `anlatim.%.${run}@example.test`,
  ]);
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`anlatim.%.${run}@example.test`]);
});

test('doğrulanmış cümleler SSE ile akar; olgular değer ve ad taşımaz; aynı olgular önbellekten; ai logu metinsiz', async () => {
  const c = await newClient('akis');
  const { ids, n } = await searchAndNarration(c);
  assert.ok(!/\d/.test(canonicalJson(n.facts)), 'olgularda rakam');
  assert.ok(!canonicalJson(n.facts).includes(n.names.name ?? '§'), 'olgularda tesis adı');
  await setScript({ [scriptKey(n)]: [{ output: { sentences: goodSentences(n) } }] });

  const r = await narrate(c, ids);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.headers.get('content-type'), 'text/event-stream; charset=utf-8');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.equal(r.headers.get('x-accel-buffering'), 'no');
  assert.ok(!/^id:/m.test(r.text), 'SSE id alanı yok (API-05)');
  assert.deepEqual(
    r.events.map((e) => e.event),
    ['sentence', 'sentence', 'done'],
    r.text,
  );
  const first = r.events[0]!.data as { index: number; text: string };
  assert.equal(first.index, 0);
  assert.ok(first.text.startsWith(`${n.names.name}, ${n.names.region} bölgesinde`), first.text);
  if (n.values.driveMinutes) assert.ok(first.text.includes(n.values.driveMinutes.text));
  assert.ok(!r.text.includes('{{'), 'doldurulmamış yer tutucu');
  assert.deepEqual(Object.keys(r.events[2]!.data).sort(), ['narrationId', 'sentenceCount', 'status']);
  assert.equal(r.events[2]!.data.status, 'completed');

  // LOG-02: ai logu metni, adı ve değeri taşımaz; olay sayı ve kod taşır.
  assert.ok(aiOutput.includes('"event": "ai.narrate.completed"'));
  assert.ok(!aiOutput.includes('bölgesinde') && !aiOutput.includes(n.names.region ?? '§'), 'ai logunda metin');

  // Aynı olgular 3 saat önbellekte: model artık reddetse de cümleler aynı.
  await setScript({ [scriptKey(n)]: [{ stopReason: 'refusal' }] });
  const again = await narrate(c, ids);
  assert.deepEqual(again.events.slice(0, 2), r.events.slice(0, 2));
});

test('sayı içeren cümle, yasak sözcük ve model reddi: hiçbir cümle gitmez, şablon fallback ile gider', async () => {
  const c = await newClient('ret');
  const { ids, n } = await searchAndNarration(c);
  // Son sütun: panelin gördüğü neden (A-15).
  const cases: [unknown[], string, string | null, string][] = [
    [[{ output: { sentences: ['{{P:name}} için yol 2 saat sürer.'] } }], 'validation_failed', 'ai.narrate.rejected', 'v4_numeric_in_text'],
    [[{ output: { sentences: ['{{P:name}} garantili bir yer.'] } }], 'validation_failed', 'ai.narrate.rejected', 'v5_forbidden_term'],
    [[{ stopReason: 'refusal' }], 'content_filter', 'ai.narrate.failed', 'refusal'],
    [[{ raw: 'düz metin' }], 'ai_error', 'ai.narrate.failed', 'schema'],
  ];
  for (const [steps, reason, aiEvent, code] of cases) {
    for (const k of await valkey.keys('ainarr:*')) if (!k.startsWith('ainarr:n:') && !k.startsWith('ainarr:r:')) await valkey.del(k);
    await setScript({ [scriptKey(n)]: steps });
    const r = await narrate(c, ids);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(
      r.events.map((e) => e.event),
      ['fallback', 'done'],
      `${reason}: ${r.text}`,
    );
    assert.deepEqual(r.events[0]!.data, { text: n.template, reason });
    assert.equal(r.events[1]!.data.status, 'fallback');
    assert.ok(!r.text.includes('2 saat') && !r.text.includes('garantili'));
    if (aiEvent) assert.ok(aiOutput.includes(`"event": "${aiEvent}"`), aiEvent);
    const [row] = await asOwner<{ code: string | null; v: string | null }>("SELECT error_code AS code, prompt_version AS v FROM assistant.ai_call_ledger WHERE purpose = 'narrate' ORDER BY created_at DESC, id DESC LIMIT 1");
    assert.equal(row?.code, code);
    if (reason === 'validation_failed') assert.match(row?.v ?? '', /^narrate-1\.[0-9a-f]{12}$/);
  }
  assert.ok(!aiOutput.includes('garantili'), 'ai logunda model çıktısı');
});

test('aynı Idempotency-Key tekrarı aynı olayları verir; başka plan önce yetkiyle okunur (404)', async () => {
  const c = await newClient('tekrar');
  const { ids, n } = await searchAndNarration(c);
  await setScript({ [scriptKey(n)]: [{ output: { sentences: goodSentences(n) } }] });
  const key = { 'idempotency-key': `anlatim-${run}-0001` };
  const first = await narrate(c, ids, key);
  assert.equal(first.status, 200);
  await setScript({ [scriptKey(n)]: [{ stopReason: 'refusal' }] });
  for (const k of await valkey.keys('ainarr:c:*')) await valkey.del(k);
  const replay = await narrate(c, ids, key);
  assert.deepEqual(replay.events, first.events);
  const other = await narrate(c, { ...ids, planId: '01938a30-2222-7ccc-9ddd-000000000099' }, key);
  // Başka plan önce yetkiyle okunur (görünmeyen plan 404); görünen başka bir planda anahtar 422 olurdu.
  assert.equal(other.status, 404);
  assert.match(other.headers.get('content-type') ?? '', /^application\/problem\+json/);
});

test('akış başlamadan dönen hata JSON problemdir: başkasının planı 404, devre kesici açıkken 503 disabled', async () => {
  const owner = await newClient('sahip');
  const stranger = await newClient('yabanci');
  const { ids } = await searchAndNarration(owner);
  const notMine = await narrate(stranger, ids);
  assert.equal(notMine.status, 404);
  assert.match(notMine.headers.get('content-type') ?? '', /^application\/problem\+json/);

  // Devre kesici veritabanındadır (0081); önbellek boşalsa da açık kalır.
  await asOwner('UPDATE assistant.narration_breaker SET open = true, opened_at = now(), sample_count = 50, rejected_count = 5');
  try {
    const open = await narrate(owner, ids);
    const body = JSON.parse(open.text) as { code: string; reason: string };
    assert.deepEqual([open.status, body.code, body.reason], [503, 'ai-unavailable', 'disabled']);
  } finally {
    await asOwner('UPDATE assistant.narration_breaker SET open = false, opened_at = NULL, sample_count = NULL, rejected_count = NULL');
  }
});
