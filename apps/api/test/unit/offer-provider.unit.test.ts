// Viator istemcisi (ADM-18; EXT-01, EXT-02, KEY-01, RES-01): belgedeki istek biçimi, güvenilmeyen yanıtın ayıklanması, hata
// kodlarının ayrımı ve sınırlar. Dış servise gidilmez: sağlayıcı süreç içi taklit (test/support/viator-stub.ts).
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { type CallOptions, ProviderCallError } from '../../src/modules/outbound/providers/provider.js';
import { plainText, turkishDestinations, VIATOR_ORIGINS, ViatorProvider, viatorUrl } from '../../src/modules/outbound/providers/viator.js';
import { loadWorkerConfig } from '../../src/platform/config.js';
import { placeCampaign } from '../../src/platform/offer-providers.js';
import { productionSecrets, productionUrls, useTestEnv } from '../support/env.js';
import { type StubReply, stubBooking, ViatorStub } from '../support/viator-stub.js';

let stub: ViatorStub;
let viator: ViatorProvider;
let opts: CallOptions;
const CAMPAIGN = placeCampaign('01938a2e-7c4b-7d21-9f3a-2b6c1e0d4a10');

before(async () => {
  stub = await new ViatorStub().listen();
  viator = new ViatorProvider(stub.origin);
  opts = { apiKey: stub.key, environment: 'production', signal: new AbortController().signal };
});
beforeEach(() => {
  stub.calls.length = 0;
  stub.override = null;
});
after(() => stub.close());

const failure = async (run: () => Promise<unknown>): Promise<ProviderCallError> => {
  try {
    await run();
  } catch (err) {
    assert.ok(err instanceof ProviderCallError, String(err));
    return err;
  }
  throw new Error('hata bekleniyordu');
};
const answer = (reply: StubReply) => {
  stub.override = () => reply;
};

test('adresler kodda sabit; istek belgedeki başlık, yol ve gövdeyle gider; anahtar adreste yer almaz', async () => {
  assert.deepEqual(VIATOR_ORIGINS, { production: 'https://api.viator.com', sandbox: 'https://api.sandbox.viator.com' });
  const found = await viator.search({ term: 'bike', destination: '30000', campaign: CAMPAIGN }, opts);
  assert.equal(found.value.total, 1);
  await viator.search({ term: null, destination: '30001', campaign: CAMPAIGN }, opts);
  const [free, plain] = stub.calls;
  assert.deepEqual([free?.method, free?.path, plain?.path], ['POST', '/search/freetext', '/products/search']);
  assert.equal(free?.headers['exp-api-key'], stub.key);
  assert.equal(free?.headers.accept, 'application/json;version=2.0');
  assert.equal(free?.headers['accept-language'], 'en-US');
  assert.deepEqual([...(free?.query ?? [])], [['campaign-value', '01938a2e7c4b7d219f3a2b6c1e0d4a10']]);
  assert.deepEqual(free?.body, { searchTerm: 'bike', productFiltering: { destination: '30000' }, searchTypes: [{ searchType: 'PRODUCTS', pagination: { start: 1, count: 24 } }], currency: 'TRY' });
  assert.deepEqual(plain?.body, { filtering: { destination: '30001' }, sorting: { sort: 'DEFAULT' }, pagination: { start: 1, count: 24 }, currency: 'TRY' });
});

test('arama sonucu: yalnız gösterilen alanlar; adres olduğu gibi korunur', async () => {
  const { value, items, meta } = await viator.search({ term: 'bike', destination: '30000', campaign: CAMPAIGN }, opts);
  assert.deepEqual(value.items, [
    {
      code: '5010P1', title: 'Kocaeli bike tour (sample)', summary: 'Kocaeli bike tour (sample). Sample description.',
      url: `https://www.viator.com/tours/Turkiye/sample/d30001-5010P1?mcid=42383&pid=P00000000&medium=api&api_version=2.0&campaign=${CAMPAIGN}`,
      price: 1450, currency: 'TRY', rating: 4.6, reviews: 12, minutes: 180, maxMinutes: 180, freeCancel: true,
    },
  ]);
  assert.equal(items, 1);
  assert.deepEqual([meta.status, meta.limit, meta.trackingId], [200, 150, 'ORNEK:0001_ab-1']);
});

