// Weekend Radar plan üretimi uçtan uca (RAD-B; PRD §4.2–4.7; RAD-03…RAD-07, RAD-08 AC1, İL-04, İL-11; AZ-02).
// Gerçek PostgreSQL + Valkey, sentetik katalog. Rotalama ve hava kapalı (dışarıya istek yok): süreler kuş uçuşundan
// yaklaşık; menzil testi süre servisini test içinde sabit sürelerle değiştirir. Sonuçlar tarihten bağımsız olsun diye
// konaklamalı aramalar Sapanca–Kartepe bölgesiyle sınırlanır (bungalov bütün yıl açık; kampta açıklık kaydı yok).
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Schemas } from '@travel/contract';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { Redis } from 'ioredis';
import { ROUTING_ATTRIBUTION, TravelTimes } from '../src/modules/geo/index.js';
import { asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

type Plan = Schemas['PlanSuggestion'];
type Search = Schemas['RadarSearch'];

const validate = responseValidator(loadSpec('43-openapi.yaml'));
const ORIGIN = 'http://127.0.0.1:3000';
const FORBIDDEN = /paket|her şey dahil|en ucuz/i;
let app: NestExpressApplication;
let base = '';

async function search(body: unknown): Promise<{ status: number; body: Search }> {
  const res = await fetch(`${base}/v1/radar/searches`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Search };
}

async function read(id: string): Promise<Search> {
  const res = await fetch(`${base}/v1/radar/searches/${id}`, { headers: { origin: ORIGIN } });
  assert.equal(res.status, 200);
  return (await res.json()) as Search;
}

async function ok(body: unknown): Promise<Search> {
  const r = await search(body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(validate('#/components/schemas/RadarSearch', r.body), []);
  return r.body;
}

const anchorOf = (p: Plan) => p.accommodation?.place.id ?? p.activities[0]?.place.id;
const planFor = (s: Search, placeId: string) => s.plans.find((p) => anchorOf(p) === placeId);
const codes = (p: Plan | undefined) => (p?.warnings ?? []).map((w) => w.code);

const overnight = (over: Record<string, unknown> = {}) => ({
  timeWindow: { preset: 'next_weekend' },
  origin: { lat: 40.99, lon: 29.03 },
  maxDriveMinutes: 120,
  party: { adults: 2 },
  stay: { type: 'overnight', nights: 1 },
  regionIds: [S.regionSapancaKartepe],
  ...over,
});

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  await asOwner("UPDATE platform.feature_flag SET enabled = true WHERE key = 'radar.anonymous.enabled'");
  const url = process.env.VALKEY_URL_TEST;
  if (!url) throw new Error('VALKEY_URL_TEST gerekli');
  const r = new Redis(url);
  await r.flushdb();
  r.disconnect();
  useTestEnv({ RATE_LIMIT_OVERRIDES: JSON.stringify({ 'radar-anon': [{ limit: 200, windowSeconds: 60 }] }) });
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

test('konaklamalı plan: döküm toplamı = skor, ≤ 3 neden, maliyet aralığı, bağlantı sırası, kayıt ve okuma aynı', async () => {
  const s = await ok(overnight({ vibe: { tags: [{ tag: 'lakeside', required: false }] } }));
  assert.equal(s.coverage.inCoverage, true);
  assert.equal(s.coverage.message, null);
  assert.deepEqual(s.coverage.regions.map((r) => r.id), [S.regionSapancaKartepe]);
  assert.equal(s.routingStatus, 'approximate');
  assert.ok(planFor(s, S.placeBungalow) && planFor(s, S.placeCamp), JSON.stringify(s.plans.map(anchorOf)));
  assert.deepEqual(
    s.plans.map((p) => p.rank),
    s.plans.map((_, i) => i + 1),
  );
  assert.equal(s.plans[0] && anchorOf(s.plans[0]), S.placeBungalow, 'göl kenarı tercihi eşleşen önde');

  // RAD-07 AC2, İL-04: hiçbir metinde "paket", "her şey dahil", "en ucuz" yok.
  assert.ok(!FORBIDDEN.test(JSON.stringify(s.plans)));
  for (const p of s.plans) {
    const b = p.scoreBreakdown;
    const parts = [b.vibe, b.weather, b.budget, b.drive, b.freshness, b.diversity].reduce((sum, c) => sum + c.points, 0);
    const penalties = b.penalties.reduce((sum, x) => sum + x.points, 0);
    assert.equal(Math.round((parts - penalties) * 100) / 100, b.total);
    assert.equal(p.score, b.total);
    assert.ok(p.reasons.length >= 1 && p.reasons.length <= 3);
    assert.deepEqual(p.cost.excludes, ['road_costs']);
    assert.equal(p.travel.note, 'Trafiksiz tahmini süre');
    assert.equal(p.travel.approximate, true);
    assert.ok(codes(p).includes('drive_time_approximate'));
    assert.ok(p.disclaimer.length > 0);
    assert.ok(p.timeline.some((e) => e.kind === 'arrival') && p.timeline.some((e) => e.kind === 'departure'));
  }

  const bungalow = planFor(s, S.placeBungalow) as Plan;
  assert.equal(bungalow.accommodation?.nights, 1);
  assert.deepEqual(bungalow.accommodation?.unitOptions.cheapest.map((u) => [u.unitId, u.count]), [[S.unitBungalowLarge, 1]], 'fiyatı gizli küçük ünite yerine');
  // Cumartesi gecesi hafta sonu fiyatı (50 günlük gözlem → güncel olmayabilir) ve ATV (kişi başı × 2).
  const accommodation = bungalow.cost.components.find((c) => c.kind === 'accommodation');
  assert.deepEqual(accommodation?.range, { minKurus: 444_400, maxKurus: 444_400, currency: 'TRY' });
  assert.equal(accommodation?.freshness, 'stale');
  assert.ok(codes(bungalow).includes('price_stale'));
  assert.ok(bungalow.activities.some((a) => a.place.id === S.placeAtv && a.experienceId === S.experienceAtv));
  assert.ok(bungalow.food.some((f) => f.place.id === S.placeCafe));
  assert.deepEqual(bungalow.cost.total, { minKurus: 444_400 + 111_000, maxKurus: 444_400 + 111_000, currency: 'TRY' });
  assert.deepEqual(bungalow.cost.perPerson, { minKurus: 277_700, maxKurus: 277_700, currency: 'TRY' });
  assert.ok(bungalow.reasons.some((r) => r.component === 'vibe' && r.text.includes('göl')), JSON.stringify(bungalow.reasons));

  // Bağlantılar: önce konaklamanın kanal bağlantıları, sonra aktivite; affiliate en sonda ve ifşa metniyle (İL-11).
  const links = bungalow.outboundLinks;
  assert.deepEqual(links.slice(0, 3).map((l) => l.label), ['WhatsApp', 'Web sitesi', 'Instagram']);
  const firstAffiliate = links.findIndex((l) => l.kind === 'affiliate');
  assert.ok(firstAffiliate > 0, 'affiliate var');
  assert.ok(links.slice(firstAffiliate).every((l) => l.kind === 'affiliate' && l.disclosure));
  assert.ok(links.every((l) => /^\/r\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(l.redirectUrl)));
  // PLC-03 AC2: konaklamanın WhatsApp hazır mesajı yalnız sorgudaki bilgiyi taşır (giriş günü, gece, kişi).
  const wa = await fetch(`${base}${links[0]?.redirectUrl}`, { headers: { origin: ORIGIN }, redirect: 'manual' });
  assert.equal(wa.status, 302);
  const text = new URL(wa.headers.get('location') ?? '').searchParams.get('text') ?? '';
  assert.match(text, /\(1 gece\)/);
  assert.match(text, /Kişi sayısı: 2/);
  assert.ok(!text.includes('Evcil hayvan'), 'evcil hayvan sorulmadı');

  const camp = planFor(s, S.placeCamp) as Plan;
  assert.ok(codes(camp).includes('opening_unverified'), 'kampta açıklık kaydı yok');
  assert.equal(camp.accommodation?.unitOptions.cheapest[0]?.unitId, S.unitCampPitch);

  // Kayıt: planlar aramayla aynı işlemde; nedenler kod olarak, sıra ve skor sütunlarda.
  const rows = await asOwner<{ rank: number; place_id: string; score: string; reasons: { code: string }[]; plan: { schemaVersion: number } }>(
    'SELECT rank, place_id, score::text, reasons, plan FROM radar.plan_suggestion WHERE search_id = $1 ORDER BY rank',
    [s.id],
  );
  assert.deepEqual(
    rows.map((r) => [r.rank, r.place_id, Number(r.score)]),
    s.plans.map((p) => [p.rank, anchorOf(p), p.score]),
  );
  assert.ok(rows.every((r) => r.plan.schemaVersion === 1 && r.reasons.every((x) => typeof x.code === 'string')));
  assert.ok(!JSON.stringify(rows).includes('40.99'), 'çıkış koordinatı plan kaydında yok');

  // Okuma: POST yanıtının aynısı (anonim aramada çıkış noktası gizli).
  const got = await read(s.id);
  assert.deepEqual(validate('#/components/schemas/RadarSearch', got), []);
  assert.deepEqual(got.plans, s.plans);
  assert.deepEqual(got.coverage, s.coverage);
});

test('menzil (RAD-05 AC1): 90 dk menzilde 90 dakikalık tesis listelenir, 95 dakikalık listelenmez', async () => {
  const tt = app.get(TravelTimes);
  const original = tt.fromOrigin.bind(tt);
  tt.fromOrigin = (_origin, targets) =>
    Promise.resolve({
      status: 'available' as const,
      times: new Map(targets.map((t) => [t.placeId, { durationS: t.placeId === S.placeBungalow ? 90 * 60 : 95 * 60, distanceM: 120_000, approximate: false }])),
      dataset: 'test',
      attribution: ROUTING_ATTRIBUTION,
    });
  try {
    const s = await ok(overnight({ maxDriveMinutes: 90 }));
    assert.deepEqual(s.plans.map(anchorOf), [S.placeBungalow]);
    assert.equal(s.routingStatus, 'available');
    const p = s.plans[0] as Plan;
    assert.deepEqual(p.travel, { driveMinutes: 90, approximate: false, note: 'Trafiksiz tahmini süre' });
    assert.ok(!codes(p).includes('drive_time_approximate'));
  } finally {
    tt.fromOrigin = original;
  }
});

test('bütçe (RAD-03): katıda bütçeyi aşan elenir, önce isteğe bağlı aktivite çıkar; esnekte kalır ve uyarı alır', async () => {
  const budget = (mode: 'strict' | 'flexible') => overnight({ budget: { perPersonMaxKurus: 50_000, mode } });
  const strict = await ok(budget('strict'));
  assert.deepEqual(strict.plans.map(anchorOf), [S.placeCamp], 'bungalov kişi başı 2.777 TL');
  const camp = strict.plans[0] as Plan;
  assert.ok(!camp.activities.some((a) => a.place.id === S.placeAtv), 'ATV çıkarıldı');
  assert.deepEqual(camp.cost.perPerson, { minKurus: 22_200, maxKurus: 22_200, currency: 'TRY' });
  assert.equal(camp.scoreBreakdown.budget.value, 1);

  const flexible = await ok(budget('flexible'));
  const bungalow = planFor(flexible, S.placeBungalow);
  assert.ok(bungalow);
  const over = bungalow.warnings.find((w) => w.code === 'over_budget');
  assert.match(over?.message ?? '', /^Bütçenin %\d+ üstünde\.$/);
  assert.equal(bungalow.scoreBreakdown.budget.value, 0);
});

test('şart etiketi (RAD-04 AC2): "yok" doğrulanmış etiket eler; bilinmeyen etiket kalır ve ceza alır', async () => {
  const body = overnight({ vibe: { tags: [{ tag: 'lakeside', required: true }] } });
  const first = await ok(body);
  const camp = planFor(first, S.placeCamp);
  assert.ok(camp, 'kampta göl kenarı bilinmiyor');
  assert.ok(camp.scoreBreakdown.penalties.some((p) => p.code === 'unknown_required_tag'));
  assert.ok(!(planFor(first, S.placeBungalow)?.scoreBreakdown.penalties ?? []).some((p) => p.code === 'unknown_required_tag'));

  await asOwner(
    `INSERT INTO catalog.place_tag (place_id, tag_code, value, source, observed_at, observed_by_admin_id)
     VALUES ($1, 'lakeside', false, 'onsite', now(), $2)`,
    [S.placeCamp, S.adminSubmitter],
  );
  try {
    const second = await ok(body);
    assert.deepEqual(second.plans.map(anchorOf), [S.placeBungalow]);
  } finally {
    await asOwner("DELETE FROM catalog.place_tag WHERE place_id = $1 AND tag_code = 'lakeside'", [S.placeCamp]);
  }
});

test('evcil hayvan ve kapasite (RAD-04, PRD §4.2): sınırı aşan elenir; politika yoksa uyarı; yatak yetmezse elenir', async () => {
  const one = await ok(overnight({ party: { adults: 2, pets: { count: 1, size: 'small' } } }));
  const bungalow = planFor(one, S.placeBungalow);
  assert.ok(bungalow);
  assert.deepEqual(
    bungalow.cost.components.find((c) => c.kind === 'pet_fee')?.range,
    { minKurus: 11_100, maxKurus: 11_100, currency: 'TRY' },
    'hayvan başı gece ücreti',
  );
  const camp = planFor(one, S.placeCamp);
  assert.ok(camp);
  assert.ok(codes(camp).includes('pet_policy_unverified'));

  const two = await ok(overnight({ party: { adults: 2, pets: { count: 2, size: 'small' } } }));
  assert.equal(planFor(two, S.placeBungalow), undefined, 'en çok 1 hayvan');

  const crowd = await ok(overnight({ party: { adults: 17 } }));
  assert.equal(planFor(crowd, S.placeBungalow), undefined, '3 × 4 + 2 × 2 = 16 yetişkin yatağı');
  assert.ok(planFor(crowd, S.placeCamp));
});

test('günübirlik: konaklama yok; ana aktivite ilk sırada 0 dakika; kişi başı aktivite tutarı', async () => {
  const s = await ok({
    timeWindow: { preset: 'next_weekend' },
    origin: { lat: 40.99, lon: 29.03 },
    maxDriveMinutes: 120,
    party: { adults: 3 },
    stay: { type: 'day_trip' },
    regionIds: [S.regionSapancaKartepe],
  });
  const atv = planFor(s, S.placeAtv);
  assert.ok(atv, JSON.stringify(s.plans.map(anchorOf)));
  assert.equal(atv.accommodation, null);
  assert.deepEqual([atv.activities[0]?.place.id, atv.activities[0]?.driveMinutesFromStay], [S.placeAtv, 0]);
  assert.deepEqual(atv.cost.perPerson, { minKurus: 55_500, maxKurus: 55_500, currency: 'TRY' });
  assert.ok(atv.timeline.every((e) => e.day === atv.timeline[0]?.day), 'tek gün');
});

test('kapsam dışı (PRD §4.7): menzilde tesis yok → bölge adlarıyla mesaj; okumada aynı', async () => {
  const s = await ok({
    timeWindow: { preset: 'next_weekend' },
    origin: { districtId: S.districtBesiktas },
    maxDriveMinutes: 30,
    party: { adults: 2 },
  });
  assert.deepEqual(s.plans, []);
  assert.equal(s.coverage.inCoverage, false);
  const names = s.coverage.regions.map((r) => r.name);
  assert.ok(names.includes('Sapanca–Kartepe') && names.includes('İğneada'), JSON.stringify(names));
  assert.match(s.coverage.message ?? '', /^Şu an yalnız .+ bölgelerinde doğrulanmış veri var\.$/);
  assert.deepEqual((await read(s.id)).coverage, s.coverage);
});
