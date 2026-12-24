// Dış bağlantı saf kuralları (PLC-03, OUT-02, EXT-01): yönlendirme token'ının biçimi ve kurcalamaya dayanımı,
// hedef URL politikası (tek ayrıştırıcı), WhatsApp hazır mesajı (yalnız tarih/kişi/evcil hayvan) ve bağlantı eşlemesi.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { type LinkRow, resolveTarget, toPlaceLinks } from '../../src/modules/outbound/link-view.js';
import { type RedirectClaims, RedirectTokenCodec } from '../../src/modules/outbound/redirect-token.js';
import { whatsappMessage, whatsappTarget } from '../../src/modules/outbound/target-policy.js';
import { checkTarget, withTracking } from '../../src/platform/outbound-target.js';

const KEY = 'test-only-redirect-key-0123456789abcdef';
const codec = new RedirectTokenCodec(KEY);
const LINK = '01900000-0000-7000-8000-000000001401';
const SPEC_TOKEN = /^[A-Za-z0-9_.-]+$/;

/** Testin bağımsız imzalayıcısı: biçim belgesindeki MAC tanımı (amaç etiketi ‖ 0 ‖ gövde, ilk 16 bayt). */
function sign(body: Buffer): string {
  const mac = createHmac('sha256', KEY).update('travel/outbound-redirect/v1').update('\0').update(body).digest().subarray(0, 16);
  return `${body.toString('base64url')}.${mac.toString('base64url')}`;
}

function body(...bytes: number[]): Buffer {
  return Buffer.concat([Buffer.from([1]), Buffer.from(LINK.replaceAll('-', ''), 'hex'), Buffer.from(bytes)]);
}

test('token: gidiş-dönüş, belirlenimci, spec biçiminde; yüzey ve hazır mesaj bilgisi korunur', () => {
  const plain: RedirectClaims = { linkId: LINK, surface: 'place_page', prefill: {} };
  const t = codec.encode(plain);
  assert.equal(t, codec.encode(plain));
  assert.match(t, SPEC_TOKEN);
  assert.ok(t.length >= 16 && t.length <= 256);
  assert.deepEqual(codec.decode(t), plain);
  assert.equal(t, sign(body(2, 0)), 'bağımsız imzalayıcı kodlayıcıyla aynı token üretmeli');

  const full: RedirectClaims = {
    linkId: LINK,
    surface: 'plan_card',
    prefill: { stay: { checkIn: '2027-03-14', nights: 2 }, guests: 4, pets: true },
  };
  const ft = codec.encode(full);
  assert.match(ft, SPEC_TOKEN);
  assert.deepEqual(codec.decode(ft), full);
  assert.deepEqual(codec.decode(codec.encode({ ...full, prefill: { pets: false } }))?.prefill, { pets: false });
  assert.notEqual(codec.encode({ ...plain, surface: 'share_page' }), t, 'yüzey token\'a bağlı');
});

test('token: kurcalama, başka anahtar ve kanonik olmayan yazım reddedilir', () => {
  const t = codec.encode({ linkId: LINK, surface: 'place_page', prefill: {} });
  const [b, m] = t.split('.') as [string, string];
  assert.equal(new RedirectTokenCodec('x'.repeat(40)).decode(t), null);
  // Gövdede tek bit değişince (başka bağlantı kimliği) MAC tutmaz.
  const flipped = Buffer.from(b, 'base64url');
  flipped[16] = (flipped[16] as number) ^ 1;
  assert.equal(codec.decode(`${flipped.toString('base64url')}.${m}`), null);
  assert.equal(codec.decode(`${b}.${'A'.repeat(22)}`), null);
  // base64url'de son karakterin artık bitleri: aynı baytlara çözülen ikinci yazım kabul edilmez.
  const last = m.at(-1) as string;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const alt = alphabet[(alphabet.indexOf(last) & ~0b1111) | ((alphabet.indexOf(last) + 1) & 0b1111)] as string;
  const twin = `${b}.${m.slice(0, -1)}${alt}`;
  if (Buffer.from(twin.split('.')[1] as string, 'base64url').equals(Buffer.from(m, 'base64url'))) {
    assert.equal(codec.decode(twin), null);
  }
  for (const bad of ['', 'a.b', `${t}.`, `${t}x`, t.replace('.', ''), '../../v1/places', `${b}.${m}=`, '%2e%2e']) {
    assert.equal(codec.decode(bad), null, bad);
  }
});