test('güvenilmeyen yanıt: yabancı adres, bozuk kod ve boş ad atlanır; fiyat ve puan uydurulmaz; metin düzleşir', async () => {
  const good = (extra: Record<string, unknown>) => ({ productCode: 'A1', title: 'Tur', productUrl: 'https://www.viator.com/tours/a?pid=1', ...extra });
  answer({
    body: {
      totalCount: 9,
      products: [
        good({ productCode: 'A1', title: 'A\u202e\u0000  B\n<b>x</b>', description: 'a'.repeat(400), pricing: { summary: { fromPrice: -5 }, currency: 'TRY' }, reviews: { combinedAverageRating: 9, totalReviews: -1 } }),
        good({ productCode: 'A2', productUrl: 'https://viator.com.kotu.test/x' }), good({ productCode: 'A3', productUrl: 'javascript:alert(1)' }),
        good({ productCode: '../A4' }), good({ productCode: 'A5', title: '   ' }), good({ productCode: 'A1' }), null, 'x',
        good({ productCode: 'A6', pricing: { summary: { fromPrice: 12.345 }, currency: 'try' }, duration: { variableDurationFromMinutes: 60, variableDurationToMinutes: 90 } }),
      ],
    },
  });
  const { value } = await viator.search({ term: null, destination: '30000', campaign: CAMPAIGN }, opts);
  assert.deepEqual(value.items.map((x) => x.code), ['A1', 'A6']);
  assert.equal(value.items[0]?.title, 'A B <b>x</b>');
  assert.equal(value.items[0]?.summary?.length, 300);
  assert.deepEqual([value.items[0]?.price, value.items[0]?.currency, value.items[0]?.rating, value.items[0]?.reviews], [null, null, null, 0]);
  assert.deepEqual([value.items[1]?.price, value.items[1]?.minutes, value.items[1]?.maxMinutes], [null, 60, 90]);
  assert.equal(value.total, 9);
});

test('viatorUrl: yalnız https ve viator.com; benzer ad, port, kullanıcı bilgisi ve ayrıştırınca değişen yazım geçmez', () => {
  for (const ok of ['https://www.viator.com/tours/a?mcid=1&pid=P1', 'https://viator.com/', 'https://shop.live.rc.viator.com/x', 'https://www.viator.com']) assert.equal(viatorUrl(ok), ok);
  for (const bad of [
    'http://www.viator.com/', 'https://viator.com.kotu.test/', 'https://kotuviator.com/', 'https://www.viator.com:8443/', 'https://a@www.viator.com/', 'https://WWW.viator.com/', 'https://www.viator.com\\@kotu.test/',
    'https://www.viator.com /', '//www.viator.com/', 'javascript:alert(1)', `https://www.viator.com/${'a'.repeat(2100)}`, 5, null,
  ]) assert.equal(viatorUrl(bad), null, String(bad).slice(0, 60));
  assert.equal(plainText('  a\u200b b ', 10), 'a b');
  assert.equal(plainText('göl \ud83c kenarı 🏕', 40), 'göl kenarı 🏕', 'eşi olmayan yarım karakter veritabanına gitmez');
  assert.equal(plainText(5, 10), null);
});

test('yer listesi: yalnız Türkiye ve altı; ülke bulunmazsa liste değişmez', async () => {
  const { value } = await viator.destinations(opts);
  assert.deepEqual(value.map((d) => [d.ref, d.kind, d.parent, d.root]), [['30000', 'COUNTRY', null, true], ['30001', 'CITY', '30000', false], ['30002', 'REGION', '30000', false], ['30003', 'CITY', '30002', false]]);
  assert.deepEqual(turkishDestinations({ destinations: [{ destinationId: 1, name: 'France', type: 'COUNTRY', lookupId: '1' }] }), []);
  answer({ body: { destinations: [] } });
  assert.equal((await failure(() => viator.destinations(opts))).code, 'bad_response');
});

