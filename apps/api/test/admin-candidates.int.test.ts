// Aday tesisler uçtan uca (ADM-17; A-22; 0076; 43-openapi-admin.yaml): kural, çalışma, aday havuzu ve taslağa dönüştürme. Rol
// sunucuda (AZ-05), sürüm çakışması (BUS-02), girdi denetimi (INP-01), retde iletişimin silinmesi (DAT-05), denetim kaydı
// (LOG-01). Aday sitede hiçbir yoldan görünmez (İL-11).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { createAdminApp } from '../src/admin-bootstrap.js';
import { type Account, ADMIN_ORIGIN, adminHttp, browser, type Client, createAccount, type Problem, type Res } from './support/admin-http.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi-admin.yaml'));
const run = Date.now().toString(36);
const PASSWORD = 'sabah yedide göl kenarında';
const { call, signIn, csrf } = adminHttp(() => base);
let app: NestExpressApplication | undefined;
let base = '';
interface Who { account: Account; client: Client; id: string }
let editor: Who;
let editor2: Who;
let verifier: Who;
let boss: Who;
let moderator: Who;
let support: Who;

interface Rule {
  id: string; name: string; codes: string[]; radiusKm: number | null; minConfidence: number; requiredWords: string[]; bannedWords: string[]; active: boolean;
  nextRunAt: string | null; lastRun: Run | null; newCount: number; candidateCount: number; version: number;
}
interface Run { id: string; ruleId: string; ruleName: string; trigger: string; status: string; matched: number; added: number; duplicates: number }
interface Candidate {
  id: string; name: string; status: string; phone: string | null; website: string | null; address: string | null; confidence: number; ruleId: string | null; ruleName: string | null;
  duplicateOf: { kind: string; id: string; name: string } | null; placeId: string | null; placeName: string | null; decisionReason: string | null; decidedByName: string | null;
  location: { lat: number; lon: number }; version: number;
}
interface Page<T> { items: T[]; page: { nextCursor: string | null; limit: number } }

async function person(label: string, ...roles: string[]): Promise<Who> {
  const account = createAccount(label, run, PASSWORD);
  const { client, me } = await signIn(account, PASSWORD);
  for (const role of roles) await asOwner(`INSERT INTO identity.admin_role_assignment (admin_user_id, role, granted_via) VALUES ($1, $2, 'bootstrap')`, [me.id, role]);
  await csrf(client);
  return { account, client, id: me.id };
}
function problem(res: { status: number; body: Problem }, status: number, code: string, pointer?: string): void {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code, JSON.stringify(res.body));
  if (pointer !== undefined) assert.ok(res.body.errors?.some((e) => e.pointer === pointer), JSON.stringify(res.body));
}
async function ok<T>(who: Who, method: string, path: string, schema: string | null, body?: unknown, status = 200): Promise<T> {
  const r = await call<T & Problem>(method, `/admin/v1/${path}`, who.client, body);
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(r.body)}`);
  if (schema !== null) assert.deepEqual(validate(`#/components/schemas/${schema}`, { ...r.body }), [], `${method} ${path}`);
  if (status !== 204) assert.equal(r.headers.get('cache-control'), 'private, no-store');
  return r.body;
}
const no = (who: Who, method: string, path: string, body?: unknown): Promise<Res<Problem>> => call<Problem>(method, `/admin/v1/${path}`, who.client, body);
const actions = async (objectId: string) => (await asOwner<{ a: string }>('SELECT action AS a FROM platform.audit_log WHERE object_id = $1 ORDER BY id', [objectId])).map((r) => r.a);

const input = (label: string, over: Record<string, unknown> = {}) => ({ name: `Deneme ${label} ${run}`, source: 'overture', regionId: S.regionSapancaKartepe, category: 'accommodation', codes: ['kod_a'], ...over });
const place = (id: string, name: string, extra: { code?: string; confidence?: number; lat?: number; lon?: number; phone?: string; website?: string; address?: string } = {}) =>
  asOwner(
    `INSERT INTO research.source_place (source, external_id, name, codes, confidence, location, phone, website, address, providers, release)
     VALUES ('overture', $1, $2, ARRAY['lodging', $3], $4, ext.ST_SetSRID(ext.ST_MakePoint($5, $6), 4326)::ext.geography, $7, $8, $9, '{meta}', 'deneme')`,
    [id, name, extra.code ?? 'kod_a', extra.confidence ?? 0.9, extra.lon ?? 30.12, extra.lat ?? 40.62, extra.phone ?? null, extra.website ?? null, extra.address ?? null],
  );
