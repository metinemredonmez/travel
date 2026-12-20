// Doğal dil ayrıştırma uçtan uca (AI-01; PRD AI-01 AC1–AC5; 42 §3 UC-1, §4, §5, §14; 43-api; AI-01, AI-02, INP-01,
// LOG-02, ARC-05, EXC-01). Gerçek PostgreSQL + Valkey, sentetik katalog, gerçek ai süreci (apps/ai/.venv) ve
// senaryolu model (`AI_LLM_PROVIDER=scripted`): ağa ve ücretli bir modele çıkılmaz.
// - worker referans paketini yazar; ai paketi doğrular. api `/v1/assistant/parse` metni ai'a gönderir; model bir
//   araç turu yapar ve kanıtlı ara şemayı döndürür; api bunu taslağa ve çiplere çevirir. Arama başlamaz (AC2).
// - Ret, maskeleme engeli ve ai'ın kapanması: istemci forma döner (503) ya da metinsiz `sensitive_omitted` (200).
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
import { AiServiceClient } from '../src/modules/assistant/ai-client.js';
import { AiReferenceHandler } from '../src/modules/assistant/reference.handler.js';
import { Sessions } from '../src/modules/identity/sessions.js';
import { resolveTimeWindow } from '../src/modules/radar/time-window.js';
import { SESSION_COOKIE } from '../src/platform/access.js';
import { loadConfig } from '../src/platform/config.js';
import { CSRF_COOKIE, CSRF_HEADER, issueCsrfToken } from '../src/platform/csrf.js';
import type { Db } from '../src/platform/database.js';
import { FeatureFlags } from '../src/platform/feature-flags.js';
import { DATABASE } from '../src/platform/tokens.js';
import { asOwner, ensureScriptedPrice, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const AI_DIR = fileURLToPath(new URL('../../../ai/', import.meta.url));
const PYTHON = join(AI_DIR, '.venv', 'bin', 'python');
const ORIGIN = 'http://127.0.0.1:3000';
const TEXT = "Kadıköy'den 2 saat, 6 kişi, kişi başı 3.000 TL, Sapanca'da göl kenarı, köpek de geliyor";
const REFUSED = 'Sapanca civarında sakin bir yer';
const validate = responseValidator(loadSpec('43-openapi.yaml'));
const run = Date.now().toString(36);
const ed = () => generateKeyPairSync('ed25519');
const pem = (k: ReturnType<typeof ed>, part: 'public' | 'private') =>
  part === 'public' ? k.publicKey.export({ type: 'spki', format: 'pem' }).toString() : k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const apiKey = ed();
const referenceKey = ed();
let dir = '';
let worker: INestApplicationContext;
let app: NestExpressApplication;
let ai: ChildProcess | undefined;
let aiOutput = '';
let base = '';

interface Client {
  cookie: string;
  csrf: string;
}

/** ScriptedLlm anahtarı: maskelenmiş metnin SHA-256 özetinin ilk 16 hanesi (kişisel veri içermeyen metinde metnin kendisi). */
const scriptKey = (masked: string) => createHash('sha256').update(masked).digest('hex').slice(0, 16);

const output = {
  timeWindow: { kind: 'unspecified', preset: null, holidayId: null, startDate: null, endDate: null, startTime: null, endTime: null, evidence: null },
  origin: { kind: 'district', districtId: S.districtKadikoy, placeText: 'Kadıköy', evidence: "Kadıköy'den" },
  maxDrive: { value: 2, unit: 'hour', evidence: '2 saat' },
  party: {
    total: { value: 6, evidence: '6 kişi' },
    adults: { value: null, evidence: null },
    children: { value: null, evidence: null },
    pets: { present: true, count: 1, size: null, evidence: 'köpek de geliyor' },
  },
  budget: { perPersonMaxTl: 3000, totalMaxTl: null, mode: null, evidence: 'kişi başı 3.000 TL' },
  stay: { type: null, nights: null, accommodationTypes: [], evidence: null },
  vibeTags: [
    { tag: 'lakeside', required: false, evidence: 'göl kenarı' },
    { tag: 'pet_friendly', required: true, evidence: 'köpek de geliyor' },
  ],
  regionIds: [S.regionSapancaKartepe],
  ambiguities: [],
  notUnderstood: [],
  outOfScope: false,
};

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
    [`ayristirma.${label}.${run}@example.test`],
  );
  if (!u) throw new Error('kullanıcı yok');
  const db = app.get<Db>(DATABASE);
  const s = await db.transaction().execute((trx) => app.get(Sessions).issue(trx, u.id, undefined));
  const csrf = issueCsrfToken(process.env.CSRF_KEY as string, s.id);
  return { cookie: `${SESSION_COOKIE}=${s.token}; ${CSRF_COOKIE}=${csrf}`, csrf };
}