test('ürün, fiyat ve satış olayı: satıştan kalkan ürün, sağlayıcının para birimi, tanınmayan olay', async () => {
  assert.deepEqual((await viator.product('5010P1', opts)).value, { active: true, rating: 4.6, reviews: 12 });
  assert.deepEqual((await viator.price('5010P1', opts)).value, { price: 31.4, currency: 'EUR' });
  assert.equal((await failure(() => viator.product('YOK', opts))).code, 'not_found');
  answer({ body: { status: 'INACTIVE', productCode: '5010P1' } });
  assert.equal((await viator.product('5010P1', opts)).value.active, false);
  answer({ body: { status: 'ACTIVE', productCode: 'BASKA' } });
  assert.equal((await failure(() => viator.product('5010P1', opts))).code, 'bad_response');
  stub.override = null;
  stub.bookings = [
    stubBooking('t1', 'CONFIRMATION', '5010P1', CAMPAIGN, '2026-12-24T10:00:00Z'), stubBooking('t2', 'BILINMEYEN', '5010P1', null, '2026-12-24T10:00:00Z'),
    { ...stubBooking('t3', 'CUSTOMER_CANCELLATION', '5010P1', null, '2026-12-24T11:00:00Z'), bookedItem: { productCode: '5010P1', travelDate: '2027-13-45' } }, stubBooking('t4', 'CONFIRMATION', '5010P1', null, 'dün'),
  ];
  const since = new Date('2026-12-24T09:00:00Z');
  const { value } = await viator.bookings({ since }, opts);
  assert.deepEqual(value.events.map((e) => [e.ref, e.event, e.travelDate, e.campaign]), [['t1', 'confirmation', '2027-02-12', CAMPAIGN], ['t3', 'customer_cancellation', null, null]]);
  assert.equal(value.next, null);
  // Bizim üretmediğimiz kampanya metni, takvimde olmayan gün ve sınır dışı yıl kayda girmez.
  stub.bookings = [
    stubBooking('k1', 'CONFIRMATION', '5010P1', 'ayse@example.test', '2026-12-24T10:00:00Z'), stubBooking('k2', 'CONFIRMATION', '5010P1', null, '+012026-12-24T10:00:00Z'),
    { ...stubBooking('k3', 'CONFIRMATION', '5010P1', null, '2026-12-24T11:00:00Z'), bookedItem: { productCode: '5010P1', travelDate: '2027-02-30' } },
  ];
  assert.deepEqual((await viator.bookings({ since }, opts)).value.events.map((e) => [e.ref, e.travelDate, e.campaign]), [['k1', '2027-02-12', null], ['k3', null, null]]);
  assert.match(String(stub.calls.at(-1)?.query.get('modified-since')), /^2026-12-24T09:00:00/);
});

test('hatalar sabit koda çevrilir; sağlayıcının metni taşınmaz', async () => {
  const run = () => viator.product('5010P1', opts);
  for (const [status, code] of [[400, 'rejected'], [401, 'auth'], [403, 'auth'], [404, 'not_found'], [500, 'http_error'], [502, 'http_error']] as const) {
    answer({ status, body: { code: 'X', message: `gizli ${stub.key}` } });
    const err = await failure(run);
    assert.deepEqual([err.code, err.message, err.meta.status], [code, code, status]);
  }
  answer({ status: 429, headers: { 'retry-after': '7' } });
  assert.deepEqual([(await failure(run)).code, (await failure(run)).meta.retryAfter], ['rate_limited', 7]);
  answer({ status: 503, headers: { 'retry-after': '60' } });
  assert.equal((await failure(run)).code, 'unavailable');
  answer({ body: '{' });
  assert.equal((await failure(run)).code, 'bad_response');
  answer({ headers: { 'content-type': 'text/html' }, body: '<html>' });
  assert.equal((await failure(run)).code, 'bad_response');
  answer({ body: '[]' });
  assert.equal((await failure(run)).code, 'bad_response');
  answer({ body: `{"x":"${'a'.repeat(2 * 1024 * 1024)}"}` });
  assert.equal((await failure(run)).code, 'too_large');
  answer({ status: 302, headers: { location: 'http://127.0.0.1:9/' } });
  assert.equal((await failure(run)).code, 'network', 'yönlendirme izlenmez');
  answer({ delayMs: 500 });
  assert.equal((await failure(() => viator.product('5010P1', { ...opts, signal: AbortSignal.timeout(40) }))).code, 'timeout');
  assert.equal((await failure(() => new ViatorProvider('http://127.0.0.1:9').product('5010P1', opts))).code, 'network');
});

test('yapılandırma: taklit adresi yalnız local/ci ve yalnız geri döngü; üretimde süreci durdurur (OPS-01)', () => {
  useTestEnv();
  assert.equal(loadWorkerConfig(process.env).offerProviderTestBaseUrl, null);
  assert.equal(loadWorkerConfig({ ...process.env, PROVIDER_TEST_BASE_URL: 'http://127.0.0.1:3198/' }).offerProviderTestBaseUrl, 'http://127.0.0.1:3198');
  for (const bad of ['https://api.viator.com', 'http://127.0.0.1:3198/yol', 'http://10.0.0.1', 'x']) {
    assert.throws(() => loadWorkerConfig({ ...process.env, PROVIDER_TEST_BASE_URL: bad }), /PROVIDER_TEST_BASE_URL/, bad);
  }
  const prod = {
    ...process.env, ...productionSecrets(), ...productionUrls(), APP_PROFILE: 'prod', APP_PUBLIC_ORIGIN: 'https://ornek.app', WEB_ORIGINS: 'https://ornek.app', MAIL_TRANSPORT: 'sendmail',
    MAIL_FROM: 'birezerve <no-reply@ornek.app>', OUTBOX_POLL_MS: undefined, WORKER_RETRY_BASE_MS: undefined,
  };
  assert.throws(() => loadWorkerConfig({ ...prod, PROVIDER_TEST_BASE_URL: 'http://127.0.0.1:3198' }), /PROVIDER_TEST_BASE_URL yalnız local\/ci/);
});
