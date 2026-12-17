// Grup kararı özeti uçtan uca (AI-04; PRD AI-04 AC1; 42 §3 UC-3; 43-openapi summarizeTripDecisions; AI-01, AI-02,
// AI-03, AZ-01, WEB-03, LOG-02). Gerçek PostgreSQL + Valkey, gerçek ai süreci (apps/ai/.venv) ve senaryolu model
// (`AI_LLM_PROVIDER=scripted`): ağa ve ücretli bir modele çıkılmaz.
// - Yetki trips'in okumasında: plan dışı kullanıcı 404, misafir üye özet alır.
// - Bayrak kapalıyken şablon; açıkken yalnız sayı ve kimlik giden olgularla AI metni, defterde `summary` satırı.
// - Sonuç iddiası (kesinleşti) ai'da reddedilir: şablon döner, defter rejected_output; ai logu metinsiz.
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
import { seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { AiReferenceHandler } from '../src/modules/assistant/reference.handler.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { dateLabel } from '../src/modules/trips/poll-rules.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { canonicalJson } from '../src/platform/idempotency.js';
import { DATABASE } from '../src/platform/tokens.js';
import { uuidv7 } from '../src/platform/uuidv7.js';
import { asOwner, ensureScriptedPrice, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Summary = Schemas['DecisionSummary'];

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
let notice = '';

interface Client {
  jar: Map<string, string>;
}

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

async function newUser(label: string): Promise<Client> {
  const [u] = await asOwner<{ id: string }>(
    "INSERT INTO identity.app_user (email_normalized, display_name, signup_via) VALUES ($1, 'Ece', 'admin_seed') RETURNING id",
    [`ozet.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  return { jar: new Map([[SESSION_COOKIE, s.token], [CSRF_COOKIE, issueCsrfToken(process.env.CSRF_KEY as string, s.id)]]) };
}

function absorb(client: Client, setCookies: string[]): void {
  for (const line of setCookies) {
    const [pair] = line.split(';');
    const eq = (pair ?? '').indexOf('=');
    const name = (pair ?? '').slice(0, eq);
    const value = (pair ?? '').slice(eq + 1);
    if (/Max-Age=0(;|$)/.test(line) || value === '') client.jar.delete(name);
    else client.jar.set(name, value);
  }
}

async function call<T>(method: string, path: string, client: Client | null, body?: unknown, extra: Record<string, string> = {}, csrf = true) {
  const headers: Record<string, string> = { origin: ORIGIN, ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (client && client.jar.size > 0) {
    headers.cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const token = client.jar.get(CSRF_COOKIE);
    if (method !== 'GET' && token !== undefined && csrf) headers[CSRF_HEADER] = token;
  }
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  if (client) absorb(client, res.headers.getSetCookie());
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T & { code?: string }, headers: res.headers };
}

const key = () => `k-${uuidv7()}`;
function localDay(days: number): string {
  return new Date(Date.now() + 3 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
}
const range = (start: number, end: number) => ({ startDate: localDay(start), endDate: localDay(end) });

async function summarize(client: Client | null, tripId: string, csrf = true) {
  const r = await call<Summary>('POST', `/v1/trips/${tripId}/decision-summary`, client, undefined, {}, csrf);
  if (r.status === 200) assert.deepEqual(validate('#/components/schemas/DecisionSummary', r.body), [], JSON.stringify(r.body));
  return r;
}

/** Plan, organizatör, kayıtlı üye ve misafir; tarih oylaması (iki seçenek) ve oylar. */
async function party(tag: string) {
  const org = await newUser(`${tag}-org`);
  const deniz = await newUser(`${tag}-deniz`);
  const t = await call<Schemas['Trip']>('POST', '/v1/trips', org, { title: 'Göl kampı' }, { 'idempotency-key': key() });
  assert.equal(t.status, 201, JSON.stringify(t.body));
  const inv = await call<Schemas['TripInviteCreated']>('POST', `/v1/trips/${t.body.id}/invites`, org, { maxUses: 10 }, { 'idempotency-key': key() });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  const guest: Client = { jar: new Map() };
  const join = (c: Client, body: Record<string, unknown>) =>
    call<Schemas['JoinResult']>('POST', `/v1/invites/${inv.body.token}/join`, c, { privacyNoticeVersion: notice, ...body }, { 'idempotency-key': key() });
  assert.equal((await join(guest, { displayName: 'Mert' })).status, 201);
  assert.equal((await join(deniz, {})).status, 201);
  return { tripId: t.body.id, org, deniz, guest };
}

async function datePoll(org: Client, tripId: string): Promise<Schemas['Poll']> {
  const r = await call<Schemas['Poll']>('POST', `/v1/trips/${tripId}/polls`, org, { type: 'date', options: [range(5, 6), range(12, 13)] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

async function vote(c: Client, tripId: string, poll: Schemas['Poll'], values: ('yes' | 'maybe' | 'no')[]) {
  const votes = poll.options.map((o, i) => ({ optionId: o.id, value: values[i] })).filter((v) => v.value !== undefined);
  const r = await call<Schemas['Poll']>('PUT', `/v1/trips/${tripId}/polls/${poll.id}/votes/me`, c, { votes });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

/** ScriptedLlm anahtarı: ai'daki `canonical_facts` (sıralı anahtar, boşluksuz) özetinin ilk 16 hanesi. */
const scriptKey = (facts: unknown) => createHash('sha256').update(canonicalJson(facts)).digest('hex').slice(0, 16);

async function setScript(entries: Record<string, unknown[]>): Promise<void> {
  await new Promise((r) => setTimeout(r, 15));
  await writeFile(script, JSON.stringify(entries));
}

async function setFlags(on: boolean): Promise<void> {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key IN ('ai.enabled', 'ai.summary.enabled')", [on]);
  app.get(FeatureFlags).invalidate();
}

/** Bu koşunun kullanıcılarının özet satırları (defterde kullanıcı kimliği yok; takma aktör kimliğiyle). */
const ledger = () =>
  asOwner<{ purpose: string; status: string }>(
    `SELECT purpose, status FROM assistant.ai_call_ledger
      WHERE purpose = 'summary' AND actor_ref IN (SELECT ai_actor_ref FROM identity.app_user WHERE email_normalized LIKE $1)
      ORDER BY created_at, id`,
    [`ozet.%.${run}@example.test`],
  );

before(async () => {
  if (!existsSync(PYTHON)) throw new Error('apps/ai/.venv yok: `cd apps/ai && uv sync --frozen` çalıştırın');
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await ensureScriptedPrice();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  valkey = new Redis(url);
  await valkey.flushdb();

  dir = await mkdtemp(join(tmpdir(), 'travel-ai-summary-'));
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
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      read: [{ limit: 1000, windowSeconds: 60 }],
      write: [{ limit: 1000, windowSeconds: 60 }],
      vote: [{ limit: 1000, windowSeconds: 60 }],
      ai: [{ limit: 1000, windowSeconds: 60 }],
      'invite-preview': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join': [{ limit: 500, windowSeconds: 3_600 }],
      'invite-join-token': [{ limit: 500, windowSeconds: 3_600 }],
    }),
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
  notice = process.env.PRIVACY_NOTICE_VERSION ?? '';
});

after(async () => {
  ai?.kill('SIGTERM');
  await setFlags(false);
  await app.close();
  await worker.close();
  valkey.disconnect();
  await rm(dir, { recursive: true, force: true });
});

test('bayrak kapalı: şablon; yetki trips okumasında (plan dışı 404, kimliksiz 401, CSRF yok 403); misafir de özet alır', async () => {
  await setFlags(false);
  const { tripId, org, deniz, guest } = await party('sablon');
  const empty = await summarize(org, tripId);
  assert.deepEqual([empty.status, empty.body.source, empty.body.reason, empty.body.text], [200, 'template', 'no_votes', 'Bu planda henüz oylama yok.']);
  assert.equal(empty.headers.get('cache-control'), 'private, no-store');

  const poll = await datePoll(org, tripId);
  const noVotes = await summarize(deniz, tripId);
  assert.deepEqual([noVotes.body.reason, noVotes.body.text], ['no_votes', 'Tarih oylamasında henüz oy yok.']);

  await vote(org, tripId, poll, ['yes', 'no']);
  await vote(deniz, tripId, poll, ['yes', 'maybe']);
  await vote(guest, tripId, poll, ['maybe', 'yes']);
  const label = dateLabel(poll.options[0]!.startDate!, poll.options[0]!.endDate!);
  const r = await summarize(guest, tripId);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { source: 'template', text: `Tarih oylamasında öndeki seçenek ${label}: 3 kişiden 2 kişi uygun diyor.`, reason: 'disabled' });

  const stranger = await newUser('sablon-yabanci');
  const other = await summarize(stranger, tripId);
  assert.deepEqual([other.status, other.body.code], [404, 'not-found']);
  assert.equal((await summarize(null, tripId)).status, 401);
  assert.equal((await summarize(org, tripId, false)).status, 403);
  assert.deepEqual(await ledger(), [], 'bayrak kapalıyken rezervasyon yok');
});

test('AI açık: yalnız sayı giden olgularla doğrulanmış metin, defterde summary ok, ikinci istek önbellekten; iddia reddedilir', async () => {
  const { tripId, org, deniz, guest } = await party('ai');
  const poll = await datePoll(org, tripId);
  await vote(org, tripId, poll, ['yes', 'no']);
  await vote(deniz, tripId, poll, ['yes', 'maybe']);
  await vote(guest, tripId, poll, ['yes', 'yes']);
  const label = dateLabel(poll.options[0]!.startDate!, poll.options[0]!.endDate!);
  const facts = { date: { leaders: [{ id: 'd1', maybe: 0, no: 0, yes: 3 }], status: 'open' }, members: 3, plan: null };
  await setScript({
    [scriptKey(facts)]: [{ output: { sentences: ['Tarih oylamasında {{D:d1}} önde: {{N:members}} kişiden {{N:d1.yes}} kişi uygun diyor.'] } }],
  });
  await setFlags(true);
  try {
    const r = await summarize(org, tripId);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body, { source: 'ai', text: `Tarih oylamasında ${label} önde: 3 kişiden 3 kişi uygun diyor.`, reason: null });
    assert.deepEqual(await ledger(), [{ purpose: 'summary', status: 'ok' }]);
    assert.ok(aiOutput.includes('"event": "ai.summary.completed"'));
    assert.ok(!aiOutput.includes('uygun diyor') && !aiOutput.includes(label), 'ai logunda metin');

    // Aynı oy durumu önbellekte: model artık reddetse de aynı metin, yeni rezervasyon yok.
    await setScript({ [scriptKey(facts)]: [{ stopReason: 'refusal' }] });
    const again = await summarize(deniz, tripId);
    assert.deepEqual(again.body, r.body);
    assert.equal((await ledger()).length, 1);

    // Oy değişince olgular değişir; sonuç iddiası (kesinleşti) ai'da reddedilir: şablon döner.
    await vote(guest, tripId, poll, ['no', 'yes']);
    const changed = { date: { leaders: [{ id: 'd1', maybe: 0, no: 1, yes: 2 }], status: 'open' }, members: 3, plan: null };
    await setScript({ [scriptKey(changed)]: [{ output: { sentences: ['Tarih {{D:d1}} olarak kesinleşti.'] } }] });
    const rejected = await summarize(org, tripId);
    assert.deepEqual(rejected.body, { source: 'template', text: `Tarih oylamasında öndeki seçenek ${label}: 3 kişiden 2 kişi uygun diyor.`, reason: 'validation_failed' });
    assert.deepEqual((await ledger()).map((x) => x.status), ['ok', 'rejected_output']);
    assert.ok(aiOutput.includes('"event": "ai.summary.rejected"'));
    assert.ok(!aiOutput.includes('kesinleşti'), 'ai logunda model çıktısı');
  } finally {
    await setFlags(false);
  }
});