async function parse(client: Client | null, text: string) {
  const headers: Record<string, string> = { origin: ORIGIN, 'content-type': 'application/json' };
  if (client) {
    headers.cookie = client.cookie;
    headers[CSRF_HEADER] = client.csrf;
  }
  const res = await fetch(`${base}/v1/assistant/parse`, { method: 'POST', headers, body: JSON.stringify({ text, locale: 'tr-TR' }) });
  return { status: res.status, body: (await res.json()) as Schemas['ParseResult'] & { code?: string; reason?: string }, headers: res.headers };
}

async function setAi(enabled: boolean): Promise<void> {
  await asOwner("UPDATE platform.feature_flag SET enabled = $1 WHERE key = 'ai.enabled'", [enabled]);
  app.get(FeatureFlags).invalidate();
}

before(async () => {
  if (!existsSync(PYTHON)) throw new Error('apps/ai/.venv yok: `cd apps/ai && uv sync --frozen` çalıştırın');
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await ensureScriptedPrice();
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();

  dir = await mkdtemp(join(tmpdir(), 'travel-ai-parse-'));
  const script = join(dir, 'script.json');
  const tool = { toolCalls: [{ name: 'resolve_district', arguments: { query: 'Kadıköy', provinceHint: null } }] };
  await writeFile(script, JSON.stringify({ [scriptKey(TEXT)]: [tool, { output }], [scriptKey(REFUSED)]: [{ stopReason: 'refusal' }] }));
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
  await setAi(true);
});

after(async () => {
  ai?.kill('SIGTERM');
  await setAi(false);
  await app.close();
  await worker.close();
  await rm(dir, { recursive: true, force: true });
  await asOwner('DELETE FROM identity.app_user WHERE email_normalized LIKE $1', [`ayristirma.%.${run}@example.test`]);
});

test('metin → taslak ve çipler: ilçe aracı, kanıtlar, varsayılanlar; arama başlamaz; metin loglanmaz', async () => {
  // Ön koşul: metinde kişisel veri yok, maskeli metin metnin kendisi (senaryo anahtarı buna göre).
  assert.equal((await new AiServiceClient(loadConfig()).mask(TEXT)).masked, TEXT);
  const user = await newClient('kullanici');
  const r = await parse(user, TEXT);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(validate('#/components/schemas/ParseResult', r.body), []);
  assert.deepEqual(r.body.query, {
    timeWindow: { preset: 'this_weekend' },
    origin: { districtId: S.districtKadikoy },
    maxDriveMinutes: 120,
    party: { adults: 6, pets: { count: 1, size: 'medium' } },
    budget: { perPersonMaxKurus: 300000, mode: 'flexible' },
    vibe: {
      tags: [
        { tag: 'lakeside', required: false },
        { tag: 'pet_friendly', required: true },
      ],
    },
    regionIds: [S.regionSapancaKartepe],
  });
  const chip = (pointer: string) => r.body.chips.find((c) => c.pointer === pointer);
  assert.deepEqual(chip('/origin'), { pointer: '/origin', label: 'Kadıköy', source: 'ai', evidence: "Kadıköy'den", severity: 'info' });
  assert.deepEqual(chip('/timeWindow'), { pointer: '/timeWindow', label: 'Bu hafta sonu', source: 'default', evidence: null, severity: 'info' });
  assert.equal(chip('/party/pets')?.severity, 'warning');
  // Saatten bağımsız: "bu hafta sonu" pazar öğleden sonra kapanır (time-window.ts `window_passed`); o saatlerde tek
  // hata çipi budur, diğer zamanlarda hata çipi yoktur. Test gerçek saatle çalıştığı için ikisi de geçerli sonuçtur.
  const windowOpen = resolveTimeWindow({ preset: 'this_weekend' }, Date.now()).ok;
  assert.deepEqual(
    r.body.chips.filter((c) => c.severity === 'error').map((c) => c.pointer),
    windowOpen ? [] : ['/timeWindow/preset'],
  );
  assert.deepEqual(r.body.unparsed, []);
  assert.match(r.body.promptVersion, /^parse-1\.[0-9a-f]{12}$/);

  // AC2: arama otomatik başlamaz.
  const [searches] = await asOwner<{ n: string }>(
    'SELECT count(*)::text AS n FROM radar.radar_search s JOIN identity.app_user u ON u.id = s.user_id WHERE u.email_normalized LIKE $1',
    [`ayristirma.%.${run}@example.test`],
  );
  assert.equal(searches?.n, '0');
  // LOG-02: ai logu metni ve model çıktısını taşımaz.
  assert.ok(!aiOutput.includes('Kadıköy') && !aiOutput.includes('köpek') && !aiOutput.includes('3.000'), 'ai logunda metin');
  assert.ok(aiOutput.includes('"event": "ai.parse.completed"'));
});

