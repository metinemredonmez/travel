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
type Action = Schemas['AiAction'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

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
  assert.deepEqual(r.body, { source: 'template', text: `Tarih oylamasında öndeki seçenek ${label}: 3 kişiden 2 kişi uygun diyor.`, reason: 'disabled', actionId: null });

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
    assert.match(String(r.body.actionId), UUID);
    assert.deepEqual(r.body, { source: 'ai', text: `Tarih oylamasında ${label} önde: 3 kişiden 3 kişi uygun diyor.`, reason: null, actionId: r.body.actionId });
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
    assert.deepEqual(rejected.body, { source: 'template', text: `Tarih oylamasında öndeki seçenek ${label}: 3 kişiden 2 kişi uygun diyor.`, reason: 'validation_failed', actionId: null });
    assert.deepEqual((await ledger()).map((x) => x.status), ['ok', 'rejected_output']);
    assert.ok(aiOutput.includes('"event": "ai.summary.rejected"'));
    assert.ok(!aiOutput.includes('kesinleşti'), 'ai logunda model çıktısı');
  } finally {
    await setFlags(false);
  }
});

/** AI işlem kaydı (BE-A G-02) yardımcıları. */
async function actions(client: Client | null, tripId: string) {
  const r = await call<Schemas['AiActionList']>('GET', `/v1/trips/${tripId}/ai-actions`, client);
  if (r.status === 200) {
    assert.deepEqual(validate('#/components/schemas/AiActionList', r.body), [], JSON.stringify(r.body));
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
  }
  return r;
}
async function transition(client: Client | null, tripId: string, actionId: string, verb: 'approve' | 'undo', body: unknown) {
  const r = await call<Action>('POST', `/v1/trips/${tripId}/ai-actions/${actionId}/${verb}`, client, body);
  if (r.status === 200) assert.deepEqual(validate('#/components/schemas/AiAction', r.body), [], JSON.stringify(r.body));
  return r;
}
const memberOf = async (tripId: string, role: string) =>
  (await asOwner<{ id: string }>('SELECT id FROM trips.trip_member WHERE trip_id = $1 AND role = $2 ORDER BY joined_at LIMIT 1', [tripId, role]))[0]?.id;
const audits = (tripId: string) =>
  asOwner<{ action: string; object_id: string; after: Record<string, unknown> | null }>(
    "SELECT action, object_id, after FROM platform.audit_log WHERE trip_id = $1 AND action IN ('trips.ai_action.approve', 'trips.ai_action.undo', 'trips.trip.ai_setting') ORDER BY occurred_at, id",
    [tripId],
  );