const clear = async (): Promise<void> => {
  for (const table of ['candidate', 'import_rule', 'source_place']) await asOwner(`DELETE FROM research.${table}`);
  await asOwner('UPDATE research.source SET release = NULL, loaded_at = NULL, place_count = 0');
};
/** Tek kuralla aday üretir. */
async function pool(label: string, places: [string, string, Parameters<typeof place>[2]?][]): Promise<{ rule: Rule; items: Candidate[] }> {
  const code = `kod_${label}`;
  for (const [id, name, extra] of places) await place(`${label}-${id}`, name, { code, ...extra });
  await asOwner(`UPDATE research.source SET release = 'deneme', loaded_at = now(), place_count = (SELECT count(*) FROM research.source_place)`);
  const rule = await ok<Rule>(editor, 'POST', 'import-rules', 'ImportRule', input(label, { codes: [code] }), 201);
  await ok<Run>(editor, 'POST', `import-rules/${rule.id}/run`, 'ImportRun');
  const { items } = await ok<Page<Candidate>>(editor, 'GET', `place-candidates?ruleId=${rule.id}&limit=100`, null);
  for (const x of items) assert.deepEqual(validate('#/components/schemas/PlaceCandidate', { ...x }), []);
  return { rule, items };
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  for (const key of ['ADMIN_STATIC_DIR', 'ADMIN_REGISTER_EMAIL_DOMAINS', 'ADMIN_PHONE_LOGIN', 'ADMIN_PHONE_COUNTRIES']) delete process.env[key];
  for (const key of ['ISSUER', 'CLIENT_ID', 'CLIENT_SECRET', 'AUTHORIZATION_ENDPOINT', 'TOKEN_ENDPOINT', 'JWKS_URI']) delete process.env[`ADMIN_OIDC_${key}`];
  Object.assign(process.env, {
    DATABASE_URL_ADMIN: process.env.DATABASE_URL_ADMIN_TEST ?? '',
    ADMIN_RATE_LIMIT_KEY: `test-only-admin-rate-limit-key-can-${run}-0123456789`,
    ADMIN_CSRF_KEY: 'test-only-admin-csrf-key-0123456789abcdef',
    ADMIN_PEPPER: 'test-only-admin-pepper-0123456789abcdefgh',
    ADMIN_PUBLIC_ORIGIN: ADMIN_ORIGIN,
    RATE_LIMIT_OVERRIDES: JSON.stringify(Object.fromEntries(['admin-auth', 'admin-read', 'admin-write', 'admin-sensitive'].map((k) => [k, [{ limit: 5000, windowSeconds: 60 }]]))),
  });
  if (!process.env.DATABASE_URL_ADMIN) throw new Error('DATABASE_URL_ADMIN_TEST gerekli');
  app = await createAdminApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  editor = await person('ed', 'ops_editor');
  editor2 = await person('ed2', 'ops_editor');
  verifier = await person('ver', 'ops_verifier');
  boss = await person('yon', 'admin');
  moderator = await person('mod', 'moderator');
  support = await person('des', 'support');
  await clear();
});
after(async () => {
  await clear();
  await app?.close();
});

test('roller: girişsiz 401; moderatör ve destek okuyamaz; kuralı editör ve yönetici, adayı yalnız editör değiştirir (AZ-05)', async () => {
  const lists = ['import-sources', 'import-rules', 'import-runs', 'place-candidates', `import-sources/overture/codes?regionId=${S.regionSapancaKartepe}`];
  assert.equal((await call<Problem>('GET', '/admin/v1/place-candidates', browser())).status, 401);
  for (const who of [moderator, support]) for (const path of lists) problem(await no(who, 'GET', path), 403, 'forbidden');
  for (const who of [editor, verifier, boss]) for (const path of lists) await ok(who, 'GET', path, null);
  problem(await no(verifier, 'POST', 'import-rules', input('rol')), 403, 'forbidden');
  const rule = await ok<Rule>(boss, 'POST', 'import-rules', 'ImportRule', input('rol'), 201);
  problem(await no(verifier, 'POST', `import-rules/${rule.id}/run`), 403, 'forbidden');
  problem(await no(verifier, 'DELETE', `import-rules/${rule.id}?version=1`), 403, 'forbidden');
  const { items } = await pool('rol2', [['1', 'Rol Yeri']]);
  for (const who of [verifier, boss]) problem(await no(who, 'POST', `place-candidates/${items[0]?.id ?? ''}/reject`, { reason: 'closed', version: 1 }), 403, 'forbidden');
  // CSRF belirteci olmadan yazma yok (WEB-07).
  assert.equal((await call<Problem>('POST', '/admin/v1/import-rules', { jar: editor.client.jar }, input('csrf'))).status, 403);
});