test('anonim ziyaretçi: aynı sonuç, kayıtlı çıkış noktası okunmaz', async () => {
  const r = await parse(null, TEXT);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.query.origin, { districtId: S.districtKadikoy });
});

test('bütçe defteri (AI-03): her çağrı tek satır, kullanıcı kimliği yok; sınır dolunca ve fiyat yokken ai çağrılmaz; hesap silinince global sayaç kalır (DVT-19)', async () => {
  const email = `ayristirma.butce.${run}@example.test`;
  const user = await newClient('butce');
  const [u] = await asOwner<{ id: string; ref: string }>('SELECT id, ai_actor_ref AS ref FROM identity.app_user WHERE email_normalized = $1', [email]);
  if (!u) throw new Error('kullanıcı yok');
  const rows = () =>
    asOwner<{ status: string; actor_kind: string; purpose: string; cost: string; expected: string; reserved: string; error_code: string | null; settled: boolean; row: string }>(
      `SELECT status, actor_kind, purpose, cost_micros::text AS cost, (coalesce(input_tokens, 0) + 5 * coalesce(output_tokens, 0))::text AS expected,
              reserved_cost_micros::text AS reserved, error_code, settled_at IS NOT NULL AS settled, to_jsonb(l)::text AS row
         FROM assistant.ai_call_ledger l WHERE actor_ref = $1 ORDER BY created_at, id`,
      [u.ref],
    );
  const global = async () =>
    (
      await asOwner<{ cost: string }>(
        `SELECT cost_micros::text AS cost FROM assistant.ai_budget_counter
          WHERE day = assistant.ai_day(now()) AND actor_ref = '00000000-0000-0000-0000-000000000000'`,
      )
    )[0]?.cost;

  const ok = await parse(user, TEXT);
  assert.equal(ok.status, 200);
  const [first, ...rest] = await rows();
  assert.deepEqual(rest, []);
  assert.equal(first?.status, 'ok');
  assert.equal(first?.actor_kind, 'user');
  assert.equal(first?.purpose, 'parse');
  assert.equal(first?.reserved, '27000');
  assert.ok(Number(first?.cost) > 0 && first?.cost === first?.expected, JSON.stringify(first));
  assert.ok(first?.settled);
  assert.ok(!first?.row.includes(u.id), 'defter satırında kullanıcı kimliği');
  const [counter] = await asOwner<{ parse_calls: number; cost: string; reserved: string }>(
    'SELECT parse_calls, cost_micros::text AS cost, reserved_micros::text AS reserved FROM assistant.ai_budget_counter WHERE day = assistant.ai_day(now()) AND actor_ref = $1',
    [u.ref],
  );
  assert.deepEqual(counter, { parse_calls: 1, cost: first?.cost, reserved: '0' });

  // Günlük ayrıştırma sınırı (30) doldu: 503 budget_exhausted, ai çağrılmaz, ret satırı maliyetsiz.
  await asOwner('UPDATE assistant.ai_budget_counter SET parse_calls = 30 WHERE day = assistant.ai_day(now()) AND actor_ref = $1', [u.ref]);
  const completed = aiOutput.split('"event": "ai.parse.completed"').length;
  const full = await parse(user, TEXT);
  assert.deepEqual([full.status, full.body.code, full.body.reason], [503, 'ai-unavailable', 'budget_exhausted']);
  assert.equal(aiOutput.split('"event": "ai.parse.completed"').length, completed, 'bütçe doluyken ai çağrıldı');
  const denied = (await rows()).at(-1);
  assert.deepEqual([denied?.status, denied?.cost, denied?.reserved, denied?.error_code], ['budget_denied', '0', '0', 'budget_actor_calls']);

  // Geçerli fiyat yok: çağrı başlamaz, defter satırı yazılmaz (ai.price.missing).
  const [price] = await asOwner<{ id: string }>(
    "UPDATE assistant.model_price SET valid_to = now() WHERE provider = 'scripted' AND model_id = 'scripted' AND valid_to IS NULL RETURNING id",
  );
  try {
    const before = await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM assistant.ai_call_ledger');
    const missing = await parse(null, TEXT);
    assert.deepEqual([missing.status, missing.body.code, missing.body.reason], [503, 'ai-unavailable', 'unavailable']);
    assert.deepEqual(await asOwner<{ n: string }>('SELECT count(*)::text AS n FROM assistant.ai_call_ledger'), before);
  } finally {
    await asOwner('UPDATE assistant.model_price SET valid_to = NULL WHERE id = $1', [price?.id]);
  }

  // DVT-19: hesap silinince defter satırları kimseye bağlanamaz ama durur; global sayaç düşmez.
  const spent = await global();
  await asOwner('DELETE FROM identity.app_user WHERE id = $1', [u.id]);
  assert.equal((await rows()).length, 2);
  assert.equal(await global(), spent);
});

