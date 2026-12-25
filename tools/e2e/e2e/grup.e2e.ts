// Grup planı baştan sona, iki ayrı tarayıcıda (GRP-01…06, DEC-01…04, LED-01…05): yer bul → plan aç → davet → üyeliksiz
// katıl → oyla → karar → masraf → borcu gönder ve onayla.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mail, person, PHONE, SAMPLE, signIn, step } from '../src/person.ts';
import { tour } from '../src/tour.ts';

const day = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test('grup planı: davetten hesaplaşmaya', async () => {
  const org = await person();
  const guest = await person(PHONE);
  let trip = '', invite = '';

  await step('organizatör planı açar', async () => {
    await signIn(org, mail('organizator'), '/tesisler');
    await org.click('link', SAMPLE);
    await org.at(/^\/tesisler\/[0-9a-f-]{36}$/);
    await org.click('button', 'Grupla planla');
    await org.fill('Yeni planın adı', 'Bahar kampı');
    await org.fill(/^Adın/, 'Deniz');
    await org.click('button', 'Yeni plan aç');
    await org.at(/^\/planlar\/[0-9a-f-]{36}$/, 15_000);
    trip = await org.path();
    await org.see('Bahar kampı');
  });

  await step('tarih önerir', async () => {
    await org.goto(`${trip}/oylama`);
    await org.fill('Gidiş', day(14));
    await org.fill('Dönüş', day(16));
    await org.click('button', 'Oylamayı aç');
    await org.see('0 uygun');
  });

  await step('davet bağlantısı', async () => {
    await org.goto(`${trip}/uyeler`);
    await org.click('button', 'Davet bağlantısı oluştur');
    await org.until(async () => { invite = await org.eval<string>(`[...document.querySelectorAll('input')].map((i) => i.value).find((v) => v.includes('/j/')) ?? ''`); return invite !== ''; }, 'davet bağlantısı çıkmadı');
  });

  await step('misafir üye olmadan katılır', async () => {
    await guest.goto(new URL(invite).pathname + new URL(invite).hash);
    await guest.see('Bahar kampı');
    await guest.fill('Adın', 'Ece');
    await guest.click('button', 'Plana katıl');
    await guest.at(trip, 15_000);
    const cookie = (await guest.cookies()).find((c) => c.name === '__Host-gsid');
    assert.ok(cookie?.httpOnly && cookie.secure, 'misafir çerezi korumasız');
    await guest.click('radio', 'Geliyorum');
    assert.equal((await fetch(`${guest.base}/v1${trip.replace('/planlar', '/trips')}`)).status, 401, 'plan girişsiz okunuyor');
  });

  for (const [who, page] of [['organizatör', org], ['misafir', guest]] as const) {
    await step(`${who} oy verir`, async () => {
      await page.goto(`${trip}/oylama`);
      await page.click('radio', 'Uygun');
      await page.click('button', 'Oyumu ver');
      await page.until(() => page.exists({ role: 'button', name: 'Oyumu güncelle' }), 'tarih oyu kaydedilmedi');
      await page.click('button', '1. tercih');
      await page.click('button', 'Oyumu ver');
      await page.until(async () => !(await page.exists({ role: 'button', name: 'Oyumu ver' })), 'yer oyu kaydedilmedi');
    });
  }

  await step('karar', async () => {
    await org.goto(`${trip}/karar`);
    await org.click('button', 'Kararı kilitle');
    await org.until(() => org.exists({ role: 'link', name: 'Tesisin sayfası' }), 'karar kilitlenmedi');
    await guest.goto(`${trip}/karar`);
    assert.ok(await guest.exists({ role: 'link', name: 'Tesisin sayfası' }), 'misafir kararı görmüyor');
    assert.equal(await guest.exists({ role: 'button', name: 'Kararı kilitle' }), false);
  });

  await step('masraf', async () => {
    await org.goto(`${trip}/masraflar`);
    if (await org.exists({ role: 'button', name: 'Masraf ekle' })) await org.click('button', 'Masraf ekle');
    await org.fill('Ne için?', 'Market');
    await org.fill('Tutar, TL', '900,50');
    await org.click('button', 'Ekle');
    await org.see(/900,50/);
  });

  await step('misafir borcunu gönderir, organizatör onaylar', async () => {
    await guest.goto(`${trip}/hesaplasma`);
    await guest.see(/450,25/);
    await guest.click('button', 'Deniz: gönderdim');
    await guest.click('button', 'Gönderdim, işaretle');
    await guest.see('Gönderdi, onay bekliyor');
    await org.goto(`${trip}/hesaplasma`);
    await org.click('button', /Aldım$/);
    if (await org.exists({ role: 'button', name: /^Evet, aldım/ })) await org.click('button', /^Evet, aldım/);
    await org.see('Alındı');
    await guest.goto(`${trip}/hesaplasma`);
    await guest.see('Alındı');
    assert.equal(await guest.exists({ role: 'button', name: 'Deniz: gönderdim' }), false, 'ödenen borç hâlâ isteniyor');
  });

  await step('borç bağlantısı', async () => {
    await org.goto(`${trip}/masraflar`);
    await org.click('button', 'Masraf ekle');
    await org.fill('Ne için?', 'Yakıt');
    await org.fill('Tutar, TL', '300');
    await org.click('button', 'Ekle');
    await org.see(/300,00|₺300/);
    await org.goto(`${trip}/hesaplasma`);
    await org.click('button', 'Bağlantı oluştur');
    const link = (): Promise<string> => org.eval(`[...document.querySelectorAll('input')].map((i) => i.value).find((v) => v.includes('/borc')) ?? ''`);
    await org.until(async () => (await link()) !== '', 'borç bağlantısı çıkmadı');
    const debtor = await person(PHONE);
    const url = new URL(await link());
    await debtor.goto(url.pathname + url.hash);
    await debtor.see(/150/);
    assert.deepEqual(debtor.problems, []);
  });

  // Yalnız misafir çerezi olan kişide `/v1/me` 401 döner; üyelik sorusunun yanıtıdır, hata değildir.
  assert.deepEqual(guest.problems.filter((p) => !/401 .*\/v1\/me$/.test(p)), []);
  assert.deepEqual(guest.outside, []);
  await tour(org, ['', '/uyeler', '/oylama', '/karar', '/maliyet', '/program', '/getirilecekler', '/masraflar', '/hesaplasma', '/ayarlar'].map((p) => trip + p));
});