test('kural: eklenir, düzenlenir, çalışır, silinir; aday havuzda kalır; eski sürüm 409 güncel kayıtla döner', async () => {
  const made = await ok<Rule>(editor, 'POST', 'import-rules', 'ImportRule', input('kural', { codes: ['kod_k'], radiusKm: 40, minConfidence: 0.615, requiredWords: ['  Göl ', 'GÖL'], bannedWords: ['yurt'], active: true }), 201);
  assert.deepEqual([made.minConfidence, made.radiusKm, made.requiredWords, made.active, made.version, made.lastRun], [0.62, 40, ['Göl'], true, 1, null]);
  assert.ok(made.nextRunAt !== null && Date.parse(made.nextRunAt) <= Date.now() + 1000, 'açık kural ilk fırsatta');
  // Kaynak yüklenmeden çalışınca "veri yok" yazar.
  await asOwner('UPDATE research.source SET release = NULL, loaded_at = NULL');
  assert.equal((await ok<Run>(boss, 'POST', `import-rules/${made.id}/run`, 'ImportRun')).status, 'no_source');
  await asOwner(`UPDATE research.source SET release = 'deneme', loaded_at = now()`);
  await place('k1', 'Büyük GÖL Kampı', { code: 'kod_k' });
  await place('k2', 'Göl Yurt', { code: 'kod_k', lat: 40.63 });
  await place('k3', 'Dağ Kampı', { code: 'kod_k', lat: 40.64 });
  const codes = await ok<{ items: { code: string; places: number }[] }>(editor, 'GET', `import-sources/overture/codes?regionId=${S.regionSapancaKartepe}`, null);
  assert.equal(codes.items.find((x) => x.code === 'kod_k')?.places, 3);
  const first = await ok<Run>(editor, 'POST', `import-rules/${made.id}/run`, 'ImportRun');
  assert.deepEqual([first.trigger, first.status, first.matched, first.added, first.duplicates, first.ruleName], ['manual', 'ok', 1, 1, 0, made.name]);

  const paused = await ok<Rule>(boss, 'PATCH', `import-rules/${made.id}`, 'ImportRule', { active: false, radiusKm: null, version: 1 });
  assert.deepEqual([paused.active, paused.nextRunAt, paused.radiusKm, paused.version, paused.codes, paused.newCount, paused.candidateCount, paused.lastRun?.id], [false, null, null, 2, ['kod_k'], 1, 1, first.id]);
  const stale = await call<Problem & { current: Rule }>('PATCH', `/admin/v1/import-rules/${made.id}`, editor.client, { active: true, version: 1 });
  problem(stale, 409, 'version-conflict');
  assert.equal(stale.body.current.version, 2);
  problem(await no(editor, 'DELETE', `import-rules/${made.id}?version=1`), 409, 'version-conflict');
  await ok(editor, 'DELETE', `import-rules/${made.id}?version=2`, null, undefined, 204);
  problem(await no(editor, 'POST', `import-rules/${made.id}/run`), 404, 'not-found');
  const { items } = await ok<Page<Candidate>>(editor, 'GET', 'place-candidates?q=BÜYÜK göl', null);
  assert.deepEqual(items.map((x) => [x.name, x.ruleId, x.ruleName]), [['Büyük GÖL Kampı', null, null]]);
  assert.deepEqual(await actions(made.id), ['research.rule.create', 'research.rule.run', 'research.rule.run', 'research.rule.update', 'research.rule.delete']);
});

test('kural girdisi: ad tek, bölge ve kaynak kayıtlı, kelime anlamlı, sınırlar sözleşmede (INP-01, RES-01)', async () => {
  await ok(editor, 'POST', 'import-rules', 'ImportRule', input('girdi'), 201);
  problem(await no(editor, 'POST', 'import-rules', input('girdi')), 422, 'validation-failed', '/name');
  problem(await no(editor, 'POST', 'import-rules', input('g2', { regionId: '01900000-0000-7000-8000-0000000fffff' })), 422, 'validation-failed', '/regionId');
  problem(await no(editor, 'POST', 'import-rules', input('g2', { source: 'yelp' })), 422, 'validation-failed', '/source');
  problem(await no(editor, 'POST', 'import-rules', input('g2', { bannedWords: ['??'] })), 422, 'validation-failed', '/bannedWords/0');
  for (const over of [{ codes: [] }, { codes: ['Büyük'] }, { maxPerRun: 101 }, { everyHours: 0 }, { minConfidence: 1.2 }, { radiusKm: 101 }, { category: 'otel' }, { bilinmeyen: 1 }, { requiredWords: Array.from({ length: 11 }, (_, i) => `kelime${i}`) }]) {
    problem(await no(editor, 'POST', 'import-rules', input('g2', over)), 422, 'validation-failed');
  }
  problem(await no(editor, 'GET', 'import-sources/overture/codes'), 422, 'validation-failed', '#/query/regionId');
});