test('kişisel AI anahtarı kapalı (BE-A G-02): cümle ai\'a gitmez, 503 disabled, defter satırı yok; anonim etkilenmez; anahtar açılınca çalışır', async () => {
  const user = await newClient('kapali');
  const [u] = await asOwner<{ id: string; ref: string }>('SELECT id, ai_actor_ref AS ref FROM identity.app_user WHERE email_normalized = $1', [
    `ayristirma.kapali.${run}@example.test`,
  ]);
  if (!u) throw new Error('kullanıcı yok');
  await asOwner('UPDATE identity.app_user SET ai_enabled = false WHERE id = $1', [u.id]);
  const completed = aiOutput.split('"event": "ai.parse.completed"').length;
  const off = await parse(user, TEXT);
  assert.deepEqual([off.status, off.body.code, off.body.reason], [503, 'ai-unavailable', 'disabled']);
  assert.equal(aiOutput.split('"event": "ai.parse.completed"').length, completed, 'anahtar kapalıyken ai çağrıldı');
  const ledger = () => asOwner<{ n: number }>('SELECT count(*)::int AS n FROM assistant.ai_call_ledger WHERE actor_ref = $1', [u.ref]);
  assert.equal((await ledger())[0]?.n, 0, 'anahtar kapalıyken rezervasyon');
  assert.equal((await parse(null, TEXT)).status, 200, 'anonim ziyaretçi etkilenmez');
  await asOwner('UPDATE identity.app_user SET ai_enabled = true WHERE id = $1', [u.id]);
  assert.equal((await parse(user, TEXT)).status, 200);
  assert.equal((await ledger())[0]?.n, 1);
});

test('model reddi 503 (forma dön); maskeleme engeli 200 ve metinsiz sensitive_omitted; ai kapanınca 503', async () => {
  const user = await newClient('hatalar');
  const refused = await parse(user, REFUSED);
  assert.deepEqual([refused.status, refused.body.code, refused.body.reason], [503, 'ai-unavailable', 'unavailable']);

  const blocked = await parse(user, 'hesap numaram 1234567890123 olan yere bak');
  assert.equal(blocked.status, 200);
  assert.deepEqual(validate('#/components/schemas/ParseResult', blocked.body), []);
  assert.deepEqual(blocked.body.unparsed, [{ text: null, reason: 'sensitive_omitted' }]);
  assert.deepEqual([blocked.body.query, blocked.body.chips], [{}, []]);
  assert.ok(!aiOutput.includes('1234567890123'));

  const exited = new Promise((resolve) => ai?.once('exit', resolve));
  ai?.kill('SIGTERM');
  await exited;
  const down = await parse(user, TEXT);
  assert.deepEqual([down.status, down.body.code, down.body.reason], [503, 'ai-unavailable', 'unavailable']);
});
