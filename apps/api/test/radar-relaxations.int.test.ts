// "Nasıl sıralıyoruz?" ve gevşetme önerileri uçtan uca (RAD-08 AC2, RAD-09 AC1; İL-06; INP-01, EXC-01, API-02).
// Gerçek PostgreSQL + Valkey, sentetik katalog; rotalama ve hava kapalı (dışarıya istek yok). Gevşetme sayısının
// gerçek sorgu olduğu şöyle denetlenir: önerinin yaması (JSON Merge Patch) gönderilen sorguya uygulanır, arama
// yeniden yapılır ve dönen plan sayısı önerideki sayıya eşit olmalıdır.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { localParts, resolveTimeWindow } from '../src/modules/radar/time-window.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Search = Schemas['RadarSearch'];
type Json = Record<string, unknown>;

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const FORBIDDEN = /paket|her şey dahil|en ucuz/i;
let app: NestExpressApplication;
let base = '';

/** RFC 7386: nesneler özyinelemeli birleşir, `null` alanı siler, diğer değerler (diziler dahil) bütünüyle değişir. */
function mergePatch(target: unknown, patch: unknown): unknown {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) return patch;
  const out: Json = typeof target === 'object' && target !== null && !Array.isArray(target) ? { ...(target as Json) } : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

async function post(body: unknown): Promise<{ status: number; body: Search }> {
  const res = await fetch(`${base}/v1/radar/searches`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Search };
}