test('ret iletişimi siler, geri alma kaynaktan getirir; tekrar işaretli aday ayrı tesis sayılabilir (DAT-05, BUS-02)', async () => {
  const { items } = await pool('ret', [['1', 'Ret Yeri', { phone: '+900000000201', website: 'https://ret.test/', address: 'Yol 1' }], ['2', 'RET YERİ', { confidence: 0.8 }]]);
  const first = items.find((x) => x.status === 'new');
  const twin = items.find((x) => x.status === 'duplicate');
  assert.ok(first && twin);
  assert.deepEqual(twin.duplicateOf, { kind: 'candidate', id: first.id, name: 'Ret Yeri' });
  problem(await no(editor, 'POST', `place-candidates/${first.id}/reject`, { reason: 'baska', version: 1 }), 422, 'validation-failed');
  const rejected = await ok<Candidate>(editor, 'POST', `place-candidates/${first.id}/reject`, 'PlaceCandidate', { reason: 'closed', version: 1 });
  assert.deepEqual([rejected.status, rejected.phone, rejected.website, rejected.address, rejected.decisionReason, rejected.version], ['rejected', null, null, null, 'closed', 2]);
  assert.ok(rejected.decidedByName);
  problem(await no(editor, 'POST', `place-candidates/${first.id}/reject`, { reason: 'closed', version: 2 }), 409, 'invalid-state');
  const stale = await call<Problem & { current: Candidate }>('POST', `/admin/v1/place-candidates/${first.id}/restore`, editor.client, { version: 1 });
  problem(stale, 409, 'version-conflict');
  assert.equal(stale.body.current.status, 'rejected');
  const back = await ok<Candidate>(editor2, 'POST', `place-candidates/${first.id}/restore`, 'PlaceCandidate', { version: 2 });
  assert.deepEqual([back.status, back.phone, back.decisionReason, back.decidedByName], ['new', '+900000000201', null, null]);
  const own = await ok<Candidate>(editor, 'POST', `place-candidates/${twin.id}/restore`, 'PlaceCandidate', { version: 1 });
  assert.deepEqual([own.status, own.duplicateOf], ['new', null]);
  assert.deepEqual(await actions(first.id), ['research.candidate.reject', 'research.candidate.restore']);
  problem(await no(editor, 'GET', 'place-candidates/01900000-0000-7000-8000-0000000fffff'), 404, 'not-found');
});

test('taslağa dönüştürme: tesis taslağı ve adayın bağı aynı işlemde; karar verilmiş ya da değişmiş aday taslak açtırmaz; sitede görünmez', async () => {
  const { items } = await pool('tas', [['1', `Taslak Yeri ${run}`, { phone: '+900000000202' }], ['2', `Bayat Yer ${run}`, { lat: 40.66 }]]);
  const c = items.find((x) => x.name.startsWith('Taslak'));
  const stale = items.find((x) => x.name.startsWith('Bayat'));
  assert.ok(c && stale);
  const source = { source: 'phone', observedAt: new Date(Date.now() - 60_000).toISOString() };
  const draft = (x: Candidate, version = x.version, id = x.id) => ({
    candidate: { id, version }, regionId: S.regionSapancaKartepe, category: 'accommodation', subtype: 'bungalow', name: x.name, location: x.location, districtId: S.districtSapanca,
    sources: { '/name': source, '/location': source, '/district': source },
  });
  const count = async () => (await asOwner(`SELECT 1 FROM catalog.place WHERE name LIKE $1`, [`% Yer% ${run}`])).length;
  problem(await no(editor, 'POST', 'places', draft(stale, 7)), 409, 'invalid-state');
  problem(await no(editor, 'POST', 'places', draft(stale, 1, '01900000-0000-7000-8000-0000000fffff')), 422, 'validation-failed', '/candidate/id');
  assert.equal(await count(), 0, 'aday bağlanamazsa taslak da açılmaz');
  const made = await ok<{ id: string; status: string; sources: Record<string, { source: string }> }>(editor, 'POST', 'places', 'AdminPlace', draft(c), 201);
  assert.equal(made.status, 'draft');
  assert.equal(made.sources['/name']?.source, 'phone');
  const done = await ok<Candidate>(verifier, 'GET', `place-candidates/${c.id}`, 'PlaceCandidate');
  assert.deepEqual([done.status, done.placeId, done.placeName, done.version], ['converted', made.id, c.name, 2]);
  problem(await no(editor, 'POST', 'places', draft(done)), 409, 'invalid-state');
  problem(await no(editor, 'POST', `place-candidates/${c.id}/reject`, { reason: 'closed', version: 2 }), 409, 'invalid-state');
  assert.equal(await count(), 1);
  assert.deepEqual(await actions(c.id), ['research.candidate.convert']);
  assert.deepEqual(await asOwner('SELECT 1 FROM catalog.v_published_place WHERE id = $1', [made.id]), []);
  // Yeni taslak artık katalogdaki karşılıktır: aynı yeri bulan kural onu "tekrar" açar.
  await place('tas-3', `TASLAK YERİ ${run}`, { code: 'kod_tas', lat: 40.6201 });
  const again = await ok<Page<Rule>>(editor, 'GET', 'import-rules?limit=100', null);
  const rule = again.items.find((x) => x.name === `Deneme tas ${run}`);
  assert.deepEqual((({ added, duplicates }) => [added, duplicates])(await ok<Run>(editor, 'POST', `import-rules/${rule?.id ?? ''}/run`, 'ImportRun')), [0, 1]);
  const { items: twins } = await ok<Page<Candidate>>(editor, 'GET', `place-candidates?status=duplicate&ruleId=${rule?.id ?? ''}`, null);
  assert.deepEqual(twins.map((x) => x.duplicateOf), [{ kind: 'place', id: made.id, name: c.name }]);
});

