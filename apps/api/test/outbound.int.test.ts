// Dış bağlantılar uçtan uca (PLC-03, OUT-01, OUT-02; EXT-01): sentetik fikstür → yayın görünümleri (app_api) →
// tesis ayrıntısındaki iletişim kanalları ve `/r/{token}` yönlendirmesi → `outbound_click` kaydı.
// Önce meşru akış, sonra her testte tek değişken; HTTP yanıtı ile veritabanı yan etkisi birlikte denetlenir.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SYNTHETIC_IDS as S, seedSynthetic } from '@travel/db/seed';
import { RedirectTokenCodec } from '../src/modules/outbound/redirect-token.js';
import { Analytics } from '../src/platform/analytics.js';
import { analyticsCount, asOwner, migrateTestDb, testUrls } from './support/db.js';
import { useTestEnv } from './support/env.js';
import { loadSpec, responseValidator } from './support/openapi.js';

const validate = responseValidator(loadSpec('43-openapi.yaml'));
let app: NestExpressApplication;
let base: string;
let codec: RedirectTokenCodec;

interface Contact {
  type: string;
  label: string;
  displayValue: string;
  redirectUrl: string | null;
  verifiedAt: string | null;
}
interface Link {
  id: string;
  kind: string;
  partner: string | null;
  label: string;
  redirectUrl: string;
  disclosure: string | null;
}
interface Detail {
  name: string;
  contactChannels: Contact[];
  outboundLinks: Link[];
}

