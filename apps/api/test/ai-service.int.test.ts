// AI servisi uçtan uca (AI-S; 42 §2; 40 §8.8; ARC-04, TOK-01, TOK-02, KEY-01, OPS-04). Gerçek PostgreSQL, gerçek
// ai süreci (Python, apps/ai/.venv); dışarıya istek yok.
// - worker yayın görünümlerinden imzalı referans paketini üretir; içerik değişmezse yeniden yazmaz.
// - ai yalnız açık anahtarlarla ve veritabanı bilgisi olmadan başlar; paketi doğrular, hazır olur.
// - api istemcisi servis JWT'siyle maskeleme ucunu çağırır; yanlış kimlik ve rezervasyonsuz LLM kapsamı reddedilir.
// - Eksik anahtarla ai başlamaz (KEY-01).
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { generateKeyPairSync, verify } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import type { INestApplicationContext } from '@nestjs/common';
import { seedSynthetic } from '@travel/db/seed';
import { AiServiceClient, serviceToken } from '../src/modules/assistant/ai-client.js';
import { AiStateReporter } from '../src/modules/assistant/ai-state-reporter.js';
import { AiReferenceHandler } from '../src/modules/assistant/reference.handler.js';
import { loadConfig } from '../src/platform/config.js';
import type { Db } from '../src/platform/database.js';
import { DATABASE } from '../src/platform/tokens.js';
import { migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';

const AI_DIR = fileURLToPath(new URL('../../../ai/', import.meta.url));
const PYTHON = join(AI_DIR, '.venv', 'bin', 'python');
const ed = () => generateKeyPairSync('ed25519');
const publicPem = (k: ReturnType<typeof ed>) => k.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const privatePem = (k: ReturnType<typeof ed>) => k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const apiKey = ed();
const referenceKey = ed();
let dir = '';
let worker: INestApplicationContext;
let ai: ChildProcess | undefined;
let aiBase = '';
let aiOutput = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

/** ai süreci: yalnız kendi ayarları; veritabanı, Valkey ya da api sırları ortamına konmaz (ARC-04, KEY-02). */
function aiEnv(port: number, over: Record<string, string> = {}): Record<string, string> {
  return {
    APP_PROFILE: 'ci',
    AI_HOST: '127.0.0.1',
    AI_PORT: String(port),
    AI_SVC_JWT_PUBLIC_KEY_API: publicPem(apiKey),
    AI_REFERENCE_PUBLIC_KEY: publicPem(referenceKey),
    AI_REFERENCE_TRANSPORT: 'file',
    AI_REFERENCE_DIR: dir,
    PYTHONDONTWRITEBYTECODE: '1',
    ...over,
  };
}

function runAi(env: Record<string, string>): ChildProcess {
  return spawn(PYTHON, ['-m', 'travel_ai'], { cwd: AI_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
}

async function waitReady(base: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${base}/readyz`);
      if (r.status === 200) return;
    } catch {
      // süreç henüz dinlemiyor
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`ai hazır olmadı: ${aiOutput.slice(-500)}`);
}

before(async () => {
  if (!existsSync(PYTHON)) throw new Error('apps/ai/.venv yok: `cd apps/ai && uv sync --frozen` çalıştırın');
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  dir = await mkdtemp(join(tmpdir(), 'travel-ai-ref-'));
  const port = await freePort();
  aiBase = `http://127.0.0.1:${port}`;
  useTestEnv({
    AI_REFERENCE_TRANSPORT: 'file',
    AI_REFERENCE_DIR: dir,
    AI_REFERENCE_SIGNING_KEY: privatePem(referenceKey),
    AI_SERVICE_URL: aiBase,
    AI_SVC_JWT_PRIVATE_KEY: privatePem(apiKey),
  });
  const { createWorkerApp } = await import('../src/worker-app.js');
  worker = await createWorkerApp();
});

after(async () => {
  ai?.kill('SIGTERM');
  await worker.close();
  await rm(dir, { recursive: true, force: true });
});

test('worker imzalı referans paketini üretir; içerik değişmezse yeniden yazmaz; konum ve kişisel veri yok', async () => {
  const handler = worker.get(AiReferenceHandler);
  const first = await handler.run(new Date('2026-12-17T02:35:00Z'));
  assert.equal(first.status, 'written');
  const again = await handler.run(new Date('2026-12-18T02:35:00Z'));
  assert.deepEqual(again, { status: 'unchanged', version: first.status === 'written' ? first.version : '' });

  const envelope = JSON.parse(await readFile(join(dir, 'reference.json'), 'utf8')) as { payload: string; signature: string };
  const payload = Buffer.from(envelope.payload, 'base64');
  assert.ok(verify(null, payload, referenceKey.publicKey, Buffer.from(envelope.signature, 'base64')));
  const body = JSON.parse(payload.toString('utf8')) as {
    tags: { code: string }[];
    districts: Record<string, unknown>[];
    regions: Record<string, unknown>[];
    generatedAt: string;
  };
  assert.equal(body.generatedAt, '2026-12-17T02:35:00.000Z');
  assert.ok(body.tags.some((t) => t.code === 'lakeside'));
  assert.ok(body.districts.length > 0 && body.regions.length > 0);
  assert.deepEqual(Object.keys(body.districts[0] ?? {}).sort(), ['district', 'id', 'province']);
  assert.deepEqual(Object.keys(body.regions[0] ?? {}).sort(), ['id', 'name', 'slug']);
});

test('ai paketi doğrular ve hazır olur; api servis JWT ile maskeler; yanlış kimlik ve rezervasyonsuz LLM reddedilir', async () => {
  ai = runAi(aiEnv(Number(new URL(aiBase).port)));
  ai.stdout?.on('data', (d: Buffer) => (aiOutput += d.toString()));
  ai.stderr?.on('data', (d: Buffer) => (aiOutput += d.toString()));
  await waitReady(aiBase);
  const ready = (await (await fetch(`${aiBase}/readyz`)).json()) as { snapshotVersion: string };
  const written = JSON.parse(Buffer.from((JSON.parse(await readFile(join(dir, 'reference.json'), 'utf8')) as { payload: string }).payload, 'base64').toString()) as {
    version: string;
  };
  assert.equal(ready.snapshotVersion, written.version);

  const client = new AiServiceClient(loadConfig());
  const text = "Kadıköy'den Ayşe ile çıkıyoruz, tel 0532 123 45 67, annem astımlı";
  const r = await client.mask(text);
  assert.deepEqual(r, {
    masked: "Kadıköy'den [AD1] ile çıkıyoruz, tel [TELEFON], annem [SAĞLIK]",
    blocked: false,
    sensitiveOmitted: true,
    snapshotVersion: written.version,
    maskingVersion: 1,
  });
  assert.deepEqual(await client.mask('hesap no 12345678'), { ...r, masked: null, blocked: true, sensitiveOmitted: false });

  const post = (headers: Record<string, string>, path = '/internal/v1/mask') =>
    fetch(`${aiBase}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ text: 'merhaba' }) });
  assert.equal((await post({})).status, 401);
  // Başka amaçlı anahtar (referans paketi anahtarı) ya da worker kimliği taşıyan api imzası.
  assert.equal((await post({ authorization: `Bearer ${serviceToken(referenceKey.privateKey, 'api', 'ai:mask', new Date())}` })).status, 401);
  assert.equal((await post({ authorization: `Bearer ${serviceToken(apiKey.privateKey, 'worker', 'ai:mask', new Date())}` })).status, 401);
  const llm = await post({ authorization: `Bearer ${serviceToken(apiKey.privateKey, 'api', 'ai:parse', new Date())}` }, '/internal/v1/parse');
  assert.deepEqual([llm.status, ((await llm.json()) as { code: string }).code], [403, 'budget_reservation_missing']);
  for (const path of ['/docs', '/openapi.json']) assert.equal((await fetch(`${aiBase}${path}`)).status, 404);
  // Durum bildirimi (ADM-11): gerçek yanıt kapalı küme denetiminden geçer; istem metni ve anahtar taşımaz, LLM çağrılmaz.
  const reporter = new AiStateReporter(loadConfig(), worker.get<Db>(DATABASE, { strict: false }), client);
  const seen = await reporter.observe();
  assert.deepEqual([seen.state, seen.error, seen.report?.ready, seen.report?.llm.configured, seen.report?.reference?.version], ['ready', null, true, false, written.version]);
  assert.match(seen.report?.promptVersions.parse ?? '', /^parse-1\.[0-9a-f]{12}$/);
  assert.deepEqual([seen.report?.evaluation?.passed, seen.report?.evaluation?.mode], [true, 'cassette']);
  assert.deepEqual(seen.report?.evaluation?.promptVersions, seen.report?.promptVersions, 'eval sonucu çalışan istem sürümleriyle: `python -m travel_ai.evals --gate --write-result`');
  assert.ok(JSON.stringify(seen.report).length < 8000, '0081 rapor sınırı');
  assert.equal((await post({ authorization: `Bearer ${serviceToken(apiKey.privateKey, 'api', 'ai:mask', new Date())}` }, '/internal/v1/status')).status, 403);
  const away = new AiStateReporter(loadConfig(), worker.get<Db>(DATABASE, { strict: false }), new AiServiceClient({ ...loadConfig(), aiService: { ...loadConfig().aiService!, baseUrl: `http://127.0.0.1:${await freePort()}` } }));
  assert.equal((await away.observe()).state, 'unreachable');
  // ai logu metni taşımaz (LOG-02).
  assert.ok(!aiOutput.includes('Ayşe') && !aiOutput.includes('0532') && !aiOutput.includes('12345678'), 'ai logunda metin');
});

test('eksik ya da aynı anahtarla ai başlamaz (KEY-01, TOK-02)', async () => {
  const exit = (env: Record<string, string>) =>
    new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const p = runAi(env);
      let stderr = '';
      p.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
      p.on('exit', (code) => resolve({ code, stderr }));
    });
  const port = await freePort();
  const missing = await exit(aiEnv(port, { AI_SVC_JWT_PUBLIC_KEY_API: '' }));
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /AI_SVC_JWT_PUBLIC_KEY_API gerekli/);
  const shared = await exit(aiEnv(port, { AI_REFERENCE_PUBLIC_KEY: publicPem(apiKey) }));
  assert.equal(shared.code, 1);
  assert.match(shared.stderr, /farklı olmalı/);
  assert.ok(!shared.stderr.includes('BEGIN PUBLIC KEY'));
});