async function ok(body: unknown): Promise<Search> {
  const r = await post(body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/RadarSearch', r.body), []);
  return r.body;
}

async function ranking(query = '', headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}/v1/radar/ranking${query}`, { headers: { origin: ORIGIN, ...headers } });
}

const overnight = (over: Json = {}): Json => ({
  timeWindow: { preset: 'next_weekend' },
  origin: { lat: 40.99, lon: 29.03 },
  maxDriveMinutes: 120,
  party: { adults: 2 },
  stay: { type: 'overnight', nights: 1 },
  regionIds: [S.regionSapancaKartepe],
  ...over,
});

/**
 * RAD-09 AC1: sonuç 0 → 1–3 öneri; her önerinin sayısı, yaması uygulanmış sorgunun gerçek sonucudur. Öneriler çok
 * plan getirenden aza sıralı; uygulanmış aramada öneri yok; okuma aynı önerileri döner.
 */
async function assertRelaxations(body: Json, s: Search): Promise<void> {
  assert.deepEqual(s.plans, []);
  assert.ok(s.relaxations.length >= 1 && s.relaxations.length <= 3, JSON.stringify(s.relaxations));
  const counts = s.relaxations.map((r) => r.resultCount);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
  assert.equal(new Set(s.relaxations.map((r) => r.kind)).size, s.relaxations.length, 'her türden en çok bir öneri');
  for (const r of s.relaxations) {
    assert.ok(!FORBIDDEN.test(r.description), r.description);
    const applied = await ok(mergePatch(body, r.patch));
    assert.equal(applied.plans.length, r.resultCount, `${r.kind}: ${JSON.stringify(r.patch)}`);
    assert.deepEqual(applied.relaxations, []);
  }
  const res = await fetch(`${base}/v1/radar/searches/${s.id}`, { headers: { origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.deepEqual(((await res.json()) as Search).relaxations, s.relaxations);
  const [row] = await asOwner<{ relaxations: unknown }>('SELECT relaxations FROM radar.radar_search WHERE id = $1', [s.id]);
  assert.deepEqual(row?.relaxations, s.relaxations);
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({
    RATE_LIMIT_OVERRIDES: JSON.stringify({
      'radar-anon': [{ limit: 500, windowSeconds: 60 }],
      read: [{ limit: 500, windowSeconds: 60 }],
    }),
  });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

test('"Nasıl sıralıyoruz?" (RAD-08 AC2): etkin sürümün ağırlıkları, açıklama, ücretli etki yok; ETag ve 304', async () => {
  const res = await ranking();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  const etag = res.headers.get('etag') ?? '';
  assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
  const body = (await res.json()) as Schemas['RankingVersionPublic'];
  assert.deepEqual(validate('#/components/schemas/RankingVersionPublic', body), []);
  assert.equal(body.version, 1);
  assert.deepEqual(body.weights, { vibe: 0.3, weather: 0.25, budget: 0.15, drive: 0.15, freshness: 0.1, diversity: 0.05 });
  assert.equal(body.paidInfluence, false);
  assert.ok(body.explanation.includes('his uyumu %30') && body.explanation.includes('Ücretli sıralama yoktur'), body.explanation);
  assert.ok(!FORBIDDEN.test(body.explanation));
  // API-02: yönetici kimliği, gerekçe ve iç parametreler yanıtta yok.
  assert.deepEqual(Object.keys(body).sort(), ['activeFrom', 'explanation', 'paidInfluence', 'version', 'weights']);

  const cached = await ranking('', { 'if-none-match': etag });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), '');
  const explicit = await ranking('?version=1');
  assert.equal(explicit.status, 200);
  assert.equal(explicit.headers.get('etag'), etag, 'aynı sürüm aynı yanıt');

  // Kimlik yok sayılır: oturum çerezi (geçersiz de olsa) yanıtı değiştirmez.
  const withCookie = await ranking('', { cookie: '__Host-sid=gecersiz' });
  assert.equal(withCookie.status, 200);
  assert.equal(withCookie.headers.get('etag'), etag);

  // Aramanın kullandığı sürümle aynı ağırlıklar (döküm ağırlıkları; hava ağırlığı güven katsayısıyla çarpılır).
  const s = await ok(overnight());
  assert.equal(s.rankingVersion, body.version);
  const p = s.plans[0];
  assert.ok(p);
  const b = p.scoreBreakdown;
  assert.deepEqual(
    [b.vibe.weight, b.budget.weight, b.drive.weight, b.freshness.weight, b.diversity.weight],
    [body.weights.vibe, body.weights.budget, body.weights.drive, body.weights.freshness, body.weights.diversity],
  );
  assert.equal(b.weather.weight, Math.round(body.weights.weather * b.weatherWeightFactor * 1000) / 1000);
});

test('"Nasıl sıralıyoruz?": taslak ve olmayan sürüm aynı 404; biçimsiz sürüm ve bilinmeyen parametre reddedilir', async () => {
  // Öteki dosyalar da sürüm açar: numara sabit yazılmaz.
  const [row] = await asOwner<{ version: number }>(
    `INSERT INTO radar.ranking_version
       (version, w_vibe, w_weather, w_budget, w_drive, w_freshness, w_diversity, params, status, reason, created_by_admin_id)
     SELECT (SELECT max(version) + 1 FROM radar.ranking_version), 0.4, 0.2, 0.1, 0.1, 0.1, 0.1, params, 'draft', 'yayımlanmamış deneme ağırlıkları', $1
     FROM radar.ranking_version WHERE version = 1 RETURNING version`,
    [S.adminSubmitter],
  );
  try {
    const draft = await ranking(`?version=${row?.version ?? 0}`);
    const missing = await ranking('?version=99999');
    assert.equal(draft.status, 404);
    assert.equal(missing.status, 404);
    const strip = (problem: Record<string, unknown>) => Object.fromEntries(Object.entries(problem).filter(([k]) => k !== 'requestId' && k !== 'instance'));
    assert.deepEqual(strip((await draft.json()) as Record<string, unknown>), strip((await missing.json()) as Record<string, unknown>), 'taslağın varlığı sızmaz');
    const active = (await (await ranking()).json()) as Schemas['RankingVersionPublic'];
    assert.equal(active.version, 1, 'taslak etkin sürümü değiştirmez');
  } finally {
    await asOwner('DELETE FROM radar.ranking_version WHERE version = $1', [row?.version]);
  }

  for (const bad of ['?version=0', '?version=abc', '?version=1.5', '?version=1&version=2']) {
    const res = await ranking(bad);
    assert.equal(res.status, 422, bad);
    const problem = (await res.json()) as { errors?: { pointer: string }[] };
    assert.equal(problem.errors?.[0]?.pointer, '#/query/version', bad);
  }
  const unknown = await ranking('?sort=weight');
  assert.equal(unknown.status, 422);
  assert.equal(((await unknown.json()) as { errors?: { pointer: string }[] }).errors?.[0]?.pointer, '#/query/sort');
});

test('"Nasıl sıralıyoruz?" ve arama: etkin sürümün biçimi bozuksa ikisi de 503 (EXC-01, varsayılanla devam yok)', async () => {
  await asOwner("UPDATE radar.ranking_version SET params = params - 'driveExponent' WHERE version = 1");
  try {
    const res = await ranking();
    assert.equal(res.status, 503);
    assert.ok(!(await res.text()).includes('driveExponent'), 'iç ayrıntı sızmaz');
    assert.equal((await post(overnight())).status, 503);
  } finally {
    await asOwner(`UPDATE radar.ranking_version SET params = params || '{"driveExponent": 1.5}'::jsonb WHERE version = 1`);
  }
  assert.equal((await ranking()).status, 200);
});

test('gevşetme (RAD-09): kapsam dışı aramada en küçük sonuç veren menzil önerilir; sayı gerçek arama sonucuyla aynı', async () => {
  const body: Json = {
    timeWindow: { preset: 'next_weekend' },
    origin: { districtId: S.districtBesiktas },
    maxDriveMinutes: 30,
    party: { adults: 2 },
  };
  const s = await ok(body);
  assert.equal(s.coverage.inCoverage, false);
  const range = s.relaxations.find((r) => r.kind === 'increase_range');
  assert.ok(range, JSON.stringify(s.relaxations));
  const v = (range.patch as { maxDriveMinutes: number }).maxDriveMinutes;
  assert.equal(range.description, `Menzili ${v} dakikaya çıkar.`);
  assert.ok([60, 90, 120].includes(v), String(v));
  assert.ok(range.resultCount <= 5, 'anonim sonuç sınırı (RAD-01 AC3)');
  // En küçük artış: bir önceki adım sonuç vermez.
  if (v > 60) assert.deepEqual((await ok({ ...body, maxDriveMinutes: v - 30 })).plans, []);
  await assertRelaxations(body, s);
});

test('gevşetme (RAD-09): "yok" doğrulanmış şart etiketi tercihe çevrilir; tek tek yetmezse hepsi birlikte', async () => {
  const falseTag = (place: string, tag: string) =>
    asOwner(
      `INSERT INTO catalog.place_tag (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
       VALUES ($1, $2, false, 'onsite', now(), $3)`,
      [place, tag, S.adminSubmitter],
    );
  const places = [S.placeBungalow, S.placeCamp];
  try {
    for (const p of places) await falseTag(p, 'hiking');
    const one = overnight({ vibe: { tags: [{ tag: 'hiking', required: true }, { tag: 'lakeside', required: false }] } });
    const s1 = await ok(one);
    assert.deepEqual(
      s1.relaxations.map((r) => [r.kind, r.resultCount]),
      [['required_to_preferred', 2]],
    );
    const r1 = s1.relaxations[0] as Schemas['Relaxation'];
    assert.match(r1.description, /^".+" şartını tercihe çevir\.$/);
    assert.deepEqual(r1.patch, { vibe: { tags: [{ tag: 'hiking', required: false }, { tag: 'lakeside', required: false }] } });
    await assertRelaxations(one, s1);

    for (const p of places) await falseTag(p, 'atv');
    const two = overnight({ vibe: { tags: [{ tag: 'hiking', required: true }, { tag: 'atv', required: true }] } });
    const s2 = await ok(two);
    assert.deepEqual(
      s2.relaxations.map((r) => [r.kind, r.description, r.resultCount]),
      [['required_to_preferred', 'Şart etiketlerinin hepsini tercihe çevir.', 2]],
    );
    await assertRelaxations(two, s2);
  } finally {
    await asOwner("DELETE FROM catalog.place_tag WHERE tag_code IN ('hiking', 'atv') AND place_id = ANY($1::uuid[])", [places]);
  }
});

test('gevşetme (RAD-09): katı bütçede esnek bütçe önerilir; sayı gerçek arama sonucuyla aynı', async () => {
  const body = overnight({ budget: { perPersonMaxKurus: 10_000, mode: 'strict' } });
  const s = await ok(body);
  const flexible = s.relaxations.find((r) => r.kind === 'budget_flexible');
  assert.ok(flexible, JSON.stringify(s.relaxations));
  assert.deepEqual(flexible.patch, { budget: { mode: 'flexible' } });
  assert.equal(flexible.resultCount, 2);
  await assertRelaxations(body, s);
});

test('gevşetme (RAD-09): o gece kapalı tesisler için tarih kaydırılır; hazır seçim açık aralığa çevrilir', async () => {
  const resolved = resolveTimeWindow({ preset: 'next_weekend' }, Date.now());
  assert.ok(resolved.ok);
  const saturday = localParts(resolved.window.start).date;
  const places = [S.placeBungalow, S.placeCamp];
  await asOwner(
    `INSERT INTO catalog.season (subject_type, place_id, root_place_id, starts_on, ends_on, recurring_yearly, state,
       observed_at, source, observed_by_admin_id)
     SELECT 'place', p, p, $2::date, $2::date, false, 'closed', now(), 'phone', $3 FROM unnest($1::uuid[]) AS p`,
    [places, saturday, S.adminSubmitter],
  );
  try {
    const body = overnight();
    const s = await ok(body);
    const shift = s.relaxations.find((r) => r.kind === 'shift_dates');
    assert.ok(shift, JSON.stringify(s.relaxations));
    assert.deepEqual(s.relaxations.map((r) => r.kind), ['shift_dates'], 'menzil ve şart değişikliği kapalı geceyi açmaz');
    assert.match(shift.description, /^Tarihi .+ \(Pazar–Pazartesi\) olarak değiştir\.$/, 'eşitlikte bir gün sonrası');
    const tw = (shift.patch as { timeWindow: Record<string, unknown> }).timeWindow;
    assert.equal(tw.preset, null);
    assert.equal(Date.parse(tw.start as string) - resolved.window.start, 86_400_000);
    assert.equal(shift.resultCount, 2);
    await assertRelaxations(body, s);
  } finally {
    await asOwner("DELETE FROM catalog.season WHERE state = 'closed' AND starts_on = $1::date AND root_place_id = ANY($2::uuid[])", [saturday, places]);
  }
});

test('gevşetme yalnız sonuç 0 iken: sonuç varsa öneri yok ve kayıtta boş', async () => {
  const s = await ok(overnight());
  assert.ok(s.plans.length > 0);
  assert.deepEqual(s.relaxations, []);
  const [row] = await asOwner<{ relaxations: unknown }>('SELECT relaxations FROM radar.radar_search WHERE id = $1', [s.id]);
  assert.equal(row?.relaxations, null);
});