before(async () => {
  await migrateTestDb();
  await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  useTestEnv();
  codec = new RedirectTokenCodec(process.env.REDIRECT_KEY as string);
  const { createApiApp } = await import('../src/bootstrap.js');
  app = await createApiApp();
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

after(async () => {
  await app.close();
});

async function detail(placeId: string): Promise<Detail> {
  const res = await fetch(`${base}/v1/places/${placeId}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Detail;
  assert.deepEqual(validate('#/components/schemas/PlaceDetail', body), [], body.name);
  return body;
}

async function follow(path: string): Promise<Response> {
  return fetch(`${base}${path}`, { redirect: 'manual' });
}

async function clicks(linkId: string): Promise<{ surface: string; session_kind: string; user_id: string | null; trip_id: string | null }[]> {
  return asOwner('SELECT surface, session_kind, user_id, trip_id FROM outbound.outbound_click WHERE link_id = $1 ORDER BY clicked_at', [linkId]);
}

function channel(d: Detail, type: string): Contact {
  const c = d.contactChannels.find((x) => x.type === type);
  assert.ok(c, `${type} kanalı yok`);
  return c;
}

test('tesis ayrıntısı: kanallar spec\'e uyar; telefon tel:, WhatsApp/web/Instagram yalnız imzalı /r (PLC-03 AC1)', async () => {
  const d = await detail(S.placeBungalow);
  assert.deepEqual(
    d.contactChannels.map((c) => [c.type, c.label, c.displayValue]),
    [
      ['whatsapp', 'WhatsApp', '+90 000 000 00 01'],
      ['phone', 'Telefon', '+90 000 000 00 01'],
      ['website', 'Web sitesi', 'gol-kenari-bungalov.test'],
      ['instagram', 'Instagram', '@test..gol.kenari'],
    ],
  );
  assert.equal(channel(d, 'phone').redirectUrl, 'tel:+900000000001');
  for (const type of ['whatsapp', 'website', 'instagram']) {
    const url = channel(d, type).redirectUrl ?? '';
    assert.match(url, /^\/r\/[A-Za-z0-9_.-]{16,256}$/, type);
    // Hedef adres istemciye hiç verilmez (43-openapi OutboundLinkPublic.redirectUrl).
    assert.doesNotMatch(url, /wa\.me|instagram|\.test/);
  }
  assert.deepEqual(d.outboundLinks, []);
  // Kanal bağlantısı olmayan tesis: yalnız telefon.
  const camp = await detail(S.placeCamp);
  assert.deepEqual(camp.contactChannels.map((c) => c.redirectUrl), ['tel:+900000000002']);
});

test('dış bağlantılar: doğrudan bağlantı etiketiyle; affiliate partner ve ifşa metniyle, deneyimden tesise (OUT-01)', async () => {
  const glamping = await detail(S.placeGlamping);
  assert.deepEqual(
    glamping.outboundLinks.map((l) => [l.id, l.kind, l.label, l.partner, l.disclosure]),
    [[S.linkGlampingBooking, 'direct', 'Tesisin rezervasyon sayfası', null, null]],
  );
  const atv = await detail(S.placeAtv);
  assert.deepEqual(
    atv.outboundLinks.map((l) => [l.id, l.kind, l.partner, l.disclosure]),
    [[S.linkAtvAffiliate, 'affiliate', '[TEST] Örnek Partner', 'Partner: [TEST] Örnek Partner · Bu bağlantıdan komisyon alabiliriz']],
  );
});

test('/r: WhatsApp hazır mesajıyla 302; önbelleğe alınmaz, Referer gitmez; tıklama anonim ve kişisel verisiz kaydedilir', async () => {
  const before = (await clicks(S.linkBungalowWhatsapp)).length;
  await app.get(Analytics).idle();
  const counted = await analyticsCount('outbound_clicked', 'surface=place_page');
  const d = await detail(S.placeBungalow);
  const res = await follow(channel(d, 'whatsapp').redirectUrl as string);
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get('location') as string);
  assert.equal(`${location.origin}${location.pathname}`, 'https://wa.me/900000000001');
  assert.deepEqual([...location.searchParams.keys()], ['text']);
  assert.equal(location.searchParams.get('text'), 'Merhaba, [TEST] Göl Kenarı Bungalov için müsaitlik ve fiyat bilgisi almak istiyorum.');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('ratelimit-limit'), '120');
  assert.equal(await res.text(), '');
  const rows = await clicks(S.linkBungalowWhatsapp);
  assert.equal(rows.length, before + 1);
  assert.deepEqual(rows.at(-1), { surface: 'place_page', session_kind: 'anonymous', user_id: null, trip_id: null });
  // Analitik (PLT-01): kimliksiz tıklama yalnız yüzey boyutlu sayaç.
  await app.get(Analytics).idle();
  assert.equal(await analyticsCount('outbound_clicked', 'surface=place_page'), counted + 1);
});

test('/r: token\'daki tarih, kişi ve evcil hayvan bilgisi mesaja girer; ad ya da iletişim bilgisi girmez (PLC-03 AC2)', async () => {
  const token = codec.encode({
    linkId: S.linkAtvWhatsapp,
    surface: 'plan_card',
    prefill: { stay: { checkIn: '2027-05-15', nights: 2 }, guests: 3, pets: true },
  });
  const res = await follow(`/r/${token}`);
  assert.equal(res.status, 302);
  const text = new URL(res.headers.get('location') as string).searchParams.get('text');
  assert.equal(
    text,
    [
      'Merhaba, [TEST] ATV Parkuru için müsaitlik ve fiyat bilgisi almak istiyorum.',
      'Tarih: 15 Mayıs 2027 – 17 Mayıs 2027 (2 gece)',
      'Kişi sayısı: 3',
      'Evcil hayvan: var',
    ].join('\n'),
  );
  assert.equal((await clicks(S.linkAtvWhatsapp)).at(-1)?.surface, 'plan_card');
});

test('/r: statik bağlantı kayıttaki adrese; affiliate partner adresine yönlenir', async () => {
  const glamping = await detail(S.placeGlamping);
  const booking = await follow(glamping.outboundLinks[0]?.redirectUrl as string);
  assert.equal(booking.headers.get('location'), 'https://deniz-kenari-glamping.test/rezervasyon?kaynak=yonlendirme');
  const website = await follow(channel(glamping, 'website').redirectUrl as string);
  assert.equal(website.headers.get('location'), 'https://deniz-kenari-glamping.test/');
  const atv = await detail(S.placeAtv);
  const affiliate = await follow(atv.outboundLinks[0]?.redirectUrl as string);
  assert.equal(affiliate.headers.get('location'), 'https://www.partner.test/urun/atv-turu');
});

test('/r: kurcalanmış, başka bağlantıya ait ya da yayında olmayan bağlantının token\'ı aynı 404; tıklama yazılmaz', async () => {
  const valid = codec.encode({ linkId: S.linkBungalowWebsite, surface: 'place_page', prefill: {} });
  assert.equal((await follow(`/r/${valid}`)).status, 302);
  const before = (await clicks(S.linkBungalowWebsite)).length;
  const [b, m] = valid.split('.') as [string, string];
  const tampered = `${b.slice(0, -2)}${b.endsWith('AA') ? 'AQ' : 'AA'}.${m}`;
  const cases = [
    `/r/${tampered}`,
    `/r/${new RedirectTokenCodec('baska-anahtar-0123456789abcdefghijk').encode({ linkId: S.linkBungalowWebsite, surface: 'place_page', prefill: {} })}`,
    // İmza doğru, bağlantı yok ya da taslak tesiste (yayın görünümü dışında).
    `/r/${codec.encode({ linkId: '01900000-0000-7000-8000-00000000ffff', surface: 'place_page', prefill: {} })}`,
    `/r/${codec.encode({ linkId: S.linkDraftWhatsapp, surface: 'place_page', prefill: {} })}`,
    '/r/https%3A%2F%2Fevil.test',
    '/r/..%2F..%2Fv1%2Fplaces',
  ];
  for (const path of cases) {
    const res = await follow(path);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('location'), null, path);
    assert.equal((await res.json() as { code: string }).code, 'not-found', path);
  }
  assert.equal((await clicks(S.linkBungalowWebsite)).length, before);
  assert.equal((await clicks(S.linkDraftWhatsapp)).length, 0);
  // Hedef istekten alınamaz: sorgu parametresi kapalı listede değildir (INP-01).
  const withUrl = await follow(`/r/${valid}?url=https%3A%2F%2Fevil.test`);
  assert.equal(withUrl.status, 422);
  assert.equal(withUrl.headers.get('location'), null);
});

test('/r: alan adı iptal edilince ya da onayı yokken bağlantı kaybolur; kanal düz metin kalır (EXT-01)', async () => {
  const token = codec.encode({ linkId: S.linkBungalowWebsite, surface: 'place_page', prefill: {} });
  try {
    await asOwner("UPDATE outbound.allowed_domain SET revoked_at = now() WHERE domain = 'gol-kenari-bungalov.test'");
    assert.equal((await follow(`/r/${token}`)).status, 404);
    assert.equal(channel(await detail(S.placeBungalow), 'website').redirectUrl, null);
    await asOwner("UPDATE outbound.allowed_domain SET revoked_at = NULL, approved_by_admin_id = NULL WHERE domain = 'gol-kenari-bungalov.test'");
    assert.equal((await follow(`/r/${token}`)).status, 404, 'onaysız alan adı');
  } finally {
    await asOwner(
      "UPDATE outbound.allowed_domain SET revoked_at = NULL, approved_by_admin_id = $1 WHERE domain = 'gol-kenari-bungalov.test'",
      [S.adminVerifier],
    );
  }
  assert.equal((await follow(`/r/${token}`)).status, 302);
});

test('/r: kanalla uyuşmayan adres, pasif bağlantı ve partneri durdurulmuş affiliate yönlendirilmez', async () => {
  const website = codec.encode({ linkId: S.linkBungalowWebsite, surface: 'place_page', prefill: {} });
  const affiliate = codec.encode({ linkId: S.linkAtvAffiliate, surface: 'place_page', prefill: {} });
  try {
    // Aynı izinli alan adında ama kanal değerinden farklı yol: kayıt kanalın adresi değildir.
    await asOwner('UPDATE outbound.outbound_link SET url = $2 WHERE id = $1', [S.linkBungalowWebsite, 'https://gol-kenari-bungalov.test/baska']);
    assert.equal((await follow(`/r/${website}`)).status, 404);
    await asOwner("UPDATE outbound.outbound_link SET url = $2, status = 'disabled' WHERE id = $1", [S.linkBungalowWebsite, 'https://gol-kenari-bungalov.test/']);
    assert.equal((await follow(`/r/${website}`)).status, 404);
    await asOwner("UPDATE outbound.affiliate_partner SET status = 'paused' WHERE id = $1", [S.partnerTest]);
    assert.equal((await follow(`/r/${affiliate}`)).status, 404);
    assert.deepEqual((await detail(S.placeAtv)).outboundLinks, []);
  } finally {
    await asOwner("UPDATE outbound.outbound_link SET status = 'active' WHERE id = $1", [S.linkBungalowWebsite]);
    await asOwner("UPDATE outbound.affiliate_partner SET status = 'active' WHERE id = $1", [S.partnerTest]);
  }
  assert.equal((await follow(`/r/${website}`)).status, 302);
  assert.equal((await follow(`/r/${affiliate}`)).status, 302);
});

test('/r: tesis yayından kalkınca bağlantısı da yönlendirilmez', async () => {
  const token = codec.encode({ linkId: S.linkGlampingBooking, surface: 'place_page', prefill: {} });
  try {
    await asOwner(
      "UPDATE catalog.place SET status = 'suspended', suspended_at = now(), suspension_reason = 'report' WHERE id = $1",
      [S.placeGlamping],
    );
    assert.equal((await follow(`/r/${token}`)).status, 404);
  } finally {
    await seedSynthetic({ connectionString: testUrls().migrator, profile: 'ci', log: () => undefined });
  }
  assert.equal((await follow(`/r/${token}`)).status, 302);
});