test('token: imzası doğru ama biçimi tanımsız gövde reddedilir (sürüm, yüzey, bayrak, sınır, fazla bayt)', () => {
  assert.notEqual(codec.decode(sign(body(2, 0))), null);
  const bad: [string, Buffer][] = [
    ['sürüm 2', Buffer.concat([Buffer.from([2]), body(2, 0).subarray(1)])],
    ['tanımsız yüzey', body(9, 0)],
    ['ayrılmış bayrak biti', body(2, 0x10)],
    ['evcil hayvan değeri bilinmez bayrakla', body(2, 0x08)],
    ['gece 0', body(2, 1, 0x0b, 0xb8, 0)],
    ['gece 61', body(2, 1, 0x0b, 0xb8, 61)],
    ['kişi 0', body(2, 2, 0)],
    ['kişi 51', body(2, 2, 51)],
    ['eksik tarih baytı', body(2, 1, 0x0b)],
    ['fazla bayt', body(2, 0, 0)],
    ['kısa gövde', Buffer.from([1, 2, 3])],
  ];
  for (const [name, b] of bad) assert.equal(codec.decode(sign(b)), null, name);
});

test('token: geçersiz girdi üretilmez', () => {
  const ok = { linkId: LINK, surface: 'place_page' as const, prefill: {} };
  assert.throws(() => codec.encode({ ...ok, linkId: 'not-a-uuid' }));
  assert.throws(() => codec.encode({ ...ok, prefill: { stay: { checkIn: '2027-02-30', nights: 1 } } }));
  assert.throws(() => codec.encode({ ...ok, prefill: { stay: { checkIn: '2027-03-01', nights: 61 } } }));
  assert.throws(() => codec.encode({ ...ok, prefill: { stay: { checkIn: '2019-12-31', nights: 1 } } }));
  assert.throws(() => codec.encode({ ...ok, prefill: { guests: 0 } }));
  assert.throws(() => codec.encode({ ...ok, prefill: { guests: 2.5 } }));
  assert.throws(() => new RedirectTokenCodec('kisa'));
});

test('hedef politikası: yalnız https, izinli alan adı ya da alt alan adı; kaçış yolları reddedilir (EXT-01)', () => {
  assert.equal(checkTarget('https://wa.me/900000000001', 'wa.me').ok, true);
  assert.equal(checkTarget('https://www.instagram.com/hesap/', 'instagram.com').ok, true);
  assert.equal(checkTarget('https://WA.ME/900000000001', 'wa.me').ok, true);
  const rejected: [string, string, string][] = [
    ['http://wa.me/1', 'wa.me', 'scheme'],
    ['javascript:alert(1)', 'wa.me', 'scheme'],
    ['https://wa.me@evil.test/', 'wa.me', 'userinfo'],
    ['https://evil.test@wa.me/', 'wa.me', 'userinfo'],
    ['https://wa.me:8443/', 'wa.me', 'port'],
    ['https://127.0.0.1/', '127.0.0.1', 'host'],
    ['https://[::1]/', 'wa.me', 'host'],
    ['https://2130706433/', 'wa.me', 'host'],
    ['https://evilwa.me/', 'wa.me', 'domain'],
    ['https://wa.me.evil.test/', 'wa.me', 'domain'],
    ['https://wa.me./', 'wa.me', 'host'],
    ['https://wä.me/', 'xn--w-uia.me', 'host-mismatch'],
    ['https://w%61.me/', 'wa.me', 'host-mismatch'],
    ['https://wa.me\\@evil.test/', 'wa.me', 'characters'],
    ['https://wa.me/ x', 'wa.me', 'characters'],
    ['https://wa.me/', 'WA.ME', 'allowed-domain'],
  ];
  for (const [url, domain, reason] of rejected) {
    const r = checkTarget(url, domain);
    assert.deepEqual(r.ok ? 'ok' : r.reason, reason, url);
  }
});

test('WhatsApp hazır mesajı: yalnız tesis adı, tarih, gece, kişi ve evcil hayvan (PLC-03 AC2)', () => {
  assert.equal(whatsappMessage('[TEST] Göl Kenarı Bungalov', {}), 'Merhaba, [TEST] Göl Kenarı Bungalov için müsaitlik ve fiyat bilgisi almak istiyorum.');
  const full = whatsappMessage('Tesis\nAdı', { stay: { checkIn: '2027-02-27', nights: 3 }, guests: 4, pets: false });
  assert.equal(
    full,
    [
      'Merhaba, Tesis Adı için müsaitlik ve fiyat bilgisi almak istiyorum.',
      'Tarih: 27 Şubat 2027 – 2 Mart 2027 (3 gece)',
      'Kişi sayısı: 4',
      'Evcil hayvan: yok',
    ].join('\n'),
  );
  const target = whatsappTarget(new URL('https://wa.me/900000000001'), 'Tesis', { guests: 2 });
  assert.equal(target?.origin + (target?.pathname ?? ''), 'https://wa.me/900000000001');
  assert.deepEqual([...(target?.searchParams.keys() ?? [])], ['text']);
  assert.equal(target?.searchParams.get('text'), 'Merhaba, Tesis için müsaitlik ve fiyat bilgisi almak istiyorum.\nKişi sayısı: 2');
  assert.equal(whatsappTarget(new URL('https://wa.me/900000000001?text=x'), 'Tesis', {}), null);
  assert.equal(whatsappTarget(new URL('https://wa.me/abc'), 'Tesis', {}), null);
  assert.equal(whatsappTarget(new URL('https://api.whatsapp.com/send'), 'Tesis', {}), null);
});