test('AI işlem kaydı (BE-A G-02): AI metni kayda yazılır ve herkes görür; organizatör onaylar, yenisi yerini alır; geri alma kesin; plan ve kişisel anahtar kapalıyken şablon', async () => {
  const { tripId, org, deniz, guest } = await party('kayit');
  const orgId = await memberOf(tripId, 'organizer');
  const denizId = await memberOf(tripId, 'member');
  const poll = await datePoll(org, tripId);
  await vote(org, tripId, poll, ['yes', 'no']);
  await vote(deniz, tripId, poll, ['yes', 'maybe']);
  await vote(guest, tripId, poll, ['maybe', 'yes']);
  const label = dateLabel(poll.options[0]!.startDate!, poll.options[0]!.endDate!);
  const sentence = 'Tarih oylamasında {{D:d1}} önde: {{N:members}} kişiden {{N:d1.yes}} kişi uygun diyor.';
  const f1 = { date: { leaders: [{ id: 'd1', maybe: 1, no: 0, yes: 2 }], status: 'open' }, members: 3, plan: null };
  const f2 = { date: { leaders: [{ id: 'd1', maybe: 0, no: 1, yes: 2 }], status: 'open' }, members: 3, plan: null };
  const f3 = { date: { leaders: [{ id: 'd1', maybe: 0, no: 0, yes: 3 }], status: 'open' }, members: 3, plan: null };
  await setScript(Object.fromEntries([f1, f2, f3].map((f) => [scriptKey(f), [{ output: { sentences: [sentence] } }]])));
  await setFlags(true);
  try {
    // 1) Üye ister: AI metni kayda taslak olarak yazılır; yanıt kaydın kimliğini taşır.
    const first = await summarize(deniz, tripId);
    assert.deepEqual([first.status, first.body.source, first.body.text], [200, 'ai', `Tarih oylamasında ${label} önde: 3 kişiden 2 kişi uygun diyor.`]);
    const a1 = first.body.actionId as string;
    assert.match(a1, UUID);

    // 2) Kaydı misafir dahil herkes görür; maliyet ve kişisel veri yok, girdi özeti yalnız sayı.
    const seen = await actions(guest, tripId);
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    assert.equal(seen.body.items.length, 1);
    const row = seen.body.items[0]!;
    assert.deepEqual(
      [row.id, row.feature, row.status, row.source, row.model, row.text, row.requestedByMemberId, row.approvedByMemberId, row.withdrawnAt, row.version],
      [a1, 'decision_summary', 'draft', 'ai', 'scripted', first.body.text, denizId, null, null, 1],
    );
    assert.equal(row.inputSummary, '3 kişi; tarih oylaması açık, öndeki 1 seçenek');
    assert.ok(!JSON.stringify(row).includes('cost') && !JSON.stringify(seen.body).includes('@example.test'));
    const [db1] = await asOwner<{ cost: string; digest: string }>('SELECT cost_micros::text AS cost, facts_digest AS digest FROM trips.ai_action WHERE id = $1', [a1]);
    assert.ok(Number(db1?.cost) > 0, 'maliyet kayıtta');
    assert.match(db1?.digest ?? '', /^[0-9a-f]{32}$/);
    const stranger = await newUser('kayit-yabanci');
    assert.equal((await actions(stranger, tripId)).status, 404);
    assert.equal((await actions(null, tripId)).status, 401);

    // 3) Aynı oy durumu: herkes kayıttaki metni ve kimliği alır; yeni LLM çağrısı ve defter satırı yok.
    const ledgerBefore = (await ledger()).length;
    const again = await summarize(org, tripId);
    assert.deepEqual(again.body, first.body);
    assert.equal((await ledger()).length, ledgerBefore);

    // 4) Onay yalnız organizatör ve ortak organizatörde; sürüm ve durum kuralları.
    assert.deepEqual([(await transition(deniz, tripId, a1, 'approve', { version: 1 })).status], [403]);
    assert.deepEqual([(await transition(guest, tripId, a1, 'approve', { version: 1 })).status], [403]);
    assert.deepEqual([(await transition(stranger, tripId, a1, 'approve', { version: 1 })).status], [404]);
    assert.equal((await transition(org, tripId, uuidv7(), 'approve', { version: 1 })).status, 404);
    assert.equal((await transition(org, tripId, 'kayit-yok', 'approve', { version: 1 })).status, 404);
    const noVersion = await transition(org, tripId, a1, 'approve', {});
    assert.deepEqual([noVersion.status, noVersion.body.code], [422, 'validation-failed']);
    const stale = await transition(org, tripId, a1, 'approve', { version: 9 });
    assert.deepEqual([stale.status, stale.body.code], [409, 'version-conflict']);
    assert.equal((await transition(org, tripId, a1, 'approve', { version: 1 }, )).status, 200);
    const published = (await actions(deniz, tripId)).body.items[0]!;
    assert.deepEqual([published.status, published.approvedByMemberId, published.version], ['published', orgId, 2]);
    assert.ok(published.approvedAt !== null);
    const twice = await transition(org, tripId, a1, 'approve', { version: 2 });
    assert.deepEqual([twice.status, twice.body.code], [409, 'invalid-state']);

    // 5) Oylar değişir: yeni durum yeni taslak; onaylanınca öncekinin yerini alır.
    await vote(guest, tripId, poll, ['no', 'yes']);
    const second = await summarize(org, tripId);
    assert.equal(second.body.source, 'ai');
    const a2 = second.body.actionId as string;
    assert.notEqual(a2, a1);
    assert.equal((await transition(org, tripId, a2, 'approve', { version: 1 })).status, 200);
    const afterSecond = (await actions(guest, tripId)).body.items;
    assert.deepEqual(afterSecond.map((x) => [x.id, x.status, x.version]), [[a2, 'published', 2], [a1, 'superseded', 3]]);

    // 6) Geri alma: yayımlanan çıktı geri alınır; kesindir; aynı oy durumunda şablon döner (LLM yok).
    const undone = await transition(org, tripId, a2, 'undo', { version: 2 });
    assert.deepEqual([undone.status, undone.body.status, undone.body.withdrawnByMemberId, undone.body.approvedByMemberId], [200, 'withdrawn', orgId, orgId]);
    for (const [verb, v] of [['undo', 3], ['approve', 3]] as const) {
      const again2 = await transition(org, tripId, a2, verb, { version: v });
      assert.deepEqual([again2.status, again2.body.code], [409, 'invalid-state'], verb);
    }
    const supersededUndo = await transition(org, tripId, a1, 'undo', { version: 3 });
    assert.deepEqual([supersededUndo.status, supersededUndo.body.code], [409, 'invalid-state']);
    const ledgerMid = (await ledger()).length;
    const afterUndo = await summarize(deniz, tripId);
    assert.deepEqual([afterUndo.body.source, afterUndo.body.reason, afterUndo.body.actionId], ['template', 'disabled', null]);
    assert.equal((await ledger()).length, ledgerMid, 'geri alınan durum için LLM çağrıldı');

    // 7) Oylar ilk duruma döner: önbellekteki cümlelerle yeni taslak (LLM yok, maliyet 0).
    await vote(guest, tripId, poll, ['maybe', 'yes']);
    const third = await summarize(deniz, tripId);
    const a3 = third.body.actionId as string;
    assert.deepEqual([third.body.source, (await ledger()).length], ['ai', ledgerMid]);
    assert.ok(![a1, a2].includes(a3));
    const [db3] = await asOwner<{ cost: string }>('SELECT cost_micros::text AS cost FROM trips.ai_action WHERE id = $1', [a3]);
    assert.equal(db3?.cost, '0');

    // 8) Plan anahtarı (settings.aiEnabled): yalnız organizatörler; kapalıyken şablon, yeni kayıt ve onay yok.
    const trip = await call<Schemas['Trip']>('GET', `/v1/trips/${tripId}`, org);
    assert.equal(trip.body.settings.aiEnabled, true);
    const denied = await call<Schemas['Trip']>('PATCH', `/v1/trips/${tripId}`, deniz, { settings: { aiEnabled: false }, version: trip.body.version });
    assert.equal(denied.status, 403);
    const off = await call<Schemas['Trip']>('PATCH', `/v1/trips/${tripId}`, org, { settings: { aiEnabled: false }, version: trip.body.version });
    assert.deepEqual([off.status, off.body.settings.aiEnabled], [200, false]);
    const blocked = await transition(org, tripId, a3, 'approve', { version: 1 });
    assert.deepEqual([blocked.status, blocked.body.code], [409, 'invalid-state']);
    const rowsBefore = (await actions(org, tripId)).body.items.length;
    const ledgerOff = (await ledger()).length;
    await vote(guest, tripId, poll, ['yes', 'yes']);
    const tripOff = await summarize(org, tripId);
    assert.deepEqual([tripOff.body.source, tripOff.body.reason, tripOff.body.actionId], ['template', 'disabled', null]);
    assert.equal((await actions(org, tripId)).body.items.length, rowsBefore);
    assert.equal((await ledger()).length, ledgerOff, 'plan için AI kapalıyken LLM çağrıldı');
    // Kayıt kapalıyken de okunur ve taslak geri alınabilir.
    assert.equal((await transition(org, tripId, a3, 'undo', { version: 1 })).status, 200);
    const on = await call<Schemas['Trip']>('PATCH', `/v1/trips/${tripId}`, org, { settings: { aiEnabled: true }, version: off.body.version });
    assert.deepEqual([on.status, on.body.settings.aiEnabled], [200, true]);

    // 9) Kişisel anahtar (PATCH /v1/me): kapalıyken kişinin kendi isteği şablon; diğerleri AI metnini alır.
    const me = await call<Schemas['User']>('PATCH', '/v1/me', deniz, { aiEnabled: false });
    assert.deepEqual([me.status, me.body.aiEnabled], [200, false]);
    assert.equal((await call<Schemas['User']>('GET', '/v1/me', deniz)).body.aiEnabled, false);
    const personal = await summarize(deniz, tripId);
    assert.deepEqual([personal.body.source, personal.body.reason, personal.body.actionId], ['template', 'disabled', null]);
    const forOrg = await summarize(org, tripId);
    assert.equal(forOrg.body.source, 'ai');
    assert.deepEqual((await summarize(guest, tripId)).body, forOrg.body);
    await call('PATCH', '/v1/me', deniz, { aiEnabled: true });
    assert.deepEqual((await summarize(deniz, tripId)).body, forOrg.body);

    // 10) Denetim: onay, geri alma ve plan anahtarı (kişi ve rol); hesap anahtarı ayrı satırda.
    const log = await audits(tripId);
    assert.deepEqual(
      log.map((x) => [x.action, x.object_id]),
      [
        ['trips.ai_action.approve', a1],
        ['trips.ai_action.approve', a2],
        ['trips.ai_action.undo', a2],
        ['trips.trip.ai_setting', tripId],
        ['trips.ai_action.undo', a3],
        ['trips.trip.ai_setting', tripId],
      ],
    );
    assert.deepEqual(log[1]?.after, { status: 'published', superseded: [a1] });
    const [profile] = await asOwner<{ n: number }>(
      `SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'identity.profile.update'
          AND object_id = (SELECT user_id FROM trips.trip_member WHERE id = $1) AND after->'changed' = '["aiEnabled"]'::jsonb`,
      [denizId],
    );
    assert.equal(profile?.n, 2);
  } finally {
    await setFlags(false);
  }
});