test('listeler: süzgeç, arama ve iki sıralama; sayfalar eksiksiz ve tekrarsız; bilinmeyen süzgeç ve yabancı imleç 4xx', async () => {
  const { rule } = await pool('list', Array.from({ length: 7 }, (_, i) => [String(i), `Liste ${'ABCDEFG'[i]}`, { confidence: [0.5, 0.91, 0.9, 0.7, 0.7, 0.33, 1][i] ?? 0, lat: 40.6 + i / 100, address: i === 3 ? '100%_Yol' : undefined }]));
  for (const sort of ['newest', 'confidence']) {
    const seen: Candidate[] = [];
    let cursor: string | null = null;
    do {
      const page: Page<Candidate> = await ok(editor, 'GET', `place-candidates?ruleId=${rule.id}&sort=${sort}&limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`, null);
      seen.push(...page.items);
      cursor = page.page.nextCursor;
    } while (cursor !== null);
    assert.equal(new Set(seen.map((x) => x.id)).size, 6, sort);
    if (sort === 'confidence') assert.deepEqual(seen.map((x) => x.confidence), [1, 0.91, 0.9, 0.7, 0.7, 0.5]);
  }
  const names = async (q: string) => (await ok<Page<Candidate>>(editor, 'GET', `place-candidates?ruleId=${rule.id}&${q}`, null)).items.map((x) => x.name);
  assert.deepEqual(await names(`q=${encodeURIComponent('100%_yol')}`), ['Liste D'], 'joker düz karakter');
  assert.deepEqual(await names('q=liste a'), ['Liste A']);
  assert.equal((await names('status=new&category=accommodation')).length, 6);
  assert.deepEqual(await names('category=food'), []);
  assert.deepEqual(await names(`regionId=${S.regionIgneada}`), []);
  problem(await no(editor, 'GET', 'place-candidates?status=yok'), 422, 'validation-failed', '#/query/status');
  assert.ok([400, 422].includes((await no(editor, 'GET', 'place-candidates?bilinmeyen=1')).status));
  const first = await ok<Page<Candidate>>(editor, 'GET', `place-candidates?ruleId=${rule.id}&limit=2`, null);
  assert.ok([400, 422].includes((await no(editor, 'GET', `place-candidates?limit=2&cursor=${encodeURIComponent(first.page.nextCursor ?? '')}`)).status), 'imleç süzgecine bağlı');
  const runs = await ok<Page<Run>>(editor, 'GET', `import-runs?ruleId=${rule.id}&status=ok`, null);
  assert.deepEqual(runs.items.map((x) => [x.added, x.matched]), [[6, 6]]);
  for (const x of runs.items) assert.deepEqual(validate('#/components/schemas/ImportRun', { ...x }), []);
  assert.deepEqual((await ok<Page<Run>>(editor, 'GET', `import-runs?ruleId=${rule.id}&status=failed`, null)).items, []);
});
