// Yapay zekâ yönetimi uçtan uca (ADM-11; A-15; 0081; 43-openapi-admin.yaml): durum, bütçe, fiyat, kullanım, istek kaydı ve anlatım
// devre kesicisi. Panelden yazılan bütçe ve fiyat sitenin rezervasyonunda geçerlidir (AI-03). Rol ve yeniden doğrulama (AZ-05,
// SES-03), aynı anda iki değişiklik (BUS-02), girdi (INP-01), kişisiz kayıt (API-02, LOG-02), okunamayan değer (EXC-01).
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AdminSchemas as Schemas } from '@travel/contract';
import { seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { AiStateReporter } from '../src/modules/assistant/ai-state-reporter.js';
import { AiBudget } from '../src/modules/assistant/budget.js';
import { NarrationBreaker } from '../src/modules/assistant/narration-breaker.js';
import type { ApiConfig } from '../src/platform/config.js';
import type { Db } from '../src/platform/database.js';
import type { Principal } from '../src/platform/principal.js';
import { AI_BUDGET_CLOSED, RuntimeSettings, SETTING_DEFAULTS } from '../src/platform/runtime-settings.js';
import { DATABASE } from '../src/platform/tokens.js';
import { ADMIN_ORIGIN, adminHttp, type Client, createAccount, type Problem } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const MODEL = `yonetim-${run}`;
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let site: NestExpressApplication | undefined;
let base = '';
interface Who { client: Client; id: string }
let boss: Who;
let stalePerson: Who;
const others: Record<string, Who> = {};
let breakerBefore: Record<string, unknown> | undefined;

async function person(label: string, role: string): Promise<Who> {
  const { client, me } = await signIn(createAccount(label, run, PASSWORD), PASSWORD);
  await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { client, id: me.id };
}
const no = (method: string, path: string, body?: unknown, who = boss) =>
  call<Problem & { current?: Record<string, unknown> & { version: number } }>(method, `/admin/v1/ai/${path}`, who.client, body);
async function ok<T>(method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await no(method, path, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body as unknown as T;
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
const audits = (action: string) =>
  asOwner<{ outcome: string; reason: string | null; after: Record<string, unknown> | null }>(
    'SELECT outcome, reason, after FROM platform.audit_log WHERE action = $1 AND actor_id = $2 ORDER BY id DESC', [action, boss.id]);

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
const daysAgo = (n: number) => new Date(Date.parse(today()) - n * 86_400_000).toISOString().slice(0, 10);
const range = () => `from=${daysAgo(3)}&to=${today()}`;
const price = (over: Partial<Schemas['AiPriceInput']> = {}): Schemas['AiPriceInput'] => ({
  provider: 'ornek', model: MODEL, modelVersion: null, inputMicrosPerMtok: 1_000_000, outputMicrosPerMtok: 5_000_000, cacheReadMicrosPerMtok: null,
  cacheWriteMicrosPerMtok: null, regionMultiplier: 1, sourceUrl: 'https://example.com/fiyat', verifiedOn: today(), replacesPriceId: null,
  reason: 'Deneme: sağlayıcının fiyat sayfası', ...over,
});

/** Sitenin gerçek bütçe sınıfı ve veritabanı rolüyle; yalnız model kimliği ve kişi anahtarı test değeri. */
function siteBudget(ref: string): AiBudget {
  const s = site as NestExpressApplication;
  s.get(RuntimeSettings, { strict: false }).invalidate();
  return new AiBudget(s.get<Db>(DATABASE, { strict: false }), { aiService: { modelId: MODEL } } as unknown as ApiConfig,
    { forUser: () => Promise.resolve(ref), aiEnabled: () => Promise.resolve(true) }, s.get(RuntimeSettings, { strict: false }));
}
const member = { kind: 'user', userId: randomUUID() } as unknown as Principal;

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv({ RATE_LIMIT_KEY: `test-only-rate-limit-key-yz-${run}-0123456789` });
  for (const k of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES', 'AI_SERVICE_URL', 'AI_SVC_JWT_PRIVATE_KEY', 'AI_MODEL_ID']) delete process.env[k];
  for (const k of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${k}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-ai-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  [breakerBefore] = await asOwner('SELECT * FROM assistant.narration_breaker');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { createApiApp } = await import('../src/bootstrap.js');
  site = await createApiApp();
  boss = await person('yza', 'admin');
  stalePerson = await person('yzb', 'admin');
  await asOwner('UPDATE identity.admin_session SET last_reauth_at = now() WHERE admin_user_id = $1 AND revoked_at IS NULL', [boss.id]);
  for (const [i, role] of ['ops_editor', 'ops_verifier', 'moderator', 'support'].entries()) others[role] = await person(`yz${i}`, role);
});

after(async () => {
  await app?.close();
  await site?.close();
  await asOwner('UPDATE platform.setting SET value = $1 WHERE key = $2', [JSON.stringify(SETTING_DEFAULTS['ai.budget']), 'ai.budget']);
  await asOwner(`UPDATE assistant.narration_breaker SET open = false, epoch = greatest(epoch, $1::int), opened_at = NULL, sample_count = NULL, rejected_count = NULL,
    closed_at = NULL, closed_by_admin_id = NULL, close_reason = NULL`, [breakerBefore?.['epoch'] ?? 1]);
  await asOwner('DELETE FROM assistant.ai_call_ledger WHERE model_price_id IN (SELECT id FROM assistant.model_price WHERE model_id = $1)', [MODEL]);
  await asOwner('DELETE FROM assistant.model_price WHERE model_id = $1', [MODEL]);
});

test('yetki: AI ekranı yalnız admin; öteki roller hiçbir uca erişemez, yazma yeniden doğrulama ister ve ret kayda geçer (AZ-05, SES-03, LOG-01)', async () => {
  const limits = SETTING_DEFAULTS['ai.budget'];
  const writes: [string, string, unknown][] = [
    ['PUT', 'budget', { limits, reason: 'Deneme: yetkisiz istek', version: 1 }],
    ['POST', 'prices', price()],
    ['POST', 'narration-breaker/close', { reason: 'Deneme: yetkisiz istek', expectedEpoch: 1 }],
  ];
  for (const [role, who] of Object.entries(others)) {
    for (const [method, path, body] of [['GET', 'status'], ['GET', 'budget'], ['GET', 'prices'], ['GET', `usage?${range()}`], ['GET', `calls?${range()}`], ...writes] as [string, string, unknown][]) {
      const r = await no(method, path, body, who);
      assert.deepEqual([r.status, r.body.code], [403, 'forbidden'], `${role} ${method} ${path}`);
    }
  }
  for (const [method, path, body] of writes) problem(await no(method, path, body, stalePerson), 401, 'reauth-required');
  assert.equal((await fetch(`${base}/admin/v1/ai/status`)).status, 401);
  assert.equal((await asOwner('SELECT 1 FROM assistant.model_price WHERE model_id = $1', [MODEL])).length, 0);
});

test('fiyat: girdi denetlenir; ekranda görülen fiyat değiştiyse yazılmaz; eski dönem kapanır, tutarı değişmez (INP-01, BUS-02, LOG-01)', async () => {
  const bad: [Partial<Schemas['AiPriceInput']>, string][] = [
    [{ inputMicrosPerMtok: 0 }, '/inputMicrosPerMtok'], [{ outputMicrosPerMtok: 1_000_000_001 }, '/outputMicrosPerMtok'], [{ provider: 'Örnek AŞ' }, '/provider'], [{ model: 'a b' }, '/model'],
    [{ regionMultiplier: 0.1 }, '/regionMultiplier'], [{ regionMultiplier: 1.0005 }, '/regionMultiplier'], [{ reason: 'kısa' }, '/reason'],
    [{ verifiedOn: daysAgo(-1) }, '/verifiedOn'], [{ verifiedOn: daysAgo(31) }, '/verifiedOn'],
    ...['http://example.com/fiyat', 'https://kisi:gizli@example.com/', 'https://localhost/', 'javascript:alert(1)'].map((sourceUrl): [Partial<Schemas['AiPriceInput']>, string] => [{ sourceUrl }, '/sourceUrl']),
  ];
  for (const [over, pointer] of bad) problem(await no('POST', 'prices', price(over)), 422, 'validation-failed', pointer);
  problem(await no('POST', 'prices', { ...price(), currency: 'EUR' }), 422, 'validation-failed');

  const first = await ok<Schemas['AiPrice']>('POST', 'prices', 'AiPrice', price({ verifiedOn: daysAgo(30), regionMultiplier: 1.1 }), 201);
  assert.deepEqual([first.model, first.regionMultiplier, first.validTo, first.createdBy, first.inputMicrosPerMtok], [MODEL, 1.1, null, boss.id, 1_000_000]);
  problem(await no('POST', 'prices', price()), 409, 'invalid-state');
  // Aynı anda iki yeni fiyat: biri yazılır.
  const both = await Promise.all([2_000_000, 3_000_000].map((n) => no('POST', 'prices', price({ inputMicrosPerMtok: n, replacesPriceId: first.id }))));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const { items } = await ok<{ items: Schemas['AiPrice'][] }>('GET', 'prices', null);
  const mine = items.filter((p) => p.model === MODEL);
  assert.deepEqual(mine.map((p) => [p.validTo === null, p.inputMicrosPerMtok === 1_000_000]), [[true, false], [false, true]]);
  assert.equal(mine[1]?.validTo, mine[0]?.validFrom, 'dönemler üst üste binmez');
  const log = await audits('assistant.model_price.create');
  assert.equal(log.filter((l) => l.outcome === 'success').length, 2);
  assert.equal(log[0]?.after?.['sourceUrl'], 'https://example.com/fiyat');
});

test('bütçe: panelden daraltılan sınır sitede hemen uygulanır; sürüm çakışması güncel değeri verir; geçmişten geri dönülür (AI-03, BUS-02)', async () => {
  const was = await ok<Schemas['AiBudget']>('GET', 'budget', 'AiBudget');
  assert.deepEqual([was.limits, was.readable, was.defaults], [SETTING_DEFAULTS['ai.budget'], true, SETTING_DEFAULTS['ai.budget']]);
  assert.equal(was.today.date, today());
  const put = (limits: unknown, version = was.version) => ({ limits, reason: 'Deneme: daraltılmış sınır', version });
  problem(await no('PUT', 'budget', put({ ...was.limits, globalDayMicros: was.limits.globalMonthMicros + 1 })), 422, 'validation-failed');
  problem(await no('PUT', 'budget', put({ ...was.limits, user: { ...was.limits.user, narrate: 501 } })), 422, 'validation-failed', '/limits/user/narrate');
  problem(await no('PUT', 'budget', put({ ...was.limits, globalDayMicros: 1_000 })), 422, 'validation-failed');
  problem(await no('PUT', 'budget', put(was.limits)), 422, 'validation-failed', '/limits');
  problem(await no('PUT', 'budget', { ...put(was.limits), reason: 'az' }), 422, 'validation-failed', '/reason');

  const actor = randomUUID();
  const reserve = async () => (await siteBudget(actor).reserve(member, 'narrate')).kind;
  assert.equal(await reserve(), 'reserved');
  const tight = { ...was.limits, user: { ...was.limits.user, narrate: 1 } };
  const now = await ok<Schemas['AiBudget']>('PUT', 'budget', 'AiBudget', put(tight));
  assert.deepEqual([now.limits.user.narrate, now.version, now.updatedBy], [1, was.version + 1, boss.id]);
  assert.ok(now.today.reservedMicros > 0 && now.month.reservedMicros >= now.today.reservedMicros, 'süren çağrı harcamada görünür');
  assert.equal(await reserve(), 'denied', 'yeni sınır geçerli');
  assert.equal((await siteBudget(actor).reserve(member, 'summary')).kind, 'reserved', 'öteki kullanım yerleri etkilenmez');

  const late = await no('PUT', 'budget', put({ ...tight, globalDayMicros: 14_000_000 }));
  problem(late, 409, 'version-conflict');
  assert.deepEqual([late.body.current?.version, (late.body.current?.['limits'] as Schemas['AiBudgetLimits']).user.narrate], [now.version, 1]);

  // Ayarlar ekranı geçmişi gösterir ve geri döner; değeri oradan değiştiremez (ayrı uç).
  const history = await call<{ items: { id: string; version: number }[] }>('GET', '/admin/v1/config-versions?key=ai.budget', boss.client);
  assert.deepEqual(history.body.items.slice(0, 2).map((v) => v.version), [now.version, was.version]);
  assert.ok([404, 422].includes((await call('PUT', '/admin/v1/settings/ai.budget', boss.client, { value: tight, reason: 'Deneme: yanlış uç', version: now.version })).status));
  const settings = await call<{ items: Schemas['Setting'][] }>('GET', '/admin/v1/settings', boss.client);
  for (const s of settings.body.items) assert.deepEqual(validate('#/components/schemas/Setting', { ...s }), [], s.key);

  // Kayıttaki değer bozulursa panel söyler ve site hiçbir ücretli çağrıya başlamaz (EXC-01).
  await asOwner(`UPDATE platform.setting SET value = '{"user": 1}' WHERE key = 'ai.budget'`);
  const broken = await ok<Schemas['AiBudget']>('GET', 'budget', 'AiBudget');
  assert.deepEqual([broken.readable, broken.limits], [false, AI_BUDGET_CLOSED]);
  assert.equal((await siteBudget(randomUUID()).reserve(member, 'parse')).kind, 'denied');
  const fixed = await ok<Schemas['AiBudget']>('PUT', 'budget', 'AiBudget', put(was.limits, broken.version));
  assert.equal(fixed.readable, true);
});

test('kullanım ve istek kaydı: günlük toplam, süre, neden; süzgeç ve imleç; kişi bilgisi hiçbir yanıtta yok (API-02, LOG-02)', async () => {
  const ref = randomUUID();
  const budget = siteBudget(ref);
  const settle = async (purpose: 'narrate' | 'parse', status: Parameters<AiBudget['settle']>[1], code?: string) => {
    const r = await budget.reserve(member, purpose);
    if (r.kind !== 'reserved') throw new Error(r.kind);
    await budget.settle(r.reservation, status, status === 'timeout' ? undefined : { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, llmCalls: 1 }, code, `${purpose}-1.deneme`);
  };
  const before = await ok<Schemas['AiUsage']>('GET', `usage?${range()}`, 'AiUsage');
  await settle('narrate', 'ok');
  await settle('narrate', 'rejected_output', 'v4_numeric_in_text');
  await settle('narrate', 'timeout', 'timeout');
  await settle('parse', 'ok', 'evidence_dropped');
  const usage = await ok<Schemas['AiUsage']>('GET', `usage?${range()}`, 'AiUsage');
  const row = (u: Schemas['AiUsage'], purpose: string) => u.days.find((d) => d.date === today() && d.purpose === purpose);
  const [a, b] = [row(before, 'narrate'), row(usage, 'narrate')];
  assert.deepEqual([(b?.calls ?? 0) - (a?.calls ?? 0), (b?.succeeded ?? 0) - (a?.succeeded ?? 0), (b?.rejected ?? 0) - (a?.rejected ?? 0), (b?.failed ?? 0) - (a?.failed ?? 0)], [3, 1, 1, 1]);
  assert.equal((b?.inputTokens ?? 0) - (a?.inputTokens ?? 0), 2000);
  assert.ok((b?.costMicros ?? 0) > (a?.costMicros ?? 0));
  assert.ok(usage.latency.some((l) => l.purpose === 'narrate' && l.p95Ms >= l.p50Ms));
  assert.ok(usage.outcomes.some((o) => o.purpose === 'narrate' && o.status === 'rejected_output' && o.code === 'v4_numeric_in_text'));
  assert.ok(usage.outcomes.some((o) => o.purpose === 'parse' && o.status === 'ok' && o.code === 'evidence_dropped'));

  const rejected = await ok<{ items: Schemas['AiCall'][] }>('GET', `calls?${range()}&purpose=narrate&status=rejected_output&code=v4_numeric_in_text`, null);
  const mine = rejected.items.find((c) => c.model === MODEL);
  assert.deepEqual(validate('#/components/schemas/AiCall', { ...mine }), []);
  assert.deepEqual([mine?.promptVersion, mine?.actorKind, mine?.provider, mine?.inputTokens], ['narrate-1.deneme', 'user', 'ornek', 1000]);
  // İmleç: ikişer ikişer okunan sayfalar tek listeyle aynı; başka süzgeçle kullanılamaz.
  const all = await ok<{ items: Schemas['AiCall'][] }>('GET', `calls?${range()}&limit=50`, null);
  const seen: string[] = [];
  let cursor: string | null = null;
  do {
    const p: { items: Schemas['AiCall'][]; page: Schemas['PageInfo'] } = await ok('GET', `calls?${range()}&limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`, null);
    seen.push(...p.items.map((c) => c.id));
    if (cursor === null && p.page.nextCursor !== null) problem(await no('GET', `calls?${range()}&limit=2&status=ok&cursor=${encodeURIComponent(p.page.nextCursor)}`), 422, 'validation-failed');
    cursor = p.page.nextCursor;
  } while (cursor !== null && seen.length < all.items.length);
  assert.deepEqual(seen.slice(0, all.items.length), all.items.map((c) => c.id));
  const text = JSON.stringify([usage, all]);
  assert.ok(!text.includes(ref) && !text.includes('actorRef') && !text.includes(boss.id));

  for (const q of ['', `from=${today()}`, `from=2026-02-30&to=2026-03-01`, `from=${today()}&to=${daysAgo(1)}`, `from=${daysAgo(92)}&to=${today()}`, `${range()}&from=${today()}`]) {
    const r = await no('GET', `usage?${q}`);
    assert.ok([400, 422].includes(r.status), `${q}: ${r.status}`);
  }
  for (const q of ['purpose=chat', 'status=iyi', 'code=A%27', 'actor=1']) assert.ok([400, 422].includes((await no('GET', `calls?${range()}&${q}`)).status), q);
});

test('devre kesici: oran aşılınca açılır, panel nedenini gösterir; kapatma dönem ve gerekçe ister, site yeniden dener (AI-03, BUS-02)', async () => {
  const s = site as NestExpressApplication;
  const breaker = s.get(NarrationBreaker, { strict: false });
  const start = (await ok<Schemas['AiStatus']>('GET', 'status', 'AiStatus')).breaker;
  assert.deepEqual([start.open, await breaker.open()], [false, false]);
  problem(await no('POST', 'narration-breaker/close', { reason: 'Deneme: zaten kapalı', expectedEpoch: start.epoch }), 409, 'invalid-state');
  const now = Date.now();
  for (let i = 0; i < 48; i++) await breaker.count(false, now, 'plan');
  // Aynı kişinin aynı plandaki reddi bir kez sayılır: tek kişi anlatımı herkese kapatamaz (RES-01, BUS-05).
  for (let i = 0; i < 20; i++) await breaker.count(true, now, 'plan-0');
  assert.equal(await breaker.open(), false);
  for (let i = 1; i < 3; i++) await breaker.count(true, now, `plan-${i}`);
  const open = (await ok<Schemas['AiStatus']>('GET', 'status', 'AiStatus')).breaker;
  assert.deepEqual([open.open, open.rejectedCount, open.epoch, await breaker.open()], [true, 3, start.epoch, true]);
  assert.ok((open.sampleCount ?? 0) >= 50);

  const wrong = await no('POST', 'narration-breaker/close', { reason: 'Deneme: eski dönem', expectedEpoch: start.epoch + 1 });
  problem(wrong, 409, 'version-conflict');
  assert.equal(wrong.body.current?.['open'], true);
  problem(await no('POST', 'narration-breaker/close', { reason: 'kısa', expectedEpoch: start.epoch }), 422, 'validation-failed', '/reason');
  const closed = await ok<Schemas['AiBreaker']>('POST', 'narration-breaker/close', 'AiBreaker', { reason: 'Deneme: istem düzeltildi', expectedEpoch: start.epoch });
  assert.deepEqual([closed.open, closed.epoch, closed.closeReason], [false, start.epoch + 1, 'Deneme: istem düzeltildi']);
  assert.equal(await breaker.open(), false);
  // Eski dönemin retleri yeni dönemi açmaz.
  await breaker.count(true, now, 'plan-9');
  assert.equal(await breaker.open(), false);
  assert.equal((await audits('assistant.narration_breaker.close'))[0]?.reason, 'Deneme: istem düzeltildi');
});

test('durum: bilgi yoksa ya da eskiyse bilinmiyor; bildirim, model ve fiyat birlikte; Genel bakış ve Sistem aynı sözcüğü söyler (EXC-01)', async () => {
  const report = {
    ready: true, llm: { configured: true, model: MODEL }, reference: { version: '0123456789abcdef', generatedAt: '2026-12-25T02:35:00.000Z', tagVocabularyVersion: 1, maskingVersion: 1 },
    promptVersions: { parse: 'parse-1.a', narrate: 'narrate-1.b', summary: 'summary-1.c' }, termsVersion: 1,
    evaluation: { ranOn: '2026-12-25', mode: 'cassette', passed: true, promptVersions: { parse: 'parse-1.a', narrate: 'narrate-1.eski', summary: 'summary-1.c' }, sets: [{ name: 'EV-P1', items: 38 }], metrics: [{ code: 'pii_leaks', value: 0, op: '==', limit: 0, hard: true }] },
  };
  const everywhere = async () => {
    const status = await ok<Schemas['AiStatus']>('GET', 'status', 'AiStatus');
    const overview = await call<Schemas['AdminOverview']>('GET', '/admin/v1/overview', boss.client);
    const system = await call<Schemas['SystemStatus']>('GET', '/admin/v1/system/status', boss.client);
    assert.deepEqual(validate('#/components/schemas/AdminOverview', { ...overview.body }), []);
    assert.deepEqual(validate('#/components/schemas/SystemStatus', { ...system.body }), []);
    const state = status.service.state;
    assert.deepEqual([overview.body.ai.service, system.body.services.find((x) => x.service === 'ai')?.state], [state, state]);
    assert.equal(overview.body.ai.dayLimitMicros, SETTING_DEFAULTS['ai.budget'].globalDayMicros);
    return { status, overview: overview.body };
  };
  // Bu testteki sitede AI adresi yok (uygulama dinlemediği için zamanlayıcı da kurulmaz).
  await (site as NestExpressApplication).get(AiStateReporter, { strict: false }).report();
  assert.equal((await everywhere()).status.service.state, 'not_configured');
  await asOwner(`SELECT assistant.record_service_state('ready', NULL, $1, $2::jsonb)`, [MODEL, JSON.stringify(report)]);
  const up = await everywhere();
  assert.deepEqual([up.status.service.state, up.status.model], ['up', { connected: true, reported: MODEL, expected: MODEL, priced: true }]);
  assert.deepEqual([up.status.evaluation?.current, up.status.evaluation?.passed, up.status.promptVersions?.parse], [false, true, 'parse-1.a']);
  assert.ok(up.overview.ai.costTodayMicros > 0);
  await asOwner(`SELECT assistant.record_service_state('unreachable', 'timeout', $1, NULL)`, ['fiyatsiz-model']);
  const down = await everywhere();
  assert.deepEqual([down.status.service.state, down.status.service.errorCode, down.status.model.priced, down.status.promptVersions?.parse], ['down', 'timeout', false, 'parse-1.a']);
  await asOwner(`UPDATE assistant.service_state SET checked_at = now() - interval '91 seconds'`);
  const old = await everywhere();
  assert.deepEqual([old.status.service.state, old.status.service.errorCode], ['unknown', null]);
  await asOwner('DELETE FROM assistant.service_state');
  const none = await everywhere();
  assert.deepEqual([none.status.service.state, none.status.service.checkedAt, none.status.evaluation, none.status.model.connected], ['unknown', null, null, null]);
});
