// Katalog okuma uçları uçtan uca (CAT-01, PLC-01, PLC-02): sentetik fikstür → PostgreSQL yayın görünümleri
// (app_api) → HTTP. Yanıtlar spec'e karşı doğrulanır; önce meşru akış, sonra her testte tek değişken.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
let app: NestExpressApplication;
let base: string;

interface Card {
  district: string;
  id: string;
  name: string;
  category: string;
  license: { licenseNumber: string; verifiedAt: string } | null;
  priceRange: { minKurus: number; maxKurus: number } | null;
}
interface Page {
  items: Card[];
  page: { nextCursor: string | null; limit: number };
}
interface Problem {
  status: number;
  code: string;
  errors?: { pointer: string; code: string }[];
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

async function get<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T; res: Response }> {
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, res };
}

function assertPage(body: Page): void {
  for (const item of body.items) assert.deepEqual(validate('#/components/schemas/PlaceCard', item), [], item.name);
  assert.deepEqual(validate('#/components/schemas/PageInfo', body.page), []);
}

const byId = (cards: Card[], id: string): Card => {
  const card = cards.find((c) => c.id === id);
  assert.ok(card);
  return card;
};

/** Tüm sayfaları imleçle gezer. */
async function allPages(query: string): Promise<Card[]> {
  const out: Card[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const sep = query ? '&' : '';
    const page: { status: number; body: Page } = await get<Page>(`/v1/places?${query}${sep}limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    const { status, body } = page;
    assert.equal(status, 200);
    assertPage(body);
    out.push(...body.items);
    cursor = body.page.nextCursor;
    if (!cursor) return out;
  }
  throw new Error('sayfalama bitmedi');
}

test('GET /v1/regions: iki pilot bölge, spec\'e uyar, önbellek başlıkları', async () => {
  const { status, body, res } = await get<{ items: { id: string; slug: string }[] }>('/v1/regions');
  assert.equal(status, 200);
  for (const r of body.items) assert.deepEqual(validate('#/components/schemas/Region', r), []);
  assert.deepEqual(body.items.map((r) => r.slug).sort(), ['igneada', 'sapanca-kartepe']);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  const etag = res.headers.get('etag') as string;
  assert.match(etag, /^"[A-Za-z0-9_-]{43}"$/);
  const again = await get('/v1/regions', { headers: { 'If-None-Match': etag } });
  assert.equal(again.status, 304);
});

test('GET /v1/places: yalnız yayındaki tesisler, imleçle tam ve tekrarsız; taslak yok', async () => {
  const byName = await allPages('');
  assert.equal(byName.length, 6);
  assert.equal(new Set(byName.map((c) => c.id)).size, 6);
  assert.ok(!byName.some((c) => c.id === S.placeDraft), 'taslak listelenmemeli');
  const names = byName.map((c) => c.name);
  assert.deepEqual(names, [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  // -verifiedAt: belgeliler önce, en yeni doğrulama başta; belgesizler sonda.
  const byVerified = await allPages('sort=-verifiedAt');
  assert.deepEqual(new Set(byVerified.map((c) => c.id)), new Set(byName.map((c) => c.id)));
  const verified = byVerified.filter((c) => c.license).map((c) => c.license?.verifiedAt ?? '');
  assert.deepEqual(verified, [...verified].sort().reverse());
  assert.ok(byVerified.findIndex((c) => !c.license) >= verified.length);
});

test('GET /v1/places: konaklama kartında belge numarası; filtreler', async () => {
  const acc = await allPages('category=accommodation');
  assert.deepEqual(acc.map((c) => c.id).sort(), [S.placeBungalow, S.placeCamp, S.placeGlamping].sort());
  assert.ok(acc.every((c) => c.license && /^SYN-/.test(c.license.licenseNumber)));
  const igneada = await allPages(`regionId=${S.regionIgneada}`);
  assert.deepEqual(igneada.map((c) => c.id).sort(), [S.placeGlamping, S.placeTrail].sort());
  const tagged = await allPages('tag=lakeside,pet_friendly');
  assert.deepEqual(tagged.map((c) => c.id), [S.placeBungalow]);
  // Ad ve ilçe araması: Türkçe harf ve büyük/küçük harf ayrımı yok; joker karakter düz metindir (G-64).
  const name = byId(acc, S.placeBungalow).name;
  for (const q of [name, name.toLocaleUpperCase('tr-TR'), name.slice(0, 4)]) {
    assert.ok((await allPages(`q=${encodeURIComponent(q)}`)).some((c) => c.id === S.placeBungalow), q);
  }
  const district = byId(acc, S.placeBungalow).district;
  assert.ok((await allPages(`q=${encodeURIComponent(district)}`)).some((c) => c.id === S.placeBungalow), district);
  assert.deepEqual(await allPages('q=%25%25'), []);
  assert.equal((await get('/v1/places?q=a')).status, 422);
  // 100 günlük gözlem aralığa girmez; 10 ve 50 günlük girer.
  const bungalow = acc.find((c) => c.id === S.placeBungalow);
  assert.deepEqual(bungalow?.priceRange && [bungalow.priceRange.minKurus, bungalow.priceRange.maxKurus], [333_300, 444_400]);
});

test('imleç: başka sorguda, değiştirilmiş ya da bozuk imleç 422', async () => {
  const first = await get<Page>('/v1/places?limit=2');
  const cursor = first.body.page.nextCursor as string;
  assert.ok(cursor);
  // Meşru kullanım çalışıyor.
  assert.equal((await get(`/v1/places?limit=2&cursor=${encodeURIComponent(cursor)}`)).status, 200);
  for (const path of [
    `/v1/places?limit=2&category=food&cursor=${encodeURIComponent(cursor)}`,
    `/v1/places?limit=2&sort=-verifiedAt&cursor=${encodeURIComponent(cursor)}`,
    `/v1/places?limit=2&cursor=${encodeURIComponent(`${cursor.slice(0, -2)}AA`)}`,
    '/v1/places?cursor=bozuk',
  ]) {
    const { status, body, res } = await get<Problem>(path);
    assert.equal(status, 422, path);
    assert.deepEqual(validate('#/components/schemas/ValidationProblem', body), []);
    assert.deepEqual(body.errors?.map((e) => e.pointer), ['#/query/cursor']);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  // Sayfa boyutu imlece bağlı değil: aynı sorgu farklı limitle devam edebilir.
  assert.equal((await get(`/v1/places?limit=5&cursor=${encodeURIComponent(cursor)}`)).status, 200);
});

test('liste sorgusu doğrulaması: kapalı liste, sınırlar, bilinmeyen etiket (INP-01)', async () => {
  const { status, body } = await get<Problem>('/v1/places?limit=101&category=hotel&tag=nope&sort=name,id&x=1');
  assert.equal(status, 422);
  assert.deepEqual(
    body.errors?.map((e) => [e.pointer, e.code]),
    [['#/query/x', 'unknown_field']],
  );
  const fields = await get<Problem>('/v1/places?limit=101&category=hotel&tag=nope&sort=name,id');
  assert.deepEqual(
    fields.body.errors?.map((e) => e.pointer),
    ['#/query/category', '#/query/tag', '#/query/sort', '#/query/limit'],
  );
  assert.equal((await get('/v1/places?limit=1&limit=2')).status, 422);
});

test('GET /v1/places/{id}: ayrıntı spec\'e uyar; gizli fiyat tutarsız, kişi başı türetilir, uyarılar', async () => {
  const { status, body, res } = await get<{
    units: { id: string; prices: { dayType: string; amountKurus: number | null; freshness: string; perPersonDerived: number | null }[] }[];
    warnings: { code: string }[];
    disclaimer: string;
    license: { licenseNumber: string } | null;
  }>(`/v1/places/${S.placeBungalow}`);
  assert.equal(status, 200);
  assert.deepEqual(validate('#/components/schemas/PlaceDetail', body), []);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=60');
  const large = body.units.find((u) => u.id === S.unitBungalowLarge);
  assert.deepEqual(
    large?.prices.map((p) => [p.dayType, p.amountKurus, p.freshness, p.perPersonDerived]),
    [
      ['weekday', 333_300, 'fresh', 83_325],
      ['weekend', 444_400, 'stale', 111_100],
    ],
  );
  const small = body.units.find((u) => u.id === S.unitBungalowSmall);
  assert.deepEqual(small?.prices.map((p) => [p.amountKurus, p.freshness, p.perPersonDerived]), [[null, 'hidden', null]]);
  assert.deepEqual(body.warnings.map((w) => w.code), ['price_stale', 'price_hidden']);
  assert.match(body.disclaimer, /rezervasyon ya da ödeme almaz/);
  // Belge sahibi, kanıt ve admin bilgisi yanıtta yok (API-02).
  const raw = JSON.stringify(body);
  for (const leak of ['holder', 'evidence', 'admin', 'Sahip', S.adminSubmitter, S.adminVerifier]) {
    assert.ok(!raw.includes(leak), leak);
  }
  const camp = await get<{ warnings: { code: string }[] }>(`/v1/places/${S.placeCamp}`);
  assert.deepEqual(camp.body.warnings.map((w) => w.code), ['pet_policy_unverified', 'opening_unverified']);
  const atv = await get<{ experiences: { prices: { perPersonDerived: number | null }[] }[] }>(`/v1/places/${S.placeAtv}`);
  assert.equal(atv.status, 200);
  assert.equal(atv.body.experiences[0]?.prices[0]?.perPersonDerived, null);
});

test('GET /v1/places/{id}: taslak, bilinmeyen ve biçimsiz kimlik aynı 404; ETag ile 304', async () => {
  for (const id of [S.placeDraft, '01900000-0000-7000-8000-0000000fffff', 'not-a-uuid', '01900000-0000-4000-8000-000000000f01']) {
    const { status, body, res } = await get<Problem>(`/v1/places/${id}`);
    assert.equal(status, 404, id);
    assert.equal(body.code, 'not-found');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }
  const first = await get(`/v1/places/${S.placeCafe}`);
  const etag = first.res.headers.get('etag') as string;
  assert.equal((await get(`/v1/places/${S.placeCafe}`, { headers: { 'If-None-Match': etag } })).status, 304);
  assert.equal((await get(`/v1/places/${S.placeCafe}?searchId=bozuk`)).status, 422);
  assert.equal((await get(`/v1/places/${S.placeCafe}?searchId=${S.placeCafe}`)).status, 200);
});