function link(over: Partial<LinkRow> = {}): LinkRow {
  return {
    id: '01900000-0000-7000-8000-000000001407',
    contact_channel_id: null,
    kind: 'direct',
    label: 'Rezervasyon sayfası',
    url: 'https://ornek.test/rezervasyon',
    allowed_domain: 'ornek.test',
    template_kind: 'static',
    disclosure: null,
    partner_name: null,
    place_name: 'Tesis',
    tracking_query: null,
    ...over,
  };
}

test('bağlantı eşlemesi: kanal bağlantısı kanala, doğrudan önce, affiliate ifşa metniyle (OUT-01)', () => {
  const rows = [
    link({ id: 'c', kind: 'affiliate', label: 'Partner sayfası', partner_name: 'Örnek Partner', disclosure: 'Partner: Örnek · komisyon' }),
    link({ id: 'b', contact_channel_id: 'kanal-1', label: null, url: 'https://wa.me/900000000001', allowed_domain: 'wa.me' }),
    link({ id: 'a' }),
  ];
  const out = toPlaceLinks(rows, (id) => `/r/${id}`);
  assert.deepEqual([...out.channelRedirects], [['kanal-1', '/r/b']]);
  assert.deepEqual(out.links, [
    { id: 'a', kind: 'direct', partner: null, label: 'Rezervasyon sayfası', redirectUrl: '/r/a', disclosure: null },
    { id: 'c', kind: 'affiliate', partner: 'Örnek Partner', label: 'Partner sayfası', redirectUrl: '/r/c', disclosure: 'Partner: Örnek · komisyon' },
  ]);
  // İfşa metni olmayan affiliate gösterilmez (görünüm kısıtının ikinci katmanı).
  assert.deepEqual(toPlaceLinks([link({ kind: 'affiliate', disclosure: null })], (id) => id).links, []);
});

test('yönlendirme hedefi: statik bağlantı olduğu gibi, hazır mesajlı WhatsApp şablonla, bozuk kayıt reddedilir', () => {
  assert.deepEqual(resolveTarget(link(), { guests: 3 }), { ok: true, location: 'https://ornek.test/rezervasyon' });
  const wa = resolveTarget(link({ url: 'https://wa.me/900000000001', allowed_domain: 'wa.me', template_kind: 'whatsapp_prefill' }), { pets: true });
  assert.ok(wa.ok);
  assert.equal(new URL(wa.location).searchParams.get('text'), 'Merhaba, Tesis için müsaitlik ve fiyat bilgisi almak istiyorum.\nEvcil hayvan: var');
  assert.deepEqual(resolveTarget(link({ url: 'https://kotu.test/', allowed_domain: 'ornek.test' }), {}), { ok: false, reason: 'domain' });
  assert.deepEqual(resolveTarget(link({ template_kind: 'whatsapp_prefill' }), {}), { ok: false, reason: 'whatsapp-format' });
});

test('takip parametresi yönlendirmede eklenir; hedefin hostu ve yolu değişmez (ADM-05, EXT-01)', () => {
  const at = (url: string, tracking: string | null) => withTracking(new URL(url), tracking).href;
  assert.equal(at('https://ornek.test/tur', null), 'https://ornek.test/tur');
  assert.equal(at('https://ornek.test/tur', 'pid=P1&mcid=42'), 'https://ornek.test/tur?pid=P1&mcid=42');
  // Bağlantıda başka bir kimlik varsa partnerinki geçerlidir; diğer parametreler kalır.
  assert.equal(at('https://ornek.test/tur?tarih=2026-07-01&pid=BASKA#fiyat', 'pid=P1'), 'https://ornek.test/tur?tarih=2026-07-01&pid=P1#fiyat');
  assert.equal(new URL(at('https://ornek.test/', 'a=%2F%2Fkotu.test')).hostname, 'ornek.test');
  const affiliate = link({ kind: 'affiliate', partner_name: 'Örnek', disclosure: 'Partner: Örnek', tracking_query: 'pid=P1' });
  assert.deepEqual(resolveTarget(affiliate, {}), { ok: true, location: 'https://ornek.test/rezervasyon?pid=P1' });
});
